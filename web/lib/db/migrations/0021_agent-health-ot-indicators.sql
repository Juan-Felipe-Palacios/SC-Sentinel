-- web/lib/db/migrations/0021_agent-health-ot-indicators.sql
-- Indicadores de salud OT derivados del bloque `ot` de la ventana (M6).
-- Aditivos y nullable: un agente que no emite bloque `ot` (o una ventana sin
-- bloque) deja NULL en las tres columnas. Sin backfill.

ALTER TABLE agent_health
  ADD COLUMN ot_assets_count bigint,
  ADD COLUMN ot_protocols jsonb,
  ADD COLUMN ot_events_count bigint;