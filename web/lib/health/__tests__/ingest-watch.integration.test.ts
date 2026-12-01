// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Estado del webhook de silencio sobre las migraciones reales (PGlite): una fila
// por device, sobrescrita en cada chequeo. No abre red ni toca Neon.

import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { PGlite } from '@electric-sql/pglite';
import { drizzle, type PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { queryRows, type QueryDb } from '@/lib/query/db-rows';
import { INGEST_ALERT_WEBHOOK_ENV, dbWatchDeps, readWatchState, runIngestWatch } from '../ingest-watch';

const migrationsFolder = fileURLToPath(new URL('../../db/migrations', import.meta.url));

const DEVICE_ID = 'dev_watch';
const MIN = 60_000;
const CADENCE = 15 * 60_000;
const NOW = Date.parse('2026-12-01T12:00:00Z');

let client: PGlite | undefined;
let db: PgliteDatabase;
let queryDb: QueryDb;

async function setEnrolledAt(afterMsAgo: number) {
  await db.execute(sql`
    UPDATE devices SET enrolled_at = ${new Date(NOW - afterMsAgo).toISOString()}::timestamptz
    WHERE id = ${DEVICE_ID}
  `);
}

async function seedHealth(recordedAts: string[]) {
  await db.execute(sql`DELETE FROM agent_health`);
  for (const [index, recordedAt] of recordedAts.entries()) {
    await db.execute(sql`
      INSERT INTO agent_health (id, device_id, capture_status, packets_seen, recorded_at)
      VALUES (${`hlt_watch_${index}`}, ${DEVICE_ID}, 'live', ${100 + index}, ${recordedAt}::timestamptz)
    `);
  }
}

/** Serie regular que termina en `lastAgoMs`: da cadencia medible de 15 min. */
async function seedSeriesEndingAt(lastAgoMs: number) {
  const last = NOW - lastAgoMs;
  await seedHealth([4, 3, 2, 1, 0].map((step) => new Date(last - step * CADENCE).toISOString()));
}

function webhookDeps() {
  return dbWatchDeps(queryDb, {
    now: () => NOW,
    env: { [INGEST_ALERT_WEBHOOK_ENV]: 'https://hooks.example.com/sentinel' } as unknown as NodeJS.ProcessEnv,
    fetchImpl: vi.fn().mockResolvedValue({ ok: true, status: 200 }),
  });
}

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client);
  queryDb = db as unknown as QueryDb;
  await migrate(db, { migrationsFolder });
}, 30_000);

beforeEach(async () => {
  await db.execute(sql`TRUNCATE TABLE agent_health, ingest_watch_state, devices CASCADE`);
  await db.execute(sql`INSERT INTO devices (id, token_hash) VALUES (${DEVICE_ID}, 'hash_w')`);
});

afterAll(async () => {
  await client?.close();
});

describe('estado del episodio de silencio', () => {
  it('avisa una vez y persiste el episodio', async () => {
    await seedSeriesEndingAt(100 * MIN);
    const deps = webhookDeps();

    const first = await runIngestWatch(DEVICE_ID, deps);

    expect(first.level).toBe('caido');
    expect(first.webhook).toBe('sent');
    const stored = await readWatchState(DEVICE_ID, queryDb);
    expect(stored).toMatchObject({ level: 'caido', notified_level: 'caido' });
    expect(stored?.episode_started_at).toBe(new Date(NOW).toISOString());
  });

  it('el segundo chequeo del mismo episodio no repite el POST', async () => {
    await seedSeriesEndingAt(100 * MIN);
    const deps = webhookDeps();
    await runIngestWatch(DEVICE_ID, deps);

    const second = await runIngestWatch(DEVICE_ID, deps);

    expect(second.webhook).toBe('not_needed');
    expect(vi.mocked(deps.fetchImpl!)).toHaveBeenCalledTimes(1);
  });

  it('tras recuperarse, un silencio nuevo vuelve a avisar', async () => {
    await seedSeriesEndingAt(100 * MIN);
    const deps = webhookDeps();
    await runIngestWatch(DEVICE_ID, deps);

    await seedSeriesEndingAt(1 * MIN);
    const recovered = await runIngestWatch(DEVICE_ID, deps);
    expect(recovered.level).toBe('ok');
    expect(recovered.webhook).toBe('not_needed');

    await seedSeriesEndingAt(100 * MIN);
    const again = await runIngestWatch(DEVICE_ID, deps);
    expect(again.level).toBe('caido');
    expect(again.webhook).toBe('sent');
    expect(vi.mocked(deps.fetchImpl!)).toHaveBeenCalledTimes(2);
  });

  it('un device enrolado que nunca reportó dispara el episodio una sola vez', async () => {
    await setEnrolledAt(40 * MIN);
    const deps = webhookDeps();

    const first = await runIngestWatch(DEVICE_ID, deps);

    expect(first.level).toBe('atrasado');
    expect(first.neverReported).toBe(true);
    expect(first.webhook).toBe('sent');
    const stored = await readWatchState(DEVICE_ID, queryDb);
    expect(stored).toMatchObject({ level: 'atrasado', notified_level: 'atrasado' });

    const second = await runIngestWatch(DEVICE_ID, deps);
    expect(second.webhook).toBe('not_needed');
    expect(vi.mocked(deps.fetchImpl!)).toHaveBeenCalledTimes(1);
  });

  it('el estado queda acotado a una fila por device', async () => {
    await seedSeriesEndingAt(100 * MIN);
    const deps = webhookDeps();
    await runIngestWatch(DEVICE_ID, deps);
    await runIngestWatch(DEVICE_ID, deps);

    const rows = await queryRows<{ total: number | string }>(
      queryDb,
      sql`SELECT COUNT(*)::int AS total FROM ingest_watch_state`
    );
    expect(Number(rows[0]?.total)).toBe(1);
  });
});
