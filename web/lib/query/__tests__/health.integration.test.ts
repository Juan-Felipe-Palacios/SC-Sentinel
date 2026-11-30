// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Agregado de descartes del bloque `ot` en `agent_health` (M6 F1.5):
// `queryHealth` devuelve el conteo de ventanas con descarte en los últimos
// 7 días, los bytes descartados y la última vez, sin traer las filas.
// PGlite sobre las migraciones reales; no abre red ni toca Neon.

import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { PGlite } from '@electric-sql/pglite';
import { drizzle, type PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { queryHealth } from '../health';
import type { QueryDb } from '../db-rows';

const migrationsFolder = fileURLToPath(new URL('../../db/migrations', import.meta.url));

const DEVICE_ID = 'dev_health';
const DISCARDS = {
  recentAt: '2026-11-29T10:00:00Z',
  olderAt: '2026-11-29T09:00:00Z',
  expiredAt: '2026-11-01T09:00:00Z',
};

let client: PGlite | undefined;
let db: PgliteDatabase;
let queryDb: QueryDb;

interface HealthSeed {
  id: string;
  recordedAt: string;
  packetsSeen: number;
  otBlockDiscarded: boolean;
  otBlockBytes: number | null;
  otDiscardReason: string | null;
}

async function insertHealth(seed: HealthSeed) {
  await db.execute(sql`
    INSERT INTO agent_health (
      id, device_id, capture_status, packets_seen, packets_dropped, parse_errors,
      ot_block_discarded, ot_block_bytes, ot_discard_reason, recorded_at
    )
    VALUES (
      ${seed.id}, ${DEVICE_ID}, 'live', ${seed.packetsSeen}, 0, 0,
      ${seed.otBlockDiscarded}, ${seed.otBlockBytes}, ${seed.otDiscardReason},
      ${seed.recordedAt}::timestamptz
    )
  `);
}

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client);
  queryDb = db as unknown as QueryDb;

  await migrate(db, { migrationsFolder });
}, 30_000);

beforeEach(async () => {
  await db.execute(sql`TRUNCATE TABLE agent_health, devices CASCADE`);
  await db.execute(sql`INSERT INTO devices (id, token_hash) VALUES (${DEVICE_ID}, 'hash_h')`);

  // Un descarte reciente, uno previo dentro de la ventana y uno fuera de los 7 días.
  await insertHealth({
    id: 'hlt_1',
    recordedAt: DISCARDS.olderAt,
    packetsSeen: 100,
    otBlockDiscarded: false,
    otBlockBytes: null,
    otDiscardReason: null,
  });
  await insertHealth({
    id: 'hlt_2',
    recordedAt: DISCARDS.recentAt,
    packetsSeen: 110,
    otBlockDiscarded: true,
    otBlockBytes: 9216,
    otDiscardReason: 'oversize',
  });
  await insertHealth({
    id: 'hlt_3',
    recordedAt: DISCARDS.expiredAt,
    packetsSeen: 90,
    otBlockDiscarded: true,
    otBlockBytes: 500,
    otDiscardReason: 'invalid',
  });
});

afterAll(async () => {
  await client?.close();
});

describe('queryHealth · descartes del bloque ot', () => {
  it('cuenta solo los descartes de los últimos 7 días y suma sus bytes', async () => {
    const health = await queryHealth(DEVICE_ID, queryDb);

    expect(health.ot_discarded_windows_7d).toBe(1);
    expect(health.ot_discarded_bytes_7d).toBe(9216);
    expect(health.ot_last_discard_at).toBe('2026-11-29T10:00:00.000Z');
  });

  it('la fila más reciente sigue mandando para el resto de la salud', async () => {
    const health = await queryHealth(DEVICE_ID, queryDb);

    expect(health.packets_seen).toBe(110);
    expect(health.capture_status).toBe('live');
  });

  it('sin descartes el agregado queda en cero, no en null', async () => {
    await db.execute(sql`DELETE FROM agent_health WHERE ot_block_discarded`);

    const health = await queryHealth(DEVICE_ID, queryDb);

    expect(health.ot_discarded_windows_7d).toBe(0);
    expect(health.ot_discarded_bytes_7d).toBe(0);
    expect(health.ot_last_discard_at).toBeNull();
  });

  it('sin device devuelve el agregado vacío', async () => {
    const health = await queryHealth(null, queryDb);

    expect(health.ot_discarded_windows_7d).toBe(0);
    expect(health.ot_discarded_bytes_7d).toBe(0);
    expect(health.ot_last_discard_at).toBeNull();
  });
});
