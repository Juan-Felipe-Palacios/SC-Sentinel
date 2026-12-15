// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Blacklist gestionada (Fase 3) sobre las migraciones reales en PGlite:
// tope por device, duplicado, paginación por cursor, ETag y cascada con el
// device. No abre red ni toca Neon.

import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { PGlite } from '@electric-sql/pglite';
import { drizzle, type PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { RETENTION_DAYS } from '../../cleanup/retention';
import {
  BLACKLIST_MANAGED_MAX_ENTRIES_PER_DEVICE,
  createManagedEntry,
  deleteManagedEntry,
  listManagedEntries,
  listManagedEntriesPage,
  managedBlacklistEtag,
  managedEntriesMeta,
} from '../blacklist-managed';
import type { QueryDb } from '../db-rows';

const migrationsFolder = fileURLToPath(new URL('../../db/migrations', import.meta.url));

let client: PGlite | undefined;
let db: PgliteDatabase;
let queryDb: QueryDb;

const DEVICE_ID = 'dev_bl';

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client);
  queryDb = db as unknown as QueryDb;
  await migrate(db, { migrationsFolder });
}, 30_000);

beforeEach(async () => {
  await db.execute(sql`TRUNCATE TABLE blacklist_managed_entries, devices CASCADE`);
  await db.execute(sql`INSERT INTO devices (id, token_hash) VALUES (${DEVICE_ID}, 'hash_bl')`);
});

afterAll(async () => {
  await client?.close();
});

describe('blacklist_managed_entries · CRUD', () => {
  it('crea una entrada manual y la lista', async () => {
    const outcome = await createManagedEntry(
      { deviceId: DEVICE_ID, ipOrCidr: '203.0.113.7', note: '  bloqueada  ' },
      queryDb
    );

    expect(outcome.status).toBe('created');
    if (outcome.status !== 'created') return;
    expect(outcome.entry.ip_or_cidr).toBe('203.0.113.7');
    expect(outcome.entry.note).toBe('bloqueada');
    expect(outcome.entry.source).toBe('manual');

    const entries = await listManagedEntries(DEVICE_ID, queryDb);
    expect(entries).toHaveLength(1);
  });

  it('un duplicado no es un error y no crea otra fila', async () => {
    await createManagedEntry({ deviceId: DEVICE_ID, ipOrCidr: '198.51.100.0/24' }, queryDb);
    const second = await createManagedEntry(
      { deviceId: DEVICE_ID, ipOrCidr: '198.51.100.0/24' },
      queryDb
    );

    expect(second.status).toBe('duplicate');
    expect(await listManagedEntries(DEVICE_ID, queryDb)).toHaveLength(1);
  });

  it('un device inexistente devuelve device_not_found', async () => {
    const outcome = await createManagedEntry(
      { deviceId: 'dev_missing', ipOrCidr: '203.0.113.7' },
      queryDb
    );
    expect(outcome.status).toBe('device_not_found');
  });

  it('aplica el tope duro por device', async () => {
    expect(BLACKLIST_MANAGED_MAX_ENTRIES_PER_DEVICE).toBe(10_000);
    await createManagedEntry({ deviceId: DEVICE_ID, ipOrCidr: '203.0.113.1' }, queryDb, 2);
    await createManagedEntry({ deviceId: DEVICE_ID, ipOrCidr: '203.0.113.2' }, queryDb, 2);
    const third = await createManagedEntry(
      { deviceId: DEVICE_ID, ipOrCidr: '203.0.113.3' },
      queryDb,
      2
    );

    expect(third.status).toBe('limit');
  });

  it('borra por id y devuelve false si no existe', async () => {
    const outcome = await createManagedEntry(
      { deviceId: DEVICE_ID, ipOrCidr: '203.0.113.9' },
      queryDb
    );
    if (outcome.status !== 'created') throw new Error('no se creó la entrada');

    expect(await deleteManagedEntry(outcome.entry.id, DEVICE_ID, queryDb)).toBe(true);
    expect(await deleteManagedEntry(outcome.entry.id, DEVICE_ID, queryDb)).toBe(false);
    expect(await listManagedEntries(DEVICE_ID, queryDb)).toHaveLength(0);
  });

  it('rechaza una fuente distinta de manual (CHECK de la tabla)', async () => {
    await expect(
      db.execute(sql`INSERT INTO blacklist_managed_entries (id, device_id, ip_or_cidr, source)
                     VALUES ('bad', ${DEVICE_ID}, '203.0.113.7', 'upstream')`)
    ).rejects.toThrow();
  });
});

