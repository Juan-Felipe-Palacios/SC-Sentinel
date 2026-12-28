# Runbook — Retención y exportación configurables (Fase 9)

La retención y los topes de exportación se leen del entorno al arrancar el
servidor (`web/instrumentation.ts` llama a `readRetentionConfig()`). Un valor
inválido detiene el arranque con un mensaje que nombra la variable; no hay
default silencioso. Los valores por defecto coinciden con `/legal/privacy`.

| Variable | Default | Rango | Aplica a |
|---|---:|---|---|
| `RETENTION_FLOW_WINDOWS_DAYS` | 7 | 1–3650 | `flow_windows` y ventanas |
| `RETENTION_DAILY_TRENDS_DAYS` | 90 | 1–3650 | `daily_trends` |
| `RETENTION_SIEM_OUTBOX_DAYS` | 7 | 1–3650 | `siem_outbox` |
| `RETENTION_ALERT_RULE_STATE_DAYS` | 90 | 1–3650 | `alert_rule_state` |
| `EXPORT_PDF_ROW_LIMIT` | 2000 | 1–10000 | Export PDF |
| `EXPORT_TABULAR_ROW_LIMIT` | 10000 | 1–10000 | Export CSV/XLSX |

## Operación

- La limpieza siguiente (`/api/cron/cleanup` o el job correspondiente) aplica
  los plazos nuevos. Cambiar un plazo no reescribe datos históricos.
- Los topes de PDF y tabular se mantienen separados y se leen en
  `web/app/api/export/route.ts`.
- `anomaly_candidates` y `baseline_commands` se podan a 30 días fijos (no configurables por entorno; ver `RETENTION_DAYS` en `web/lib/cleanup/retention.ts`); las reglas de
  alerta (`alert_rules`) permanecen hasta su eliminación desde la UI.
- Checklist de verificación: definir una variable fuera de rango, arrancar y
  confirmar que el proceso falla nombrando la variable; corregirla y arrancar.
- Rollback: volver a los valores por defecto quitando las variables; no hay
  migración que revertir.
