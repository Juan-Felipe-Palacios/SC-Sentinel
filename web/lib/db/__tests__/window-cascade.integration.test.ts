// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Integridad referencial de las tablas derivadas de una ventana: `host_stats` y
// `asn_stats` deben morir con su `flow_windows` (retención y baja de device) y
// no deben aceptar un `window_id` inexistente. Antes de 0020 no había FK, así
// que borrar un device dejaba filas huérfanas que la retención nunca veía.
// PGlite sobre las migraciones reales; no abre red ni toca Neon.

import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { PGlite } from '@electric-sql/pglite';
import { drizzle, type PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));

let client: PGlite | undefined;
let db: PgliteDatabase;

async function insertDevice(id: string) {
  await db.execute(sql`INSERT INTO devices (id, token_hash) VALUES (${id}, ${`hash_${id}`})`);
}

async function insertWindow(deviceId: string, windowId: string) {
  await db.execute(sql`
    INSERT INTO flow_windows (id, device_id, window_id, start_at, end_at, sequence, snapshot_json)
    VALUES (
      ${`fw_${deviceId}_${windowId}`}, ${deviceId}, ${windowId},
      '2026-12-01T00:00:00Z'::timestamptz, '2026-12-01T00:00:30Z'::timestamptz, 1, '{}'::jsonb
    )
  `);
}

async function countOf(table: 'host_stats' | 'asn_stats'): Promise<number> {
  const rows = await db.execute<{ n: number | string }>(sql`SELECT count(*) AS n FROM ${sql.raw(table)}`);
  return Number(rows.rows[0]?.n ?? 0);
}

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client);
  await migrate(db, { migrationsFolder });
}, 30_000);

beforeEach(async () => {
  await db.execute(sql`TRUNCATE TABLE host_stats, asn_stats, flow_windows, ingest_batches, devices CASCADE`);
  await insertDevice('dev_1');
  await insertWindow('dev_1', 'win_1');
});

afterAll(async () => {
  await client?.close();
});

describe('cascada de las tablas derivadas de una ventana', () => {
  it('borrar la ventana borra sus host_stats y asn_stats', async () => {
    await db.execute(sql`INSERT INTO host_stats (id, window_id, host_key) VALUES ('hs_1', 'win_1', 'hk_1')`);
    await db.execute(sql`INSERT INTO asn_stats (id, window_id, asn) VALUES ('as_1', 'win_1', 64500)`);

    await db.execute(sql`DELETE FROM flow_windows WHERE window_id = 'win_1'`);

    expect(await countOf('host_stats')).toBe(0);
    expect(await countOf('asn_stats')).toBe(0);
  });

  it('rechaza un host_stat con una ventana inexistente', async () => {
    await expect(
      db.execute(sql`INSERT INTO host_stats (id, window_id, host_key) VALUES ('hs_x', 'win_missing', 'hk_x')`)
    ).rejects.toThrow();
  });

  it('rechaza un asn_stat con una ventana inexistente', async () => {
    await expect(
      db.execute(sql`INSERT INTO asn_stats (id, window_id, asn) VALUES ('as_x', 'win_missing', 64500)`)
    ).rejects.toThrow();
  });

  it('window_id es único en toda la tabla (la FK necesita esa unicidad)', async () => {
    await insertDevice('dev_2');

    await expect(insertWindow('dev_2', 'win_1')).rejects.toThrow();
  });
});
