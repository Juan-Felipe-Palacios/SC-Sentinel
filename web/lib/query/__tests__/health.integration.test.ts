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
let DISCARDS: { recentAt: string; olderAt: string; expiredAt: string };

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
  // Fechas relativas a `now()` para que el filtro de 7 días no dependa del
  // día en que se ejecuta la suite (evita la bomba de tiempo).
  const now = Math.floor(Date.now() / 60_000) * 60_000;
  DISCARDS = {
    recentAt: new Date(now - 60 * 60 * 1000).toISOString(),
    olderAt: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
    expiredAt: new Date(now - 8 * 24 * 60 * 60 * 1000).toISOString(),
  };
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
    expect(health.ot_last_discard_at).toBe(DISCARDS.recentAt);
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
    expect(health.ingest_cadence_ms).toBeNull();
  });
});

describe('queryHealth · cadencia del ingest', () => {
  // Relativo a `now()` a propósito: la consulta filtra por los últimos 7 días, así
  // que una fecha fija convertiría estos tests en una bomba de tiempo.
  const base = Date.now() - 3 * 60_000;
  const DAY = 24 * 60 * 60_000;

  /** Serie regular de 5 reportes cada 15 min: la mediana tiene que dar 15 min. */
  async function seedRegularSeries() {
    await db.execute(sql`DELETE FROM agent_health`);
    for (let index = 0; index < 5; index += 1) {
      await insertHealth({
        id: `hlt_cad_${index}`,
        recordedAt: new Date(base - (4 - index) * 15 * 60_000).toISOString(),
        packetsSeen: 100 + index,
        otBlockDiscarded: false,
        otBlockBytes: null,
        otDiscardReason: null,
      });
    }
  }

  it('mide la cadencia con la mediana de los recorded_at', async () => {
    await seedRegularSeries();

    const health = await queryHealth(DEVICE_ID, queryDb);

    expect(health.ingest_cadence_ms).toBe(15 * 60_000);
  });

  it('una caída larga entre syncs no falsea la mediana', async () => {
    await seedRegularSeries();
    // Corte de 6 días antes de la serie (dentro de la retención): un solo hueco
    // enorme no mueve la mediana.
    await insertHealth({
      id: 'hlt_cad_gap',
      recordedAt: new Date(base - 6 * DAY).toISOString(),
      packetsSeen: 1,
      otBlockDiscarded: false,
      otBlockBytes: null,
      otDiscardReason: null,
    });

    const health = await queryHealth(DEVICE_ID, queryDb);

    expect(health.ingest_cadence_ms).toBe(15 * 60_000);
  });

  it('con un solo reporte no hay cadencia medible', async () => {
    await db.execute(sql`DELETE FROM agent_health`);
    await insertHealth({
      id: 'hlt_only',
      recordedAt: new Date(base).toISOString(),
      packetsSeen: 100,
      otBlockDiscarded: false,
      otBlockBytes: null,
      otDiscardReason: null,
    });

    const health = await queryHealth(DEVICE_ID, queryDb);

    expect(health.ingest_cadence_ms).toBeNull();
  });

  it('ignora los reportes fuera de la retención de 7 días', async () => {
    await seedRegularSeries();
    // Muestras viejas con otra cadencia (1 h): si entraran, la mediana cambiaría.
    for (let index = 0; index < 8; index += 1) {
      await insertHealth({
        id: `hlt_old_${index}`,
        recordedAt: new Date(base - 30 * DAY + index * 60 * 60_000).toISOString(),
        packetsSeen: 1,
        otBlockDiscarded: false,
        otBlockBytes: null,
        otDiscardReason: null,
      });
    }

    const health = await queryHealth(DEVICE_ID, queryDb);

    expect(health.ingest_cadence_ms).toBe(15 * 60_000);
  });
});

describe('queryHealth · anclas del device', () => {
  it('un device sin ningún reporte devuelve el alta como ancla', async () => {
    await db.execute(sql`DELETE FROM agent_health`);
    await db.execute(sql`
      UPDATE devices SET enrolled_at = '2026-11-20T09:00:00Z'::timestamptz, last_seen_at = NULL
      WHERE id = ${DEVICE_ID}
    `);

    const health = await queryHealth(DEVICE_ID, queryDb);

    expect(health.recorded_at).toBeNull();
    expect(health.last_seen_at).toBeNull();
    expect(health.enrolled_at).toBe('2026-11-20T09:00:00.000Z');
    expect(health.ingest_cadence_ms).toBeNull();
  });

  it('devuelve el último ingest aceptado aunque no queden filas de agent_health', async () => {
    await db.execute(sql`DELETE FROM agent_health`);
    await db.execute(sql`
      UPDATE devices SET last_seen_at = '2026-11-26T05:39:00Z'::timestamptz WHERE id = ${DEVICE_ID}
    `);

    const health = await queryHealth(DEVICE_ID, queryDb);

    expect(health.recorded_at).toBeNull();
    expect(health.last_seen_at).toBe('2026-11-26T05:39:00.000Z');
    expect(health.enrolled_at).not.toBeNull();
  });

  it('con reportes devuelve las dos anclas', async () => {
    await db.execute(sql`
      UPDATE devices SET last_seen_at = ${DISCARDS.recentAt}::timestamptz WHERE id = ${DEVICE_ID}
    `);

    const health = await queryHealth(DEVICE_ID, queryDb);

    expect(health.recorded_at).toBe(DISCARDS.recentAt);
    expect(health.last_seen_at).toBe(DISCARDS.recentAt);
    expect(health.enrolled_at).not.toBeNull();
  });

  it('sin device no hay anclas', async () => {
    const health = await queryHealth(null, queryDb);

    expect(health.enrolled_at).toBeNull();
    expect(health.last_seen_at).toBeNull();
  });
});
