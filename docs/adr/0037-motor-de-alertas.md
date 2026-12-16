# ADR-0037 — Motor de alertas híbrido

- **Estado:** Aceptado.
- **Fecha:** 2026-12-14 (decisión del propietario); redactado en Fase 0 el 2026-12-16.
- **Decisión del propietario:** PD-12 del plan de release v0.1.18.
- **Contexto:** piso determinista existente en el nodo, ADR-0028 (marco).
- **Relacionado:** migración `0029_alert_rules.sql`, `web/lib/alerts/engine.ts`, Fase 8.

## 1. Decisión

El motor es híbrido: el agente mantiene el piso determinista local y la nube evalúa reglas configurables por el propietario. La condición es un objeto JSON `all` de 1 a 3 cláusulas AND con `field` en `severity`, `event_type` o `count`, `op` en `eq`, `in` o `gte` y `value` tipado. No se admiten campos de clase C ni SQL libre.

Las reglas configuradas se evalúan por ventana con un presupuesto de 50 reglas; si se agota, las restantes se evalúan en el siguiente ciclo y se registra el retraso. Las alertas generadas se deduplican por `(rule_id, device_id, last_window_start)` y se propagan a los canales de la Fase 3 y a `siem_outbox` de la Fase 6.

## 2. Exclusión y consumidor

- **Exclusión v1:** ninguna; extiende el piso determinista sin reemplazarlo.
- **Consumidor:** propietario (configuración de reglas).

## 3. Consecuencias

1. Dos tablas nuevas (`alert_rules` y `alert_rule_state`); `alert_rule_state` tiene retención de 90 días y entrada en `/legal/privacy`.
2. `alert_rules` es configuración del propietario, exenta de retención por edad; se respalda en el export de configuración y se documenta como tal.
3. Con `FEATURE_ALERT_RULES` apagada no se evalúan reglas ni se exponen rutas/UI.
4. No se borran reglas del propietario sin N4.

## 4. Rollback

Desactivar `FEATURE_ALERT_RULES=0`; las tablas son aditivas y la retención limpia `alert_rule_state`.

## 5. Referencias

- `docs/plans/plan-release-v0.1.18.md` Fase 8 y tabla 4.1.
- ADR-0028.
