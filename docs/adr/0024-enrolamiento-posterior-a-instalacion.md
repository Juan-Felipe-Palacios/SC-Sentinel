# ADR-0024 — Enrolamiento posterior a la instalación del agente

- **Estado**: aceptado (implementado en `scripts/deploy-agent-service.ps1`)
- **Fecha**: 2026-11-30
- **Relacionadas**: ADR-0018 (ingest transaccional), ADR-0022 (invariante pasivo)
- **Contexto de código**: `scripts/deploy-agent-service.ps1`,
  `scripts/install-agent.ps1`, `agent/crates/sc-agent/src/main.rs`,
  `scripts/tests/deploy-agent-service.Tests.ps1`

## Contexto

El 2026-11-30 el instalador v0.1.12 falló con «código 5» en un equipo con el
servicio en ejecución. El diagnóstico elevado mostró la causa real en
`deploy-agent-service.out.log`:

- `ABORTA (16): el drenaje no confirmo spool_flushed pending=0; no se copio nada`.
- `drenaje agotado: window_dropped` y `spool persistido: salida limpia
  event="spool_flushed" pending=11561`.
- Después del reinicio, `sync: 401/403, re-enrolar el device` y
  `el device necesita enrolarse; batches retenidos en el spool`.

El binario instalado sigue siendo 0.1.10 y el `.bak` coincide con él
(`BAK_SHA_MATCH=True`): no hubo pérdida de datos ni corrupción. El mensaje
secundario «no se puede escribir» apareció porque, tras el aborto (16), el
propio script reinicia el servicio (`Start-ServiceAfterAbort`) y el recovery del
instalador intenta sobrescribir el `.exe` en uso.

La lectura del agente confirma que `pending > 0` no es pérdida:

- `agent/crates/sc-agent/src/main.rs:861-873`: `spool.lock().await.flush()`
  consolida el WAL **antes** de emitir `spool_flushed`; `pending` cuenta los
  batches que quedan retenidos.
- `main.rs:982-1019`: `sync_loop` detecta `enrollment_required()` y aplica
  `ENROLLMENT_RETRY` sin descartar el spool.
- `main.rs:1022-1087`: `Applied::EnrollmentRequired` (401/403) conserva el
  batch; `Applied::Confirmed` emite `sync_confirmed`.

Por tanto, exigir `pending=0` y `sync_confirmed` **antes** de reemplazar el
binario convierte el enrolamiento (una operación posterior a la instalación,
AGENTS §5.5) en un bloqueo de la actualización.

## Decisión

| Gate | Antes | Ahora |
|---|---|---|
| Parada | `spool_flushed pending=0` de esta parada | `spool_flushed pending=<n>` de esta parada, con `n >= 0`; se imprime `n` y una nota si `n > 0` |
| Tras arrancar | solo `sync_confirmed` | `sync_confirmed` **o** señal de enrolamiento requerido posterior al arranque |
| Salida | aborto 16 si `pending>0`; aborto 19 si no hay sync | aborto 16 solo si falta `spool_flushed` de esta parada; aborto 19 solo si no hay sync ni señal de enrolamiento |
| Función | `Wait-SpoolDrained` | `Wait-SpoolFlushed` (nombre acorde con lo que comprueba) |

Razones:

1. **Seguridad de datos:** el WAL ya está consolidado cuando se emite
   `spool_flushed`; los batches retenidos se reenvían al enrolar. No se copia
   nada hasta que esa señal existe.
2. **El sello importa, el cero no:** se mantiene la comprobación de que la línea
   es posterior al `sc stop` (corrección del bug de 2026-11-13, runbook §8.4),
   que es lo que evita aceptar una parada anterior.
3. **No enmascara otros fallos:** solo se aceptan las dos señales explícitas;
   un 401/403 distinto, un timeout o un error de red siguen sin confirmar.
4. **El enrolamiento queda donde debe:** el propietario aplica el token en la
   GUI después de instalar (AGENTS §5.5); el instalador no lo pide, no lo lee y
   no lo envía.

## Lo que este ADR no decide

- **No** cambia el token, el enrolamiento automático ni la GUI: siguen siendo
  decisiones del propietario y operación manual (AGENTS §5.5).
- **No** elimina el respaldo, la verificación SHA ni los códigos de aborto 13–18:
  solo relaja los gates 16 y 19.
- **No** modifica `verify-agent.ps1` ni `verify-m5-cycle.ps1`, que ya aceptaban
  `spool_flushed|sync_final_drain` sin exigir `pending=0`.
- **No** regenera `docs/atlas.html` (generado, pendiente de decisión separada).
- **No** autoriza ejecutar el instalador ni desplegar en producción: este ADR
  cubre solo el cambio de código y sus tests.
