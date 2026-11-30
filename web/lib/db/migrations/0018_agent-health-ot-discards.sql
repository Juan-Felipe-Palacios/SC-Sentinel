-- web/lib/db/migrations/0018_agent-health-ot-discards.sql
-- M6 F1.5: contabilizar por ventana los descartes del bloque `ot`.
-- El bloque es único por snapshot, así que un booleano es exacto; los bytes y
-- el motivo son lo que permite al operador decidir qué hacer. Columnas
-- aditivas y con default: no requieren backfill ni tocan filas existentes.
ALTER TABLE "agent_health" ADD COLUMN "ot_block_discarded" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "agent_health" ADD COLUMN "ot_block_bytes" integer;
--> statement-breakpoint
ALTER TABLE "agent_health" ADD COLUMN "ot_discard_reason" text;
--> statement-breakpoint
ALTER TABLE "agent_health" ADD CONSTRAINT "agent_health_ot_discard_reason_check" CHECK ("ot_discard_reason" IN ('oversize','invalid'));
