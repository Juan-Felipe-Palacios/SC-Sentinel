// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Outbox SIEM contra PostgreSQL real (PGlite): bandera, transporte,
// reintentos y drain HTTPS. No abre red ni toca Neon.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { queryRows, type QueryDb } from '@/lib/query/db-rows';
import {
  drainSiemOutbox,
  enqueueSiemEvent,
  recordSiemAck,
  SIEM_MAX_QUEUE_ROWS,
} from '@/lib/siem/outbox';

const migrationPath = (name: string) =>
  fileURLToPath(new URL(`../../db/migrations/${name}`, import.meta.url));

const ENV_KEYS = [
  'FEATURE_SIEM',
  'SIEM_TRANSPORT',
  'SIEM_WEBHOOK_URL',
  'SIEM_SYSLOG_TARGET_DEVICE_ID',
] as const;

let client: PGlite | undefined;
let queryDb: QueryDb;
let savedEnv: Record<string, string | undefined> = {};

async function countRows(): Promise<number> {
  const rows = await queryRows<{ count: string }>(
    queryDb,
    sql`SELECT count(*)::text AS count FROM siem_outbox`
  );
  return Number(rows[0]?.count ?? 0);
}

async function insertPending(transport = 'https'): Promise<number> {
  const result = await client!.query<{ id: string }>(
    `INSERT INTO siem_outbox (event_type, payload, device_id, transport)
     VALUES ('ingest.rejected', '{}'::jsonb, NULL, $1) RETURNING id`,
    [transport]
  );
  return Number(result.rows[0]!.id);
}

beforeAll(async () => {
  client = new PGlite();
  await client.exec(readFileSync(migrationPath('0028_siem_outbox.sql'), 'utf8'));
  queryDb = drizzle(client) as unknown as QueryDb;
}, 30_000);

afterAll(async () => {
  await client?.close();
});

beforeEach(async () => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  process.env.FEATURE_SIEM = '1';
  await client!.query('DELETE FROM siem_outbox');
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('enqueueSiemEvent', () => {
  it('con FEATURE_SIEM apagada no encola', async () => {
    delete process.env.FEATURE_SIEM;
    await enqueueSiemEvent(
      {
        eventType: 'alert.created',
        data: { severity: 'high', event_type: 'beaconing', count: 1, window_start: 'x' },
        deviceId: 'dev_a',
      },
      queryDb
    );
    expect(await countRows()).toBe(0);
  });

  it('encola por HTTPS con payload clase B y device_id', async () => {
    await enqueueSiemEvent(
      {
        eventType: 'alert.created',
        data: {
          severity: 'high',
          event_type: 'beaconing',
          count: 2,
          window_start: '2026-12-26T10:00:00.000Z',
          device_id: 'dev_leak',
        },
        deviceId: 'dev_a',
      },
      queryDb
    );
    const rows = await queryRows<{
      event_type: string;
      payload: Record<string, unknown>;
      device_id: string | null;
      transport: string;
      status: string;
    }>(queryDb, sql`SELECT event_type, payload, device_id, transport, status FROM siem_outbox`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      event_type: 'alert.created',
      device_id: 'dev_a',
      transport: 'https',
      status: 'pending',
    });
    expect(rows[0]!.payload).toEqual({
      type: 'alert.created',
      severity: 'high',
      event_type: 'beaconing',
      count: 2,
      window_start: '2026-12-26T10:00:00.000Z',
    });
  });

  it('syslog usa SIEM_SYSLOG_TARGET_DEVICE_ID si falta device_id', async () => {
    process.env.SIEM_TRANSPORT = 'syslog';
    process.env.SIEM_SYSLOG_TARGET_DEVICE_ID = 'dev_collector';
    await enqueueSiemEvent(
      {
        eventType: 'ingest.rejected',
        data: { reason: 'schema_validation', status: 400, occurred_at: '2026-12-26T10:00:00.000Z' },
      },
      queryDb
    );
    const rows = await queryRows<{ device_id: string | null; transport: string }>(
      queryDb,
      sql`SELECT device_id, transport FROM siem_outbox`
    );
    expect(rows).toEqual([{ device_id: 'dev_collector', transport: 'syslog' }]);
  });

  it('aplica backpressure cuando la cola llega a 10 000 filas', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await client!.query(
      `INSERT INTO siem_outbox (event_type, payload, device_id, transport)
       SELECT 'ingest.rejected', '{}'::jsonb, NULL, 'https'
       FROM generate_series(1, ${SIEM_MAX_QUEUE_ROWS})`
    );
    await enqueueSiemEvent(
      {
        eventType: 'alert.created',
        data: { severity: 'high', event_type: 'x', count: 1, window_start: 'x' },
        deviceId: 'dev_a',
      },
      queryDb
    );
    expect(await countRows()).toBe(SIEM_MAX_QUEUE_ROWS);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('siem_outbox_full'));
  }, 30_000);

  it('syslog sin device_id ni destino configurado no encola', async () => {
    process.env.SIEM_TRANSPORT = 'syslog';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await enqueueSiemEvent(
      {
        eventType: 'ingest.rejected',
        data: { reason: 'schema_validation', status: 400, occurred_at: '2026-12-26T10:00:00.000Z' },
      },
      queryDb
    );
    expect(await countRows()).toBe(0);
    expect(warn).toHaveBeenCalled();
  });
});

