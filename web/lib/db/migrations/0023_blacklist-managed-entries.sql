-- web/lib/db/migrations/0023_blacklist-managed-entries.sql
-- Blacklist gestionada desde el dashboard (Fase 3 del plan blacklist-bitwire).
-- Solo entradas manuales del operador: el ADR-0027 (opción A+B) prohíbe
-- persistir datos derivados del feed de bitwire en Neon.
-- Exenta de poda por edad (ADR-0027 §1): es intención del operador y muere con
-- el device por ON DELETE CASCADE.

CREATE TABLE blacklist_managed_entries (
  id text PRIMARY KEY,
  device_id text NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  ip_or_cidr text NOT NULL,
  source text NOT NULL DEFAULT 'manual',
  note text,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT blacklist_managed_entries_range_chk
    CHECK (char_length(ip_or_cidr) BETWEEN 1 AND 64),
  CONSTRAINT blacklist_managed_entries_source_chk
    CHECK (source = 'manual'),
  CONSTRAINT blacklist_managed_entries_note_chk
    CHECK (note IS NULL OR char_length(note) <= 240)
);--> statement-breakpoint

CREATE UNIQUE INDEX blacklist_managed_entries_device_range_idx
  ON blacklist_managed_entries(device_id, ip_or_cidr);--> statement-breakpoint

CREATE INDEX blacklist_managed_entries_device_idx
  ON blacklist_managed_entries(device_id);
