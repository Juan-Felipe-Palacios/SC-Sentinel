# ADR-0041 — Descubrimiento de dispositivos con modo activo acotado

**Fecha:** 2027-01-02 · **Estado:** Aceptada · **Relacionadas:** ADR-0022 (enmendado en parte por este ADR), ADR-0042, ADR-0043, `AGENTS.md` §10, `docs/plans/plan-descubrimiento-dispositivos.md` v1.3

## Contexto

ADR-0022 fijó que el sensor OT es estrictamente pasivo y que «sólo prohíbe que
cualquier modo activo sea una opción». El propietario decidió el 2027-01-01
(DESC-1, DESC-7, DESC-8) que el descubrimiento de dispositivos LAN puede usar
un modo activo **acotado**, y que en OT no hay tráfico activo.

Este ADR enmienda ADR-0022 solo en lo relativo al descubrimiento LAN y al
claim público. El resto de ADR-0022 (invariante pasivo para OT, gate
`scripts/verify-passive.sh`, allowlist auditada) sigue vigente.

## Decisión

1. **Alcance activo de v0.2.0: solo `SendARP` unicast**, opt-in, en subredes IT
   autorizadas. Requiere `discovery.mode = "active"` y una allowlist
   `active_subnets` explícita y no vacía; vacía ⇒ `enabled = false` con aviso,
   nunca «todas». (Decisión O-5, 2027-01-02.)
2. **Excluido de OT y fail-closed (DESC-7):** si la detección pasiva reconoce un
   segmento OT o el destino está en la denylist o en una dirección reservada, no
   se ejecuta `SendARP` en ese destino. El modo activo no se aplica a segmento OT
   y no reemplaza la regla de `AGENTS.md` §10.6 (autorización del dueño de la
   red OT para cualquier contacto).
3. **Límites numéricos del barrido** (fijados aquí y aplicados en Fase 4):

   | Parámetro | Valor |
   |---|---|
   | Alcance de direcciones | solo IPv4 unicast de `active_subnets` |
   | Máximo de hosts por barrido | 200 |
   | Pausa entre sondas | 250 ms, con jitter aleatorio de 0 a 100 ms |
   | Techo de paquetes | 200 por minuto y 1 por host por barrido |
   | Reintentos por host | 0 |
   | Timeout por host | 50 ms de espera máxima de la llamada |
   | Cooldown por subred | 15 minutos entre barridos |
   | Auditoría | un registro local por ciclo: subred, hosts sondeados, resultados, omisiones por denylist/OT |

4. **Plataforma:** `SendARP` es solo Windows y vive en un crate separado
   `sc-discover-active` (con el `unsafe` del P/Invoke y allowlist acotada en
   `ci/passive-allowlist.txt`). `sc-discover` conserva `#![forbid(unsafe_code)]`
   y `[dependencies]` vacío. En Linux `mode = "active"` queda `unsupported`; no
   se finge soporte.
5. **Fuera de v0.2.0 (backlog):** `M-SEARCH` (SSDP), WS-Discovery `Probe`,
   consulta activa NetBIOS UDP 137, mDNS activo y `GET DESC.xml`. NetBIOS solo se
   decodifica de tráfico capturado. Si se retoman, pasan por SSRF hardening
   (`AGENTS.md` §8.3) y confirmación auditable del dueño de la red.
6. **Claim público (DESC-8).** Texto canónico aprobado:

   > Seguridad IT + OT pasiva. Descubrimiento LAN opcional: escucha pasiva y ARP activo solo en subredes IT autorizadas; en OT no hay tráfico activo.

   La versión inglesa equivalente: "IT + OT security, passive. Optional LAN
   discovery: passive listening and active ARP only on authorized IT subnets; no
   active traffic in OT." Las páginas de marketing (`web/app/(marketing)/page.tsx`
   y `web/app/en/page.tsx`) se actualizan en este cambio; la publicación en
   producción es N2 y se hace en la misma release que el modo activo. Las páginas
   `/security` y `/en/security` no contenían afirmaciones de pasividad total; se
   revisaron sin cambios.

## Consecuencias

- El invariante del sensor cambia: «el sensor no emite» pasa a «el sensor emite
  **solo** `SendARP` unicast de la allowlist IT, con cadencia y techo acotados».
  Sigue siendo verificable, pero es más débil y más costoso de mantener (riesgo
  R1 del plan).
- El gate pasivo se generaliza para incluir `sc-discover` y se agregan controles
  negativos de capa 2 y capa 4 (plan §3.5, tarea 1.1).
- El modo activo es opt-in y deshabilitado por defecto; su rollback es quitar
  `mode = "active"` o `enabled = false`.
- Riesgo residual: un error de allowlist o de detección OT podría dirigir un
  `SendARP` fuera del segmento IT. Se mitiga con allowlist vacía ⇒ apagado,
  denylist OT fail-closed y auditoría por ciclo.

## Pendiente de ejecución

Este ADR no autoriza código ni operaciones. La implementación corresponde a las
Fases 1, 2 y 4 del plan con su propio «dale» (N1/N2/N3). La publicación del claim
es N2.
