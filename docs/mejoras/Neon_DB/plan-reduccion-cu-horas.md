# Plan de implementación: reducir el consumo de CU-horas de Neon para que la cuota mensual dure el mes

**Proyecto:** SC-Sentinel
**Autor:** agente (ingeniero senior SC-Sentinel)
**Fecha:** 2026-11-27 (actualizado 2026-11-28)
**Estado (2026-11-28, corregido):** bundle A+B+C+D aprobado. A y C con código en `main`; D aplicado en Neon por API; B cerrado como **no-op** (el disparo real corre cada ~15 min vía cron-job.org). El repositorio también contiene `.github/workflows/ai-cron.yml` (`*/15`), pero el disparador real del endpoint es cron-job.org. G tiene código en `main` (`feat(settings): modo nocturno`) y no se verifica en este documento.
**Objetivo:** que el proyecto Neon de producción (`dawn-salad-70652393`) no vuelva a superar las 100 CU-horas/mes del plan Free, manteniendo la funcionalidad de monitoreo.

---

## 1. Contexto y motivación

El 2026-11-27 el endpoint `/api/query?metric=evals` (y el cron `/api/ai/cron`) empezaron a devolver HTTP 500. La causa raíz no era de código: la base Neon de producción excedió la cuota mensual de CU-horas del plan Free (HTTP 402). El compute quedó suspendido hasta el reset del 2026-12-01.

Se corrigió un bug de clasificación (`web/lib/errors/classify.ts`) para que ese error se reporte como 503 (`db_quota`) en vez de 500 (`internal_error`), pero el problema de fondo es operativo: el compute está despierto ~18 h/día, lo que consume ~104 CU-horas/mes frente a un límite de 100.

Este plan propone reducir el tiempo despierto del compute para que la cuota dure el mes, con margen.

## 2. Medición verificada (fuentes oficiales + Neon API)

### 2.1 Límites del plan Free (fuente: https://neon.com/pricing, última actualización 2026-11-04)

- **100 CU-horas/proyecto/mes.**
- 1 CU-hora = tamaño de compute × horas en ejecución (ej. 0.25 CU × 4 h = 1 CU-h).
- Compute suspendido (scale-to-zero) = $0.
- En Free, scale-to-zero tras **5 min de inactividad** (no se puede desactivar).
- Autoscaling hasta 2 CU; mínimo 0.25 CU.
- Cuota agotada → compute suspendido hasta el próximo período (2026-12-01), sin borrar datos.
- Se puede fijar un **límite de consumo por proyecto** vía la API de Neon (suspensión automática al alcanzar la cuota).

### 2.2 Consumo medido (Neon API, 2026-11-27)

Proyecto `dawn-salad-70652393` (SC-Sentinel, región `aws-us-east-2`):

| Métrica | Valor |
|---|---|
| min_cu / max_cu | 0.25 / 2.0 |
| suspend_timeout | 0 (= default 5 min) |
| Quota reset | 2026-12-01 00:00 UTC |
| Production branch active_time | 1 494 215 s = 415,1 h → ×0,25 = **103,8 CU-hr** |
| Production branch compute_time (CPU) | 389 520 s = 108,2 h |
| m2-preview branch (archivado) | 26 344 s = 7,3 h → 1,8 CU-hr |
| **Total proyecto** active_time | 1 521 567 s = 422,7 h → **105,7 CU-hr** |
| Exceso sobre límite | **+5,7 CU-hr** (causa del HTTP 402) |

**Conclusión:** el compute está despierto ~18 h/día. Para caber en 100 CU-hr/mes con margen, hay que bajar a ~10-11 h/día despierto (~75-80 CU-hr/mes).

### 2.3 Drivers del tiempo despierto (por impacto)

