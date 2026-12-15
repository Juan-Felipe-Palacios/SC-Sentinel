// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Read model y escritura de `blacklist_managed_entries` (Fase 3 del plan
// blacklist-bitwire): la blacklist que el operador gestiona desde el dashboard
// y que el agente descarga en el sync. Solo entradas manuales (ADR-0027, A+B).

import { createHash, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { defaultQueryDb, isoOrNull, queryRows, type QueryDb } from './db-rows';

/** Tope duro por device; evita que un POST en bucle infle el plan gratuito. */
export const BLACKLIST_MANAGED_MAX_ENTRIES_PER_DEVICE = 10_000;
/** Tamaño de página del endpoint del agente (§8.6.3). */
export const BLACKLIST_MANAGED_PAGE_SIZE = 2_000;
export const BLACKLIST_MANAGED_SOURCE = 'manual';

export interface ManagedBlacklistEntry {
  id: string;
  device_id: string;
  ip_or_cidr: string;
  source: string;
  note: string | null;
  created_at: string;
  updated_at: string;
}

export interface ManagedBlacklistMeta {
  count: number;
  updated_at: string | null;
}

interface ManagedBlacklistRow {
  id: string;
  device_id: string;
  ip_or_cidr: string;
  source: string;
  note: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export type CreateManagedEntryOutcome =
  | { status: 'created'; entry: ManagedBlacklistEntry }
  | { status: 'duplicate' }
  | { status: 'limit' }
  | { status: 'device_not_found' };

function mapRow(row: ManagedBlacklistRow): ManagedBlacklistEntry {
  return {
    id: row.id,
    device_id: row.device_id,
    ip_or_cidr: row.ip_or_cidr,
    source: row.source,
    note: row.note ?? null,
    created_at: isoOrNull(row.created_at) ?? String(row.created_at),
    updated_at: isoOrNull(row.updated_at) ?? String(row.updated_at),
  };
}

/** Entradas gestionadas de un device, en orden estable por IP/CIDR. */
export async function listManagedEntries(
  deviceId: string,
  database: QueryDb = defaultQueryDb
): Promise<ManagedBlacklistEntry[]> {
  const rows = await queryRows<ManagedBlacklistRow>(
    database,
    sql`SELECT id, device_id, ip_or_cidr, source, note, created_at, updated_at
        FROM blacklist_managed_entries
        WHERE device_id = ${deviceId}
        ORDER BY ip_or_cidr ASC`
  );
  return rows.map(mapRow);
}

/**
 * Crea una entrada manual. El tope se aplica en la misma sentencia que el
 * INSERT: un COUNT previo en otra consulta es TOCTOU y `neon-http` no admite
 * transacción interactiva. `limit` solo se acorta en tests.
 */
export async function createManagedEntry(
  input: { deviceId: string; ipOrCidr: string; note?: string | null },
  database: QueryDb = defaultQueryDb,
  limit: number = BLACKLIST_MANAGED_MAX_ENTRIES_PER_DEVICE
): Promise<CreateManagedEntryOutcome> {
  const id = randomUUID();
  const note = input.note?.trim() ? input.note.trim().slice(0, 240) : null;

  const rows = await queryRows<ManagedBlacklistRow>(
    database,
    sql`INSERT INTO blacklist_managed_entries (id, device_id, ip_or_cidr, source, note)
        SELECT ${id}, ${input.deviceId}, ${input.ipOrCidr}, ${BLACKLIST_MANAGED_SOURCE}, ${note}
        WHERE EXISTS (SELECT 1 FROM devices WHERE id = ${input.deviceId})
          AND (SELECT count(*) FROM blacklist_managed_entries
               WHERE device_id = ${input.deviceId}) < ${limit}
        ON CONFLICT (device_id, ip_or_cidr) DO NOTHING
        RETURNING id, device_id, ip_or_cidr, source, note, created_at, updated_at`
  );

  if (rows[0]) return { status: 'created', entry: mapRow(rows[0]) };

  // Sin fila: hay que distinguir device inexistente, duplicado o tope.
  const state = await queryRows<{ device_exists: boolean; duplicate: boolean }>(
    database,
    sql`SELECT
          EXISTS (SELECT 1 FROM devices WHERE id = ${input.deviceId}) AS device_exists,
          EXISTS (SELECT 1 FROM blacklist_managed_entries
                  WHERE device_id = ${input.deviceId}
                    AND ip_or_cidr = ${input.ipOrCidr}) AS duplicate`
  );

  if (!state[0]?.device_exists) return { status: 'device_not_found' };
  if (state[0]?.duplicate) return { status: 'duplicate' };
  return { status: 'limit' };
}

/** Borra una entrada del dashboard, acotada al device. `false` si no existe. */
export async function deleteManagedEntry(
  id: string,
  deviceId: string,
  database: QueryDb = defaultQueryDb
): Promise<boolean> {
  const rows = await queryRows<{ id: string }>(
    database,
    sql`DELETE FROM blacklist_managed_entries
        WHERE id = ${id} AND device_id = ${deviceId}
        RETURNING id`
  );
  return rows.length > 0;
}

/**
 * Conteo y última modificación de las entradas del device. Es la firma que usa
 * el ETag del endpoint del agente: cualquier alta o baja la cambia.
 */
export async function managedEntriesMeta(
  deviceId: string,
  database: QueryDb = defaultQueryDb
): Promise<ManagedBlacklistMeta> {
  const rows = await queryRows<{ count: number | string; updated_at: Date | string | null }>(
    database,
    sql`SELECT count(*) AS count, max(updated_at) AS updated_at
        FROM blacklist_managed_entries
        WHERE device_id = ${deviceId}`
  );
  return {
    count: Number(rows[0]?.count ?? 0),
    updated_at: isoOrNull(rows[0]?.updated_at),
  };
}

/**
 * ETag global de la lista del device. Se calcula sobre conteo y última
 * modificación, no sobre el contenido: es igual en todas las páginas y se
 * invalida con cualquier alta o baja. Un ETag por página dejaría de ver un
 * cambio ocurrido en una página posterior.
 */
export function managedBlacklistEtag(meta: ManagedBlacklistMeta): string {
  const digest = createHash('sha256')
    .update(`${meta.count}\n${meta.updated_at ?? ''}`)
    .digest('hex');
  return `"sha256:${digest}"`;
}

/**
 * Página de entradas para el agente, en orden lexicográfico de `ip_or_cidr`.
 * Paginación por clave (`cursor` = última entrada devuelta), así una alta
 * entre dos páginas no duplica ni salta filas.
 */
export async function listManagedEntriesPage(
  deviceId: string,
  options: { cursor?: string | null; limit?: number } = {},
  database: QueryDb = defaultQueryDb
): Promise<{ entries: string[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(options.limit ?? BLACKLIST_MANAGED_PAGE_SIZE, 1), 5_000);
  const cursor = options.cursor?.trim() ?? '';

  const rows = await queryRows<{ ip_or_cidr: string }>(
    database,
    cursor
      ? sql`SELECT ip_or_cidr FROM blacklist_managed_entries
            WHERE device_id = ${deviceId} AND ip_or_cidr > ${cursor}
            ORDER BY ip_or_cidr ASC
            LIMIT ${limit + 1}`
      : sql`SELECT ip_or_cidr FROM blacklist_managed_entries
            WHERE device_id = ${deviceId}
            ORDER BY ip_or_cidr ASC
            LIMIT ${limit + 1}`
  );

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return {
    entries: page.map((row) => row.ip_or_cidr),
    nextCursor: hasMore ? page[page.length - 1].ip_or_cidr : null,
  };
}
