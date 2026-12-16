# ADR-0031 — Totales reales en el snapshot

- **Estado:** Aceptado.
- **Fecha:** 2026-12-14 (decisión del propietario); redactado en Fase 0 el 2026-12-16.
- **Decisión del propietario:** PD-06 del plan de release v0.1.18.
- **Contexto:** snapshot v1, ADR-0028 (marco).
- **Relacionado:** `docs/contracts/window-snapshot.v1.schema.json`, `web/lib/schemas/ingest.ts`, `agent/crates/sc-aggregate`, Fase 4.

## 1. Decisión

El snapshot v1 agrega el campo opcional `totals` con `bytes_in`, `bytes_out` y `packets` (enteros ≥ 0) sobre todos los flujos de la ventana. No se crea v2. El esquema raíz mantiene `additionalProperties: false` y acepta `totals` como propiedad opcional.

Las ventanas sin `totals` quedan marcadas como incompletas; no se inventan totales a partir de los top hosts.

## 2. Exclusión y consumidor

- **Exclusión v1:** ninguna; el cambio es aditivo y compatible.
- **Consumidor:** propietario y la serie diaria de tendencias (Fase 4).

## 3. Consecuencias

1. Se actualizan el contrato JSON Schema, Zod, serde y el agente en el mismo cambio de contrato.
2. La web tolerante se despliega primero; después el agente.
3. Ante un rechazo de la web, el agente conserva el lote en el spool y lo reintenta sin descartar ventanas.
4. `flow_windows` no agrega columnas; el rollup lee `snapshot_json->'totals'`.

## 4. Rollback

Primero se revierte el agente (deja de enviar `totals`) y después la web. No se vuelve a una web con `additionalProperties: false` estricto mientras el agente nuevo envíe el campo.

## 5. Referencias

- `docs/plans/plan-release-v0.1.18.md` Fase 4 y tabla 4.1.
- ADR-0028.
- `docs/contracts/window-snapshot.v1.schema.json`.
