# ADR-0030 — Alertas por canal y device

- **Estado:** Aceptado.
- **Fecha:** 2026-12-14 (decisión del propietario); redactado en Fase 0 el 2026-12-16.
- **Decisión del propietario:** PD-05 del plan de release v0.1.18.
- **Contexto:** D10 del roadmap (webhook desde la nube), ADR-0007, ADR-0028 (marco).
- **Relacionado:** `web/lib/alerts/security-webhook.ts`, migración `0026_alert_devices_and_channels.sql` (Fase 3).

## 1. Decisión

La misma alerta se entrega a Slack y Teams de forma simultánea, con deduplicación por canal. El estado por canal vive en `security_alert_state.channels` (jsonb) y la clave de deduplicación pasa a `(event_type, device_id)`. Un fallo de un canal no bloquea al otro ni la alerta local.

`device_id` es un identificador interno de control, no dato de clase C. No se incluye en los payloads de alertas ni de SIEM; los payloads solo llevan tipo, severidad, detalle y ventana.

Para Teams se envía Adaptive Card; para Slack, el formato actual. La verificación de la documentación oficial de Teams (URL y fecha) se registra en Fase 3, antes de implementar.

## 2. Exclusión y consumidor

- **Exclusión v1:** no hay exclusión directa; extiende D10 y el webhook único de ADR-0007 sin introducir multi-tenant.
- **Consumidor:** propietario con canales Slack y Teams.

## 3. Consecuencias

1. La migración `0026` cambia la PK de `security_alert_state` a `(event_type, device_id)` y agrega `device_id` a `alerts` con relleno `'global'`.
2. `0026` es la excepción de compatibilidad hacia atrás: tras aplicarla no se despliega una web anterior a la Fase 3.
3. Retención existente de 90 días y entrada en `/legal/privacy`.
4. Límite de 4 KB por canal con JSON válido y guardas SSRF existentes.

## 4. Rollback

La web de la Fase 3 con `FEATURE_TEAMS` apagada conserva el canal único y el formato actual, usando el estado ya compatible con `(event_type, device_id)`. Rollback por `forward-fix`; no se revierte la PK a la forma anterior.

## 5. Referencias

- `docs/plans/plan-release-v0.1.18.md` Fase 3 y tabla 4.1.
- ADR-0028.
- Documentación oficial de Microsoft Teams Adaptive Cards y de Slack Incoming Webhooks (verificación pendiente en Fase 3).
