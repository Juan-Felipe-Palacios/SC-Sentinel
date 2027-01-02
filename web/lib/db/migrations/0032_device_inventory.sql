-- web/lib/db/migrations/0032_device_inventory.sql
-- Inventario LAN pasivo (tarea 2.5, ADR-0043, plan descubrimiento v1.3).
-- Tabla separada de ot_assets; no añade columna a agent_health.
-- Reversión: DROP TABLE IF EXISTS device_inventory;
--            DELETE FROM sc_schema_migrations WHERE name='0032_device_inventory.sql';
CREATE TABLE "device_inventory" (
  "id" bigserial PRIMARY KEY,
  "device_id" text NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
  "device_key" text NOT NULL,
  "ip_display" text,
  "mac" text,
  "hostname" text,
  "oui_vendor" text,
  "model" text,
  "device_type" text NOT NULL CHECK (device_type IN
    ('router','switch','ap','phone','laptop','desktop','server','tv',
     'console','camera','printer','iot','voip','nas','vm','unknown')),
  "os_family" text CHECK (os_family IN
    ('windows','linux','macos','ios','android','embedded','network','unknown')),
  "os_confidence" text NOT NULL CHECK (os_confidence IN ('confirmed','probable')),
  "type_confidence" text NOT NULL CHECK (type_confidence IN ('confirmed','probable')),
  "sources" text NOT NULL,
  "first_seen" timestamptz NOT NULL,
  "last_seen" timestamptz NOT NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("device_id", "device_key")
) WITH (fillfactor = 80);--> statement-breakpoint
CREATE INDEX "device_inventory_device_last_seen_idx"
  ON "device_inventory" ("device_id", "last_seen" DESC);--> statement-breakpoint
CREATE INDEX "device_inventory_last_seen_idx"
  ON "device_inventory" ("last_seen");
