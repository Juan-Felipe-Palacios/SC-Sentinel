-- web/lib/db/migrations/0024_security-alerts.sql
-- Alertas de seguridad por webhook desde la nube (roadmap §3, D10).
--
-- `security_auth_failures` cuenta fallos de autenticación para el evento
-- `auth_failure_burst` (3+ en 10 min). No guarda IP, token ni host: solo la
-- razón normalizada y el instante (clase B). Entra en la retención (7 días).
--
-- `security_alert_state` es una fila por tipo de evento: última entrega y si el
-- incidente sigue abierto. Permite el dedup por ventana y la marca `reopened`.
-- No es una serie temporal y no entra en RETENTION_DAYS (como
-- `ingest_watch_state`).
CREATE TABLE "security_auth_failures" (
	"id" text PRIMARY KEY NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "security_auth_failures_created_idx" ON "security_auth_failures" USING btree ("created_at");--> statement-breakpoint
CREATE TABLE "security_alert_state" (
	"event_type" text PRIMARY KEY NOT NULL,
	"last_sent_at" timestamp with time zone,
	"incident_open" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
