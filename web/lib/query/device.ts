// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { sql, type SQL } from 'drizzle-orm';
import { queryRows, defaultQueryDb, type QueryDb } from './db-rows';
import type { SessionPrincipal } from '@/lib/auth/session';

/** Error lanzado cuando hay más de 20 devices activos sin selección explícita. */
export class DeviceScopeLimitError extends Error {
  readonly status = 400;
  constructor() {
    super('device_scope_limit');
    this.name = 'DeviceScopeLimitError';
  }
}

/** Error lanzado cuando el device solicitado no existe o está revocado. */
export class DeviceNotFoundError extends Error {
  readonly status = 404;
  constructor(deviceId?: string) {
    super(deviceId ? `device_not_found:${deviceId}` : 'device_not_found');
    this.name = 'DeviceNotFoundError';
  }
}

export interface DeviceScope {
  deviceIds: string[];
  aggregate: boolean;
}

/** Normaliza `deviceId` single o lista para las consultas agregadas. */
export function normalizeDeviceIds(
  deviceId: string | string[] | null | undefined
): string[] {
  const raw = Array.isArray(deviceId) ? deviceId : deviceId ? [deviceId] : [];
  return Array.from(new Set(raw.filter((id): id is string => typeof id === 'string' && id.length > 0)));
}

/** Filtro SQL parametrizado sobre una columna `device_id` (alias o sin alias). */
export function deviceIdFilter(column: SQL, deviceIds: string[]): SQL {
  if (deviceIds.length === 1) return sql`${column} = ${deviceIds[0]}`;
  return sql`${column} IN (${sql.join(deviceIds.map((id) => sql`${id}`), sql`, `)})`;
}

/**
 * Resolución multi-device (Fase 5).
 *
 * Admin/operator:
 * - si `requestedDeviceId` existe y está activo → `[id]`, aggregate=false.
 * - si no se pasa `requestedDeviceId` y hay ≤20 activos → todos, aggregate=true.
 * - si no se pasa y hay >20 activos → DeviceScopeLimitError (400), sin parciales.
 * - si `requestedDeviceId` no existe o está revocado → DeviceNotFoundError (404).
 *
 * Guest no usa esta función: sigue con `resolveDeviceId` y su device demo.
 */
export async function resolveDeviceScope(
  principal: SessionPrincipal,
  requestedDeviceId?: string | null,
  database: QueryDb = defaultQueryDb
): Promise<DeviceScope> {
  const activeDevicesRaw = await queryRows<{ id: string; name: string | null }>(
    database,
    sql`SELECT id, name FROM devices WHERE status <> 'revoked'`
  );
  const activeDevices = [...activeDevicesRaw].sort((a, b) => {
    const an = a.name ?? '';
    const bn = b.name ?? '';
    if (an !== bn) return an.localeCompare(bn);
    return a.id.localeCompare(b.id);
  });

  if (requestedDeviceId) {
    const found = activeDevices.find((d) => d.id === requestedDeviceId);
    if (!found) throw new DeviceNotFoundError(requestedDeviceId);
    return { deviceIds: [requestedDeviceId], aggregate: false };
  }

  if (activeDevices.length > 20) throw new DeviceScopeLimitError();
  return { deviceIds: activeDevices.map((d) => d.id), aggregate: true };
}

/**
 * Resolución single-device v1:
 * 1. device_id explícito (query param), 2. DEFAULT_DEVICE_ID,
 * 3. device con la ventana más reciente, 4. device activo más nuevo, 5. null.
 *
 * El orden anterior (`enrolled_at ASC`) elegía el device demo viejo en
 * producción y dejaba el panel/cron mirando datos históricos sin tráfico.
 */
export async function resolveDeviceId(
  requestedDeviceId?: string | null,
  database: QueryDb = defaultQueryDb
): Promise<string | null> {
  if (requestedDeviceId) return requestedDeviceId;
  if (process.env.DEFAULT_DEVICE_ID) return process.env.DEFAULT_DEVICE_ID;

  const rows = await queryRows<{ id: string }>(
    database,
    sql`SELECT d.id
        FROM devices d
        LEFT JOIN LATERAL (
          SELECT MAX(fw.start_at) AS last_window
          FROM flow_windows fw
          WHERE fw.device_id = d.id
        ) recent ON true
        WHERE d.status <> 'revoked'
        ORDER BY recent.last_window DESC NULLS LAST, d.enrolled_at DESC
        LIMIT 1`
  );

  return rows[0]?.id ?? null;
}