1. **Agente sync (dominante).** Con el intervalo anterior (ventanas de 30 s → sync cada ~1-2 s mientras capturaba) el compute **nunca** se suspendía. Después de A el intervalo es 900 s y, además, `sync_pass` **no hace ninguna petición HTTP si el spool está vacío** (`agent/crates/sc-agent/src/main.rs:1023-1024`: `if batches.is_empty() { return false; }`), así que sin tráfico no despierta la base. Con tráfico, cada sync la despierta.
2. **AI cron cada ~15 min, vía cron-job.org.** El disparador real del endpoint es cron-job.org (cada ~15 min) → **~96 POST/día**. (El repositorio también contiene `.github/workflows/ai-cron.yml` con `schedule: '*/15 * * * *'`, pero el disparo real es el de cron-job.org.) Cada POST ejecuta `checkDailyBudget()` **antes** del dedup (`web/app/api/ai/cron/route.ts:51-55`), así que consulta la base y despierta el compute aunque `runAiPipeline` después devuelva `interval`/`dedup`.
3. **Dashboard (cuando está abierto).** SWR refresh cada 5 s antes de C; 30 s después.
4. **Cleanup cron diario.** Negligible.

**Corrección (2026-11-28, corregida):** este apartado atribuía al “AI cron externo (cron-job.org) cada 5 min” 288 POST/día. El propietario confirmó que el disparador real es cron-job.org cada ~15 min (no GitHub Actions). El número real es ~96 POST/día y el ahorro de 192 hits/día que prometía el paso B (pasar de 5 a 15 min) ya estaba aplicado en el servicio externo. La afirmación anterior de que “no hay job ni credenciales de cron-job.org” fue incorrecta: el disparo real corre en cron-job.org; el workflow `.github/workflows/ai-cron.yml` (`*/15`) coexiste en el repo pero no es el disparador real.

**Estimación del piso de consumo (no medido).** En Free el scale-to-zero es a los 5 min de inactividad, así que cada despertar cuesta hasta ~5 min de compute. Con un disparador cada 15 min, el piso es ~1/3 del tiempo despierto ≈ 8 h/día ≈ **60 CU-hr/mes** a 0,25 CU. Supuestos: el agente solo sincroniza cuando tiene ventanas y los dos disparadores se solapan; si no se solapan, el techo de esta misma aritmética es ~16 h/día. Cerrar el número requiere medir `active_time_seconds` en diciembre (criterio de §3).

## 3. Objetivo y criterio de éxito

- **Objetivo:** consumo mensual ≤ 80 CU-hr (margen de 20 CU-hr sobre el límite de 100).
- **Criterio de éxito:** en el próximo ciclo (diciembre 2026), `active_time` del branch de producción ≤ 320 h (80 CU-hr / 0,25 CU). Verificado vía Neon API al cierre del mes.
- **Restricción:** no romper la detección (§9 de AGENTS.md): la detección es local en el agente; solo se retrasa la visibilidad en la nube.

## 4. Cambios propuestos

### A. Sync del agente cada 15 min (código Rust) — APROBADO

**Archivos:** `agent/crates/sc-agent/src/main.rs` (const `SYNC_INTERVAL`, función `sync_pass`, `sync_loop`).

**Cambio:**
1. `SYNC_INTERVAL` de `Duration::from_secs(1)` a un valor configurable (default 15 min = 900 s), leído de la variable de entorno `SC_SYNC_INTERVAL_SECS` (consistente con los overrides `SC_*` del config).
2. `sync_pass` debe drenar **todo** el spool en cada invocación (hoy solo envía 10 batches y retorna). Agregar un bucle interno que repita `next_batch(10)` hasta que el spool esté vacío o haya un error. Así un sync cada 15 min drena los ~30 ventanas acumuladas en ~3 s.

**Efecto estimado:** awake de ~18 h/día a ~8 h/día → ~60 CU-hr/mes (−40%).

**Trade-off:** visibilidad en nube con hasta 15 min de retraso (aceptado por el propietario). La detección sigue en tiempo real (es local).

**Riesgo:** si el spool crece más rápido de lo que se drena (poco probable: 30 ventanas/15 min, drenaje en ~3 s), podría acumularse. Mitigación: el bucle interno drena todo; además `max_bytes` del spool (500 MB) da margen amplio.

**Gates:** `cargo fmt --check`, `clippy -D warnings`, `cargo test --workspace`. Tests de `sc-sync` (syncer) deben seguir en verde.

**Nivel de autorización:** N1 (código) + N3 (rebuild + restart del servicio Windows).

