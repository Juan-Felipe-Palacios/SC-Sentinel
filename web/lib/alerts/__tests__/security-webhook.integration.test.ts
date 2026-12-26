// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Estado de las alertas de seguridad sobre las migraciones reales (PGlite):
// dedup persistido, reapertura, canales por device y conteo de fallos.
// No abre red ni toca Neon.

import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { PGlite } from '@electric-sql/pglite';
import { drizzle, type PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import {
  countAuthFailuresSince,
  readSecurityAlertState,
  recordAuthFailure,
  resolveSecurityIncident,
  saveSecurityAlertState,
} from '../security-webhook';
import type { QueryDb } from '@/lib/query/db-rows';

const migrationsFolder = fileURLToPath(new URL('../../db/migrations', import.meta.url));
const NOW = Date.parse('2026-12-11T12:00:00Z');

let client: PGlite | undefined;
let queryDb: QueryDb;

beforeAll(async () => {
  client = new PGlite();
  const db = drizzle(client);
  queryDb = db as unknown as QueryDb;
  await migrate(db, { migrationsFolder });
}, 30_000);

beforeEach(async () => {
  await (queryDb as unknown as PgliteDatabase).execute(
    sql`TRUNCATE TABLE security_alert_state, security_auth_failures`
  );
});

afterAll(async () => {
  await client?.close();
});

describe('security_alert_state', () => {
  it('guarda y lee el estado del incidente', async () => {
    await saveSecurityAlertState(
      { event_type: 'spool_overflow', last_sent_at: new Date(NOW).toISOString(), incident_open: true },
      queryDb
    );

    const state = await readSecurityAlertState('spool_overflow', queryDb);

    expect(state).toEqual({
      event_type: 'spool_overflow',
      device_id: 'global',
      last_sent_at: new Date(NOW).toISOString(),
      incident_open: true,
      channels: {},
    });
  });

  it('el upsert es idempotente por tipo de evento', async () => {
    await saveSecurityAlertState(
      { event_type: 'spool_overflow', last_sent_at: new Date(NOW).toISOString(), incident_open: true },
      queryDb
    );
    await saveSecurityAlertState(
      { event_type: 'spool_overflow', last_sent_at: new Date(NOW + 60_000).toISOString(), incident_open: false },
      queryDb
    );

    const rows = await (queryDb as unknown as PgliteDatabase).execute<{ total: string }>(
      sql`SELECT COUNT(*)::text AS total FROM security_alert_state`
    );
    expect(Number(rows.rows[0]?.total)).toBe(1);
    expect((await readSecurityAlertState('spool_overflow', queryDb))?.incident_open).toBe(false);
  });

  it('resuelve solo el incidente pedido', async () => {
    await saveSecurityAlertState(
      { event_type: 'spool_overflow', last_sent_at: new Date(NOW).toISOString(), incident_open: true },
      queryDb
    );
    await saveSecurityAlertState(
      { event_type: 'auth_failure_burst', last_sent_at: new Date(NOW).toISOString(), incident_open: true },
      queryDb
    );

    await resolveSecurityIncident('spool_overflow', queryDb);

    expect((await readSecurityAlertState('spool_overflow', queryDb))?.incident_open).toBe(false);
    expect((await readSecurityAlertState('auth_failure_burst', queryDb))?.incident_open).toBe(true);
  });

  it('clave compuesta (event_type, device_id), canales y resolucion por device', async () => {
    await saveSecurityAlertState(
      {
        event_type: 'spool_overflow',
        last_sent_at: new Date(NOW).toISOString(),
        incident_open: true,
        channels: {
          slack: {
            status: 'sent',
            attempts: 1,
            last_error: null,
            last_sent_at: new Date(NOW).toISOString(),
          },
          teams: {
            status: 'failed',
            attempts: 4,
            last_error: 'request_failed',
            last_sent_at: new Date(NOW + 1000).toISOString(),
          },
        },
      },
      queryDb,
      'dev_a'
    );
    await saveSecurityAlertState(
      {
        event_type: 'spool_overflow',
        last_sent_at: new Date(NOW + 5000).toISOString(),
        incident_open: true,
        channels: {},
      },
      queryDb,
      'dev_b'
    );

    const rows = await (queryDb as unknown as PgliteDatabase).execute<{ total: string }>(
      sql`SELECT COUNT(*)::text AS total FROM security_alert_state`
    );
    expect(Number(rows.rows[0]?.total)).toBe(2);
    const a = await readSecurityAlertState('spool_overflow', queryDb, 'dev_a');
    expect(a?.channels?.slack?.status).toBe('sent');
    expect(a?.channels?.teams).toMatchObject({ status: 'failed', attempts: 4 });

    await resolveSecurityIncident('spool_overflow', queryDb, 'dev_a');
    expect((await readSecurityAlertState('spool_overflow', queryDb, 'dev_a'))?.incident_open).toBe(false);
    expect((await readSecurityAlertState('spool_overflow', queryDb, 'dev_b'))?.incident_open).toBe(true);

    await saveSecurityAlertState(
      {
        event_type: 'spool_overflow',
        last_sent_at: new Date(NOW + 9000).toISOString(),
        incident_open: false,
        channels: {},
      },
      queryDb,
      'dev_b'
    );
    const after = await (queryDb as unknown as PgliteDatabase).execute<{ total: string }>(
      sql`SELECT COUNT(*)::text AS total FROM security_alert_state`
    );
    expect(Number(after.rows[0]?.total)).toBe(2);
  });
});

describe('security_auth_failures', () => {
  it('cuenta solo los fallos dentro de la ventana', async () => {
    await recordAuthFailure('device_token_unknown', queryDb);
    await recordAuthFailure('empty_bearer_token', queryDb);
    await (queryDb as unknown as PgliteDatabase).execute(
      sql`INSERT INTO security_auth_failures (id, reason, created_at)
          VALUES ('old', 'device_token_unknown', ${new Date(NOW - 60 * 60_000).toISOString()}::timestamptz)`
    );

    expect(await countAuthFailuresSince(Date.now() - 10 * 60_000, queryDb)).toBe(2);
  });

  it('normaliza la razon y no guarda identificadores de host', async () => {
    await recordAuthFailure('device_token_unknown; ip=10.0.0.5', queryDb);

    const rows = await (queryDb as unknown as PgliteDatabase).execute<{ reason: string }>(
      sql`SELECT reason FROM security_auth_failures`
    );
    expect(rows.rows[0]?.reason).toBe('device_token_unknownip10005');
  });
});
