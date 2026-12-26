-- web/lib/db/migrations/0027_daily_trends.sql
-- Tendencias diarias (ADR-0031, ADR-0032, Fase 4 v0.1.18).
--
-- Serie diaria agregada de clase A/B por device: bytes, paquetes, hosts
-- observados, ventanas, alertas por severidad y si los totales reales están
-- completos. No guarda nombres de host, IP, MAC ni payload.
-- ON DELETE RESTRICT: la baja explícita de un device elimina sus tendencias en
-- la Fase 5; no se destruyen 90 días en silencio fuera de esa ruta.
CREATE TABLE "daily_trends" (
  "device_id" text NOT NULL REFERENCES "devices"("id") ON DELETE RESTRICT,
  "day" date NOT NULL,
  "bytes_in" bigint NOT NULL DEFAULT 0,
  "bytes_out" bigint NOT NULL DEFAULT 0,
  "packets" bigint NOT NULL DEFAULT 0,
  "hosts_observed" integer NOT NULL DEFAULT 0,
  "windows_count" integer NOT NULL DEFAULT 0,
  "alerts_critical" integer NOT NULL DEFAULT 0,
  "alerts_high" integer NOT NULL DEFAULT 0,
  "alerts_medium" integer NOT NULL DEFAULT 0,
  "alerts_low" integer NOT NULL DEFAULT 0,
  "totals_complete" boolean NOT NULL DEFAULT false,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("device_id", "day")
);