**Estado:** ⚠️ código en `main` desde `879c9a6` (2026-11-28); **rebuild y restart del servicio INTENTADOS el 2026-11-28 y BLOQUEADOS**. `scripts/deploy-agent-service.ps1` (modo real, paso 3) abortó con `ABORTA (16): el drenaje no confirmo spool_flushed pending=0; no se copio nada`: el binario instalado sigue siendo el del 2026-11-24 (sha `9E36512E…`, `SYNC_INTERVAL` = 1 s) y el servicio volvió a `Running` con ese binario.

**Causa del bloqueo:** el device no está enrolado. El log del servicio repite `sync: el device necesita enrolarse; batches retenidos en el spool` desde al menos `2026-11-26T06:17:33Z` (3 982 ocurrencias en las últimas 4 000 líneas, 0 `sync_confirmed`); con 401/403 el spool nunca llega a `pending=0` y la compuerta de drenaje del despliegue no puede pasar. No es un efecto del cambio de A: es previo (≥ 2026-11-26) y bloquea cualquier despliegue del binario nuevo por el procedimiento oficial.

**Pendiente para desbloquear:** el propietario debe enrolar/re-enrolar el device (token nuevo, vía GUI o dashboard) y, con el spool drenado, repetir `deploy-agent-service.ps1` (DryRun primero). Después, medir `active_time` a los 7 y 30 días.

### B. AI cron cada ~15 min (config externa: cron-job.org) — APROBADO

**Ubicación:** cron-job.org (externo, no en el repo). El repositorio también contiene `.github/workflows/ai-cron.yml` (`*/15`), pero el disparador real es cron-job.org.

**Cambio:** modificar el schedule del job que llama a `POST /api/ai/cron` de "cada 5 min" a "cada 15 min". El pipeline ya dedup a 15 min (`AI_CRON_MIN_INTERVAL_MS = 15 * 60_000`), así que los pings de 5 min son desperdicio puro.

**Efecto estimado:** −192 hits DB/día. Marginal si A ya suspende el compute, pero reduce wake-ups standalone y el riesgo de 402 por picos.

**Trade-off:** insights de IA se actualizan cada 15 min en vez de 5 (aceptado por el propietario).

**Nivel de autorización:** N3 (servicio externo).

**Estado:** ✅ cerrado el 2026-11-28 como **no-op**, por la confirmación del propietario: el disparador real es cron-job.org cada ~15 min (no GitHub Actions). La frecuencia ya es la objetivo (~96 POST/día, no 288) y el “ahorro” de este paso ya estaba aplicado en el servicio externo. El repositorio también contiene `.github/workflows/ai-cron.yml` (`*/15`), pero no es el disparador real del endpoint.

**Consecuencia:** no hay cambio que aplicar en el servicio externo. Lo único que sigue vigente es que cada POST consulta la base en `checkDailyBudget()` antes del dedup (`route.ts:51-55`), y eso es el driver 2 de §2.3: se reduce bajando la frecuencia en cron-job.org, no en el repo.

**Pendiente de otra tarea (no de este plan):** el comentario de `web/app/api/ai/cron/route.ts:4` se actualizó para reflejar cron-job.org cada ~15 min (commit `163cb55`, luego corregido).

### C. Refresh del dashboard 5 s → 30 s (código web) — APROBADO

**Archivos:** `web/components/dashboard/OverviewView.tsx` (const `REFRESH_MS = 5000`), `web/components/dashboard/NetworkMapCard.tsx` (5000), `web/components/dashboard/AdminExportsView.tsx` (5000), `web/components/dashboard/AdminTrustAccessView.tsx` (5000), `web/components/dashboard/AlertsView.tsx`, `ConnectionsView.tsx`, `HostDrillDown.tsx`, `traffic/TrafficHeatmap.tsx` (5000), `web/components/dashboard/EvalsView.tsx` (15000).

**Cambio:** subir `REFRESH_MS` a 30 000 en los archivos que usan 5000; evals de 15 000 a 30 000.

**Efecto estimado:** bajo (solo mientras el panel está abierto), pero fácil y sin riesgo.

**Trade-off:** panel menos "en vivo".

**Gates:** `tsc --noEmit`, `lint`, tests (con conteo), `build`.

**Nivel de autorización:** N1 (código) + N2 (push a main despliega producción).

