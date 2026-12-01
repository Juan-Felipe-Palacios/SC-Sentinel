-- web/lib/db/migrations/0019_ingest-watch-state.sql
-- Estado del webhook de silencio del ingest: una fila por device, sobrescrita en
-- cada chequeo del cron. Guarda el episodio vigente para no repetir el aviso.
-- No es una serie temporal: no entra en RETENTION_DAYS y se borra con el device
-- por la FK (ON DELETE cascade). No guarda identificadores de host (clase B/C).
CREATE TABLE "ingest_watch_state" (
	"device_id" text PRIMARY KEY NOT NULL,
	"level" text NOT NULL,
	"episode_started_at" timestamp with time zone,
	"notified_level" text,
	"notified_at" timestamp with time zone,
	"last_recorded_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ingest_watch_state" ADD CONSTRAINT "ingest_watch_state_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "ingest_watch_state" ADD CONSTRAINT "ingest_watch_state_level_check"
  CHECK ("level" IN ('unknown', 'ok', 'atrasado', 'caido'));
--> statement-breakpoint
ALTER TABLE "ingest_watch_state" ADD CONSTRAINT "ingest_watch_state_notified_level_check"
  CHECK ("notified_level" IS NULL OR "notified_level" IN ('unknown', 'ok', 'atrasado', 'caido'));
