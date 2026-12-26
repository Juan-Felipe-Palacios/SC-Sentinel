-- web/lib/db/migrations/0026_alert_devices_and_channels.sql
-- Alertas por canal y device (ADR-0030, Fase 3 v0.1.18).
--
-- `security_alert_state` pasa de una fila por tipo de evento a una fila por
-- `(event_type, device_id)` y guarda el estado de entrega por canal en
-- `channels` (jsonb). Las filas existentes quedan con device_id = 'global'.
-- `alerts` incorpora device_id (default 'global' para filas previas). El
-- índice usa (device_id, window_id): `alerts` no tiene created_at, la fecha
-- de creación real es `flow_windows.start_at` y la unión es por window_id.
ALTER TABLE "security_alert_state" ADD COLUMN "device_id" text DEFAULT 'global' NOT NULL;--> statement-breakpoint
ALTER TABLE "security_alert_state" ADD COLUMN "channels" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "security_alert_state" DROP CONSTRAINT "security_alert_state_pkey";--> statement-breakpoint
ALTER TABLE "security_alert_state" ADD CONSTRAINT "security_alert_state_pkey" PRIMARY KEY ("event_type", "device_id");--> statement-breakpoint
ALTER TABLE "alerts" ADD COLUMN "device_id" text DEFAULT 'global' NOT NULL;--> statement-breakpoint
CREATE INDEX "alerts_device_window_idx" ON "alerts" USING btree ("device_id", "window_id");
