// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Migracion 0026 sobre un esquema con la PK anterior de security_alert_state.
// Verifica relleno por defecto, clave compuesta, ON CONFLICT e indice de alerts.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

const migrationPath = (name: string) =>
  fileURLToPath(new URL(`../../db/migrations/${name}`, import.meta.url));

let client: PGlite | undefined;

beforeAll(async () => {
  client = new PGlite();
  await client.exec(readFileSync(migrationPath('0024_security-alerts.sql'), 'utf8'));
  await client.exec(`
    CREATE TABLE "alerts" (
      "id" text PRIMARY KEY NOT NULL,
      "window_id" text NOT NULL
    );
    INSERT INTO "security_alert_state" ("event_type", "last_sent_at", "incident_open")
      VALUES ('spool_overflow', '2026-12-11T12:00:00.000Z', true);
    INSERT INTO "alerts" ("id", "window_id") VALUES ('alert_old', 'win_old');
  `);
  await client.exec(readFileSync(migrationPath('0026_alert_devices_and_channels.sql'), 'utf8'));
}, 30_000);

afterAll(async () => {
  await client?.close();
});

describe('migracion 0026_alert_devices_and_channels', () => {
  it('rellena device_id global y channels vacio en filas existentes', async () => {
    const state = await client!.query<{
      device_id: string;
      channels: Record<string, unknown>;
      incident_open: boolean;
    }>(`SELECT device_id, channels, incident_open FROM security_alert_state WHERE event_type = 'spool_overflow'`);

    expect(state.rows[0]?.device_id).toBe('global');
    expect(state.rows[0]?.channels).toEqual({});
    expect(state.rows[0]?.incident_open).toBe(true);
  });

  it('permite el mismo event_type por device y aplica ON CONFLICT (event_type, device_id)', async () => {
    await client!.query(
      `INSERT INTO security_alert_state (event_type, device_id, incident_open)
       VALUES ('spool_overflow', 'dev_a', true)`
    );
    await client!.query(
      `INSERT INTO security_alert_state (event_type, device_id, incident_open, channels)
       VALUES ('spool_overflow', 'dev_a', true, '{"slack":{"status":"sent"}}'::jsonb)
       ON CONFLICT (event_type, device_id) DO UPDATE
       SET channels = EXCLUDED.channels, updated_at = now()`
    );

    const rows = await client!.query<{ device_id: string; channels: Record<string, unknown> }>(
      `SELECT device_id, channels FROM security_alert_state WHERE event_type = 'spool_overflow' ORDER BY device_id`
    );
    expect(rows.rows.map((row) => row.device_id)).toEqual(['dev_a', 'global']);
    expect(rows.rows[0]?.channels).toEqual({ slack: { status: 'sent' } });

    await expect(
      client!.query(
        `INSERT INTO security_alert_state (event_type, device_id) VALUES ('spool_overflow', 'dev_a')`
      )
    ).rejects.toThrow();
  });

  it('agrega device_id global a alerts y crea el indice (device_id, window_id)', async () => {
    const alert = await client!.query<{ device_id: string }>(
      `SELECT device_id FROM alerts WHERE id = 'alert_old'`
    );
    expect(alert.rows[0]?.device_id).toBe('global');

    const index = await client!.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'alerts' AND indexname = 'alerts_device_window_idx'`
    );
    expect(index.rows).toHaveLength(1);
  });
});
