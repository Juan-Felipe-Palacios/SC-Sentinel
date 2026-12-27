-- web/lib/db/migrations/0028_siem_outbox.sql
-- SIEM outbox (Fase 6, ADR-0036, v0.1.18).
--
-- Cola de eventos de seguridad para exportar a un SIEM por HTTPS (y, solo si
-- la fase 0 verifica receptor, por syslog TCP/TLS desde el agente). Payload
-- clase B: sin device_id, IP, host, MAC ni nombres.
CREATE TABLE "siem_outbox" (
  "id" bigserial PRIMARY KEY,
  "event_type" text NOT NULL,
  "payload" jsonb NOT NULL,
  "device_id" text,
  "transport" text NOT NULL CHECK (transport IN ('https','syslog')),
  "status" text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','dead')),
  "attempts" integer NOT NULL DEFAULT 0,
  "next_attempt_at" timestamptz NOT NULL DEFAULT now(),
  "last_error" text,
  "delivered_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX "siem_outbox_status_next_idx" ON "siem_outbox" (status, next_attempt_at);--> statement-breakpoint
CREATE INDEX "siem_outbox_device_status_next_idx" ON "siem_outbox" (device_id, status, next_attempt_at);
