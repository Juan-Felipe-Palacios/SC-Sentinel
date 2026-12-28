-- web/lib/db/migrations/0029_alert_rules.sql
-- Reglas de alertas configurables (Fase 8, ADR-0037, v0.1.18).
--
-- `alert_rules` es configuración del propietario (sin retención por edad).
-- `alert_rule_state` guarda el estado por regla y device; retención 90 días.
CREATE TABLE "alert_rules" (
  "id" bigserial PRIMARY KEY,
  "name" text NOT NULL UNIQUE,
  "enabled" boolean NOT NULL DEFAULT true,
  "severity" text NOT NULL CHECK (severity IN ('low','medium','high','critical')),
  "condition" jsonb NOT NULL,
  "cooldown_seconds" integer NOT NULL DEFAULT 300 CHECK (cooldown_seconds >= 0),
  "device_id" text NULL REFERENCES "devices"("id") ON DELETE CASCADE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE TABLE "alert_rule_state" (
  "rule_id" bigint NOT NULL REFERENCES "alert_rules"("id") ON DELETE CASCADE,
  "device_id" text NOT NULL DEFAULT 'global',
  "last_fired_at" timestamptz,
  "last_window_start" timestamptz,
  "incident_open" boolean NOT NULL DEFAULT false,
  PRIMARY KEY ("rule_id", "device_id")
);