describe('blacklist_managed_entries · endpoint del agente', () => {
  it('pagina por cursor sin duplicar ni saltar', async () => {
    for (const entry of ['10.0.0.1', '10.0.0.2', '10.0.0.3']) {
      await createManagedEntry({ deviceId: DEVICE_ID, ipOrCidr: entry }, queryDb);
    }

    const first = await listManagedEntriesPage(DEVICE_ID, { limit: 2 }, queryDb);
    expect(first.entries).toEqual(['10.0.0.1', '10.0.0.2']);
    expect(first.nextCursor).toBe('10.0.0.2');

    const second = await listManagedEntriesPage(
      DEVICE_ID,
      { limit: 2, cursor: first.nextCursor },
      queryDb
    );
    expect(second.entries).toEqual(['10.0.0.3']);
    expect(second.nextCursor).toBeNull();
  });

  it('el ETag cambia con un alta y con una baja, y no con una consulta', async () => {
    const empty = managedBlacklistEtag(await managedEntriesMeta(DEVICE_ID, queryDb));

    const outcome = await createManagedEntry(
      { deviceId: DEVICE_ID, ipOrCidr: '203.0.113.7' },
      queryDb
    );
    if (outcome.status !== 'created') throw new Error('no se creó la entrada');

    const withEntry = managedBlacklistEtag(await managedEntriesMeta(DEVICE_ID, queryDb));
    expect(withEntry).not.toBe(empty);
    expect(withEntry.startsWith('"sha256:')).toBe(true);

    const same = managedBlacklistEtag(await managedEntriesMeta(DEVICE_ID, queryDb));
    expect(same).toBe(withEntry);

    await deleteManagedEntry(outcome.entry.id, DEVICE_ID, queryDb);
    const afterDelete = managedBlacklistEtag(await managedEntriesMeta(DEVICE_ID, queryDb));
    expect(afterDelete).not.toBe(withEntry);
  });

  it('las entradas de un device no se mezclan con las de otro', async () => {
    await db.execute(sql`INSERT INTO devices (id, token_hash) VALUES ('dev_other', 'hash_other')`);
    await createManagedEntry({ deviceId: DEVICE_ID, ipOrCidr: '203.0.113.7' }, queryDb);
    await createManagedEntry({ deviceId: 'dev_other', ipOrCidr: '198.51.100.7' }, queryDb);

    const page = await listManagedEntriesPage(DEVICE_ID, {}, queryDb);
    expect(page.entries).toEqual(['203.0.113.7']);
  });
});

describe('blacklist_managed_entries · retención y baja', () => {
  it('está en RETENTION_DAYS con 90 días por created_at (decisión 2026-12-11)', () => {
    expect(Object.keys(RETENTION_DAYS)).toContain('blacklistManaged');
    expect(RETENTION_DAYS.blacklistManaged).toBe(90);
  });

  it('se borra con el device (ON DELETE CASCADE)', async () => {
    await createManagedEntry({ deviceId: DEVICE_ID, ipOrCidr: '203.0.113.7' }, queryDb);
    await db.execute(sql`DELETE FROM devices WHERE id = ${DEVICE_ID}`);

    const rows = await db.execute<{ n: number | string }>(
      sql`SELECT count(*) AS n FROM blacklist_managed_entries`
    );
    expect(Number(rows.rows[0]?.n ?? 0)).toBe(0);
  });
});
