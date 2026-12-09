-- web/lib/db/migrations/0022_agent-health-blacklist-entries.sql
-- Conteo de entradas de la blacklist aplicada en el nodo (Fase 1 del plan
-- blacklist-bitwire). Aditivo y nullable: agentes antiguos dejan NULL.

ALTER TABLE agent_health
  ADD COLUMN blacklist_entries bigint;
