-- web/lib/db/migrations/0030_anomaly_candidates.sql
-- Candidatos de anomalía y comandos de línea base (Fase 10, ADR-0038, v0.1.18).
CREATE TABLE "anomaly_candidates" (
  "id" bigserial PRIMARY KEY,
  "device_id" text NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
  "window_start" timestamptz NOT NULL,
  "signals" jsonb NOT NULL,
  "score" double precision NOT NULL,
  "status" text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  "interpretation" jsonb NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("device_id", "window_start")
);--> statement-breakpoint
CREATE INDEX "anomaly_candidates_status_created_idx" ON "anomaly_candidates" ("status", "created_at" DESC);--> statement-breakpoint
CREATE TABLE "baseline_commands" (
  "id" bigserial PRIMARY KEY,
  "device_id" text NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
  "action" text NOT NULL CHECK (action IN ('approve','reset')),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "delivered_at" timestamptz,
  "acked_at" timestamptz
);--> statement-breakpoint
CREATE INDEX "baseline_commands_pending_idx" ON "baseline_commands" ("device_id", "created_at") WHERE "delivered_at" IS NULL;