**Estado:** ✅ código en `main` desde `879c9a6` (2026-11-28); el push a `main` despliega producción (no se comprobó el bundle servido).

### D. Límite de consumo por proyecto (Neon API) — APROBADO

**Ubicación:** Neon API / consola.

**Cambio:** fijar un consumption limit en el proyecto `dawn-salad-70652393` a 90 CU-hr (suspensión automática al alcanzarlo), para evitar otro 402 abrupto.

**Efecto:** red de seguridad. No reduce consumo, pero evita el corte sorpresivo.

**Nivel de autorización:** N3 (servicio externo).

**Estado:** ✅ aplicado 2026-11-28 por API: `settings.quota = {active_time_seconds: 1296000, compute_time_seconds: 324000}` (360 h activas y 90 CU-hr a 0,25 CU). Verificado con un `GET` del proyecto, que devuelve ese mismo objeto `quota`. El efecto (suspensión automática al alcanzar el tope) solo se puede observar desde el ciclo de diciembre: en el ciclo actual ambas métricas ya están por encima (`active_time_seconds` 1 521 567 y `compute_time_seconds` 396 685, del `GET` del 2026-11-28) y el compute sigue sin poder arrancar, HTTP 402, hasta el reset del 2026-12-01. Reversión: `PATCH` con `quota` a 0 en ambas métricas (= sin límite).

### E. Borrar ramas no usadas — OPCIONAL (no en bundle)

**Ubicación:** consola Neon.

**Cambio:** verificar y borrar `m2-preview` (ya archivada, 1,8 CU-hr) y cualquier otra rama no usada.

**Efecto:** mínimo (~1,8 CU-hr) pero limpia.

**Nivel de autorización:** N3 (servicio externo, irreversible parcialmente — verificar antes).

### F. Bajar max_cu de 2 a 0,5-1 — OPCIONAL (no en bundle)

**Ubicación:** consola Neon, endpoint settings del proyecto.

**Cambio:** reducir el tope de autoscaling.

**Efecto:** mínimo (el autoscaling rara vez alcanza 2 CU en este workload).

**Trade-off:** menor capacidad de ráfaga.

**Nivel de autorización:** N3.

### G. Apagar el agente de noche — APROBADO (botón en Settings)

**Ubicación:** código web (Settings) + agente.

**Cambio:** añadir un botón/toggle en la página de configuración (`SettingsView`) que permita "apagar el agente de noche". Implementación propuesta:
- UI: toggle "Modo nocturno" con hora de inicio/fin en Settings, persistido como setting del dispositivo (o global).
- Backend: endpoint o campo en el estado del device que el agente consulta en su sync. Si el modo nocturno está activo en el horario configurado, el agente drena el spool y se suspende (no captura ni sincroniza) hasta el fin de la ventana.
- Alternativa más simple (si el mecanismo de settings no existe): el botón descarga/presenta instrucciones para programar una tarea de Windows (`schtasks`) que detiene/inicia el servicio en el horario configurado, y registra la preferencia en el dispositivo.

**Efecto:** alto (proporcional a horas apagado).

**Trade-off:** sin monitoreo en esas horas.

**Nivel de autorización:** N1 (código UI) + N3 (si implica detener el servicio).

**Estado:** ⏳ pendiente de implementar (requiere investigar el mecanismo de settings del device y del agente; se propone como sub-tarea separada).

## 5. Orden de implementación recomendado

1. **D** (límite de consumo) — primero, como red de seguridad. No depende de código. ✅ aplicado 2026-11-28.
2. **B** — sin trabajo: ya está en la frecuencia objetivo vía cron-job.org (§4.B).
3. **E** (borrar ramas) — limpieza, verificar antes.
4. **A** (sync agente) — requiere código + build + restart; es el mayor ahorro. ✅ código listo.
5. **C** (dashboard refresh) — código web, se despliega con push. ✅ código listo.
6. **F** (max_cu) — opcional, bajo impacto.
7. **G** (botón en Settings) — sub-tarea separada.

## 6. Autorizaciones requeridas (AGENTS.md §3)

