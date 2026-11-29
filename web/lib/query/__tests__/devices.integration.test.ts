// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Prueba real contra PostgreSQL (PGlite, WASM) de la baja de un device que ya
// tiene filas en `ot_assets`: la FK de 0017 no tiene `ON DELETE CASCADE`
// (ADR-0021 §5), así que el borrado de los hijos es responsabilidad del CTE de
// `deleteDevice`. No abre red ni toca Neon.

import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { PGlite } from '@electric-sql/pglite';
import { drizzle, type PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { deleteDevice } from '../devices';
import { queryRows, type QueryDb } from '../db-rows';

const migrationsFolder = fileURLToPath(new URL('../../db/migrations', import.meta.url));

const DEVICE_ID = 'dev_1';
const HOST_KEY = 'a'.repeat(32);

let client: PGlite | undefined;
let db: PgliteDatabase;
let queryDb: QueryDb;

async function seedDevice() {
  await db.execute(sql`INSERT INTO devices (id, token_hash) VALUES (${DEVICE_ID}, 'hash_1')`);
  await db.execute(sql`
    INSERT INTO ot_assets (id, device_id, host_key, first_seen, last_seen, role, protocols)
    VALUES (
      'ota_1', ${DEVICE_ID}, ${HOST_KEY},
      '2026-11-20T10:00:00Z', '2026-11-20T10:00:00Z',
      'server', '["modbus"]'::jsonb
    )
  `);
}

async function countRows(table: 'devices' | 'ot_assets'): Promise<number> {
  const rows = await queryRows<{ total: number | string }>(
    queryDb,
    // El nombre de tabla es de una unión cerrada, nunca entrada del usuario.
    sql.raw(`SELECT COUNT(*)::int AS total FROM ${table}`)
  );
  return Number(rows[0]?.total ?? 0);
}

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client);
  queryDb = db as unknown as QueryDb;

  await migrate(db, { migrationsFolder });
}, 30_000);

beforeEach(async () => {
  await db.execute(sql`TRUNCATE TABLE ot_assets, devices CASCADE`);
  await seedDevice();
});

afterAll(async () => {
  await client?.close();
});

describe('deleteDevice · device con activos OT', () => {
  it('borra el device y sus filas de ot_assets en el mismo statement', async () => {
    await expect(countRows('ot_assets')).resolves.toBe(1);

    await expect(deleteDevice(DEVICE_ID, queryDb)).resolves.toBe(true);

    await expect(countRows('devices')).resolves.toBe(0);
    await expect(countRows('ot_assets')).resolves.toBe(0);
  });

  it('no deja activos huérfanos de otros devices', async () => {
    await db.execute(sql`INSERT INTO devices (id, token_hash) VALUES ('dev_2', 'hash_2')`);
    await db.execute(sql`
      INSERT INTO ot_assets (id, device_id, host_key, first_seen, last_seen, role, protocols)
      VALUES (
        'ota_2', 'dev_2', ${'b'.repeat(32)},
        '2026-11-20T10:00:00Z', '2026-11-20T10:00:00Z',
        'client', '["s7comm"]'::jsonb
      )
    `);

    await expect(deleteDevice(DEVICE_ID, queryDb)).resolves.toBe(true);

    await expect(countRows('devices')).resolves.toBe(1);
    await expect(countRows('ot_assets')).resolves.toBe(1);
  });
});
