# ADR-0030 — Alertas por canal y device

- **Estado:** Aceptado.
- **Fecha:** 2026-12-14 (decisión del propietario); redactado en Fase 0 el 2026-12-16.
- **Decisión del propietario:** PD-05 del plan de release v0.1.18.
- **Contexto:** D10 del roadmap (webhook desde la nube), ADR-0007, ADR-0028 (marco).
- **Relacionado:** `web/lib/alerts/security-webhook.ts`, migración `0026_alert_devices_and_channels.sql` (Fase 3).

## 1. Decisión

La misma alerta se entrega a Slack y Teams de forma simultánea, con deduplicación por canal. El estado por canal vive en `security_alert_state.channels` (jsonb) y la clave de deduplicación pasa a `(event_type, device_id)`. Un fallo de un canal no bloquea al otro ni la alerta local.

`device_id` es un identificador interno de control, no dato de clase C. No se incluye en los payloads de alertas ni de SIEM; los payloads solo llevan tipo, severidad, detalle y ventana.

Para Teams se envía Adaptive Card; para Slack, el formato actual. La documentación oficial de Microsoft Teams se verificó el 2026-12-26 (ver §5): el envío usa Workflows webhook con `type: "message"`, `attachments` y `contentType: "application/vnd.microsoft.card.adaptive"`; `AdaptiveCard` versión `1.4` con `TextBlock` y `FactSet`.

## 2. Exclusión y consumidor

- **Exclusión v1:** no hay exclusión directa; extiende D10 y el webhook único de ADR-0007 sin introducir multi-tenant.
- **Consumidor:** propietario con canales Slack y Teams.

## 3. Consecuencias

1. La migración `0026` cambia la PK de `security_alert_state` a `(event_type, device_id)`, agrega `channels` jsonb y agrega `device_id` a `alerts` con relleno `'global'`.
2. `0026` es la excepción de compatibilidad hacia atrás: tras aplicarla no se despliega una web anterior a la Fase 3.
3. La tabla `alerts` no tiene `created_at`: la fecha de creación real es `flow_windows.start_at` y la API la expone desde ahí. Por eso el índice de `0026` es `alerts_device_window_idx` sobre `alerts (device_id, window_id)`, que sirve al filtrado por dispositivo y al join por ventana sin duplicar el timestamp. No se agrega una columna `created_at` redundante.
4. Retención existente de 90 días y entrada en `/legal/privacy`.
5. Límite de 4 KB por canal con JSON válido y guardas SSRF existentes.
6. El estado por canal vive en `security_alert_state.channels` con clave `(event_type, device_id)` y no se expone en `/api/alerts` ni en la UI de alertas: los eventos de seguridad no se insertan como filas en `alerts`, por lo que un join por `rule_id` nunca tendría datos. Si se necesita mostrarlo, va por un endpoint de seguridad dedicado.

## 4. Rollback

La web de la Fase 3 con `FEATURE_TEAMS` apagada conserva el canal único y el formato actual, usando el estado ya compatible con `(event_type, device_id)`. Rollback por `forward-fix`; no se revierte la PK a la forma anterior.

## 5. Referencias

- `docs/plans/plan-release-v0.1.18.md` Fase 3 y tabla 4.1.
- ADR-0028.
- Microsoft Teams — Adaptive Cards reference: `https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/cards-reference` (actualizado 2026-12-22; consultado 2026-12-26).
- Microsoft Teams — Create incoming webhooks / Workflows webhooks: `https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/connectors-using` (actualizado 2026-12-14; consultado 2026-12-26).
- Slack Incoming Webhooks: formato existente de `formatWebhookBody` (sin cambio en Fase 3).