- **A y C:** código N1 (autorizado por "dale" para la tarea) + gates verdes + push N2 (requiere "dale" explícito, despliega producción).
- **B, D, E, F, G:** N3, requieren "dale" explícito por cada acción, con plan previo. D y E son irreversibles parcialmente: confirmar antes.

## 7. Pasos exactos para B y D (servicios externos)

### B — cron-job.org

1. Ingresar a cron-job.org con la cuenta del propietario.
2. Localizar el job que llama a `POST https://sc-sentinel.vercel.app/api/ai/cron` con header `x-cron-secret`.
3. Cambiar el schedule de "cada 5 minutos" a "cada 15 minutos".
4. Guardar y verificar la próxima ejecución.

### D — Límite de consumo en Neon

Opción API (requiere `Neon_Api_Key`):

```bash
# (ejecutar en web/ con .env.production.local cargado; la clave NO se imprime)
export NEON_API_KEY="$(grep '^Neon_Api_Key=' .env.production.local | cut -d= -f2- | tr -d '\r')"
curl -s -X PATCH \
  -H "Authorization: Bearer $NEON_API_KEY" \
  -H "Content-Type: application/json" \
  "https://console.neon.tech/api/v2/projects/dawn-salad-70652393" \
  -d '{"project":{"settings":{"quota":{"active_time_seconds":1296000,"compute_time_seconds":324000}}}}'
```

- 324 000 s = 90 CU-hr a 0,25 CU; 1 296 000 s = 360 h de `active_time` (mismo presupuesto a 0,25 CU). Ajustar ambos si se quiere otro tope.
- El cuerpo va anidado en `project.settings.quota` (API v2). Un `consumption_limit` en la raíz devuelve `invalid request: ... project (field required)`; ese campo no existe en el `PATCH` del proyecto.
- Un valor 0 en una métrica significa «sin límite».

Opción consola: Neon Console → proyecto SC-Sentinel → Settings → Consumption limits → fijar 90 CU-hr.

## 8. Verificación (§4, §15)

- **A:** `cargo fmt --check`, `clippy -D warnings`, `cargo test --workspace`. Prueba manual: arrancar el agente, verificar que `/status` muestra sync cada 15 min y que el spool se drena (`pending=0` tras cada sync). Medir `active_time` en Neon API a los 7 días.
- **C:** `tsc --noEmit`, `lint`, tests (con conteo), `build`. Verificar en producción con `curl` que el dashboard sigue cargando.
- **D/E/F:** verificar en la consola de Neon que los cambios quedaron aplicados (D verificado por API el 2026-11-28).
- **Métrica global:** consultar Neon API (`active_time` del branch de producción) a los 7 y 30 días; objetivo ≤ 320 h/mes (80 CU-hr).

## 9. Rollback

- **A:** revertir el commit del cambio de `SYNC_INTERVAL` y del bucle de drenaje; rebuild + restart. El agente vuelve a sync cada 1 s (comportamiento anterior).
- **C:** revertir el commit de `REFRESH_MS`.
- **D/E/F:** revertir la configuración en Neon (para D: `PATCH` con `quota` en 0 = sin límite). **G:** revertir el commit del modo nocturno. **B:** no hay código en el repo que revertir; el cambio vive en cron-job.org (frecuencia), no en el repo. Si se quiere volver a 5 min, cambiar el schedule en cron-job.org.

## 10. Decisiones resueltas (2026-11-28)

1. ✅ Bundle A+B+C+D aprobado.
2. ✅ G como botón en la UI de configuración (Settings).
3. ✅ 15 min de retraso en la visibilidad en nube aceptable.
4. ✅ AI cron cada 15 min suficiente.

## 11. Referencias

- `AGENTS.md` §9 (detección), §10 (observación OT), §11 (planes gratuitos), §3 (niveles de autorización), §15 (verificación mínima).
- `docs/adr/` (numeración siguiente libre a verificar).
- Neon pricing: https://neon.com/pricing (verificado 2026-11-27).
- Código: `agent/crates/sc-agent/src/main.rs` (sync_loop, sync_pass, SYNC_INTERVAL), `web/components/dashboard/*View.tsx` (REFRESH_MS).
- Commit previo relacionado: `1a7c3bf` (clasificación 402→503), `adbdfdb` (EvalsView manejo de error).
