# ADR-0032 — Retención de tendencias diarias

- **Estado:** Aceptado.
- **Fecha:** 2026-12-14 (decisión del propietario); redactado en Fase 0 el 2026-12-16.
- **Decisión del propietario:** PD-07 del plan de release v0.1.18.
- **Contexto:** retención de `flow_windows` (7 días), ADR-0021 (excepción de retención de `ot_assets`), ADR-0028 (marco).
- **Relacionado:** migración `0027_daily_trends.sql`, `web/lib/cleanup/rollup.ts`, `web/lib/cleanup/retention.ts` (Fase 4).

## 1. Decisión

La serie diaria agregada se conserva 90 días en la tabla `daily_trends`, con clave primaria `(device_id, day)`. Solo guarda agregados de clase A/B: bytes, paquetes, hosts observados, ventanas, alertas por severidad y `totals_complete`. No guarda nombres de host, IP, MAC ni payload.

La FK a `devices` usa `ON DELETE RESTRICT`: borrar un device con tendencias exige la ruta explícita de baja, que elimina también `daily_trends` en el mismo CTE (Fase 5). No se destruyen 90 días en silencio fuera de esa ruta.

## 2. Exclusión y consumidor

- **Exclusión v1:** ninguna; es una tabla nueva de agregados.
- **Consumidor:** propietario (vista de tendencias).

## 3. Consecuencias

1. La retención de 90 días se aplica en `runRetentionCleanup` y se documenta en `/legal/privacy`.
2. El rollup recalcula los 7 días UTC completos y es idempotente.
3. Los días sin datos se omiten en la respuesta; la UI muestra “sin datos”, no ceros.
4. El costo en storage y CU-horas se mide en la Fase 4.

## 4. Rollback

Dejar de invocar el rollup y desplegar la versión anterior, que ignora `daily_trends`. La tabla es aditiva; su `DROP TABLE` solo se ejecuta con N4.

## 5. Referencias

- `docs/plans/plan-release-v0.1.18.md` Fase 4 y tabla 4.1.
- ADR-0028.
- `docs/adr/0021-ot-assets-retention-exception.md`.
