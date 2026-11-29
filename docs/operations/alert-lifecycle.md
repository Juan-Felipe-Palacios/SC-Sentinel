# Ciclo de vida de alertas

**Diagrama:** `docs/diagrams/mermaid/alert-lifecycle.mmd` (stateDiagram-v2).

## Estados

- **Open:** emitida por `sc-detect` al detectar una regla (blacklist, port scan, DNS tunneling, volume, salud de captura). Se persiste en `alerts` con `status='open'` y aparece en el snapshot de la ventana.
- **Acknowledged:** un administrador reconoce la alerta desde `/dashboard/alerts` (cookie admin + evento de auditoría).
- **Resolved:** confirmado por el dueño o auto-resolución si la regla deja de disparar. Si la regla vuelve a disparar, se crea una **alerta nueva** con nuevo `alert_id`.

## Reglas operativas

- Una ventana solo lleva alertas nuevas de su propia ventana; una alerta abierta no se re-emite en ventanas posteriores.
- Auditoría: cada transición genera evento en `alert_audit_log`, conservado 90 días.
- Retención de alertas: 30 días (cron cleanup `/api/cron/cleanup`).
- Las notas se borran con la alerta; el log de auditoría se conserva.

## Contexto de triage (v0.1.11)

Cada alerta del panel incorpora tres bloques de texto derivados en la nube con plantillas deterministas. Se calculan al leer la alerta, en el único punto de conversión (`mapAlertRow`), sin consultas adicionales por alerta y sin intervención de un LLM.

- **Qué pasó (`what`):** describe la regla disparada en la ventana.
- **Señal que la disparó (`signal`):** cita los contadores y umbrales que dispararon la regla.
- **Qué hacer (`recommendation`):** acción operativa inicial. No autoriza bloquear tráfico OT.
- **`template_version`:** versión de la plantilla usada (actualmente 1).

Los bloques se muestran antes de la evidencia técnica, que queda colapsable. Si la plantilla no existe o falla, se usa el texto genérico: «Se detectó [título] en la ventana [inicio]–[fin]. Revisar evidencia técnica para más detalle.». En Trust Pages públicas los cuatro campos son `null`; solo se expone el allow-list definido en `web/lib/trust/redact.ts`.

### Glosario mínimo

- **Ventana:** intervalo agregado `start/end` informado por el agente; se toma de `evidence.window` y no requiere un join SQL adicional.
- **`rule_id`:** identificador de la regla determinista de `sc-detect` (`blacklist_hit`, `port_scan`, `dns_tunneling`, `volume_anomaly`, etc.).
- **Severidad:** `critical`, `high`, `medium`, `low` o `info`, en minúsculas; la resolución de plantillas usa `rule_id|severity`.
- **Evidencia (`evidence`):** pares clave/valor con contadores y etiquetas. Los datos de clase C se sustituyen por `[dato omitido]` en el límite de ingest, antes de persistirse.
- **Clase A/B/C:** A = agregados IT; B = agregados OT con host hasheado; C = IP real, nombres de host, MAC, valores y payload. La clase C nunca sale del nodo (ver `AGENTS.md` §8).
- **Trust Page:** página pública de lectura por token (`/p/[token]`), gobernada por `redactTrustAlert`.

## Relación con risk_score

El motor asigna `risk_score` por host solo cuando una regla dispara (bump_score = max). Ver `docs/visuals/risk-score-calculation.md` y `docs/diagrams/mermaid/risk-score-calculation.mmd`. La IA solo interpreta; nunca crea alertas (ADR-0005).