describe('recordSiemAck', () => {
  it('marca sent y delivered_at en un ack correcto', async () => {
    const id = await insertPending();
    await recordSiemAck({ id, status: 'sent' }, queryDb);
    const rows = await queryRows<{ status: string; delivered_at: unknown }>(
      queryDb,
      sql`SELECT status, delivered_at FROM siem_outbox WHERE id = ${id}`
    );
    expect(rows[0]!.status).toBe('sent');
    expect(rows[0]!.delivered_at).not.toBeNull();
  });

  it('un device no puede confirmar un evento syslog ajeno', async () => {
    const id = await insertPending('syslog');
    await client!.query(`UPDATE siem_outbox SET device_id = 'dev_owner' WHERE id = $1`, [id]);
    await recordSiemAck({ id, status: 'sent', deviceId: 'dev_other' }, queryDb);
    let rows = await queryRows<{ status: string }>(
      queryDb,
      sql`SELECT status FROM siem_outbox WHERE id = ${id}`
    );
    expect(rows[0]!.status).toBe('pending');

    await recordSiemAck({ id, status: 'sent', deviceId: 'dev_owner' }, queryDb);
    rows = await queryRows<{ status: string }>(
      queryDb,
      sql`SELECT status FROM siem_outbox WHERE id = ${id}`
    );
    expect(rows[0]!.status).toBe('sent');
  });

  it('un fallo limpia delivered_at para permitir el re-poll', async () => {
    const id = await insertPending('syslog');
    await client!.query(`UPDATE siem_outbox SET delivered_at = now() WHERE id = $1`, [id]);
    await recordSiemAck({ id, status: 'failed', error: 'tcp' }, queryDb);
    const rows = await queryRows<{ delivered_at: unknown; status: string }>(
      queryDb,
      sql`SELECT delivered_at, status FROM siem_outbox WHERE id = ${id}`
    );
    expect(rows[0]!.delivered_at).toBeNull();
    expect(rows[0]!.status).toBe('pending');
  });

  it('reintenta cuatro veces y pasa a dead al quinto fallo', async () => {
    const id = await insertPending();
    for (let attempt = 1; attempt <= 4; attempt++) {
      await recordSiemAck({ id, status: 'failed', error: `err ${attempt}` }, queryDb);
      const rows = await queryRows<{
        status: string;
        attempts: number;
        last_error: string;
        later: boolean;
      }>(
        queryDb,
        sql`SELECT status, attempts, last_error,
                   next_attempt_at > created_at AS later
            FROM siem_outbox WHERE id = ${id}`
      );
      expect(rows[0]).toMatchObject({
        status: 'pending',
        attempts: attempt,
        last_error: `err ${attempt}`,
        later: true,
      });
    }

    await recordSiemAck({ id, status: 'failed', error: 'err 5' }, queryDb);
    const rows = await queryRows<{ status: string; attempts: number }>(
      queryDb,
      sql`SELECT status, attempts FROM siem_outbox WHERE id = ${id}`
    );
    expect(rows[0]).toEqual({ status: 'dead', attempts: 5 });
  });
});

describe('drainSiemOutbox', () => {
  it('con FEATURE_SIEM apagada no envía', async () => {
    delete process.env.FEATURE_SIEM;
    process.env.SIEM_WEBHOOK_URL = 'https://198.51.100.10/hook';
    await insertPending();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(drainSiemOutbox({ database: queryDb })).resolves.toEqual({
      processed: 0,
      sent: 0,
      failed: 0,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sin SIEM_WEBHOOK_URL no envía', async () => {
    await insertPending();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(drainSiemOutbox({ database: queryDb })).resolves.toEqual({
      processed: 0,
      sent: 0,
      failed: 0,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('bloquea un webhook a dirección privada', async () => {
    process.env.SIEM_WEBHOOK_URL = 'https://127.0.0.1/hook';
    await insertPending();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(drainSiemOutbox({ database: queryDb })).resolves.toEqual({
      processed: 0,
      sent: 0,
      failed: 0,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it('envía pendientes HTTPS, ignora syslog y marca sent', async () => {
    process.env.SIEM_WEBHOOK_URL = 'https://198.51.100.10/hook';
    const id = await insertPending('https');
    await insertPending('syslog');
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(drainSiemOutbox({ database: queryDb })).resolves.toEqual({
      processed: 1,
      sent: 1,
      failed: 0,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://198.51.100.10/hook');
    expect(init.method).toBe('POST');

    const rows = await queryRows<{ status: string }>(
      queryDb,
      sql`SELECT status FROM siem_outbox WHERE id = ${id}`
    );
    expect(rows[0]!.status).toBe('sent');
  });

  it('registra un fallo HTTP y deja la fila pending para reintento', async () => {
    process.env.SIEM_WEBHOOK_URL = 'https://198.51.100.10/hook';
    const id = await insertPending('https');
    const fetchMock = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(drainSiemOutbox({ database: queryDb })).resolves.toEqual({
      processed: 1,
      sent: 0,
      failed: 1,
    });
    const rows = await queryRows<{ status: string; attempts: number; last_error: string }>(
      queryDb,
      sql`SELECT status, attempts, last_error FROM siem_outbox WHERE id = ${id}`
    );
    expect(rows[0]).toEqual({ status: 'pending', attempts: 1, last_error: 'HTTP 500' });
  });
});
