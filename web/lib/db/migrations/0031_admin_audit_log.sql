-- web/lib/db/migrations/0031_admin_audit_log.sql
-- Auditoría de mutaciones administrativas (L4, auditoría 2026-11-09).
CREATE TABLE "admin_audit_log" (
  "id" text PRIMARY KEY,
  "actor" text NOT NULL,
  "actor_operator_id" text NULL,
  "action" text NOT NULL,
  "target_type" text NOT NULL,
  "target_id" text NOT NULL,
  "route" text NOT NULL,
  "method" text NOT NULL,
  "ip_anonymized" text NOT NULL,
  "outcome" text NOT NULL DEFAULT 'success',
  "details" jsonb NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE INDEX "admin_audit_created_at_idx" ON "admin_audit_log" ("created_at");
