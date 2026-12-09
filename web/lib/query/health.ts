// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { sql } from 'drizzle-orm';
import { medianCadenceMs } from '@/lib/health/ingest-freshness';
import { bigintToNumber, defaultQueryDb, isoOrNull, queryRows, type QueryDb } from './db-rows';
import { sanitizeClassCValue } from '@/lib/schemas/ingest';

/**
 * Filas que se leen para la mediana de la cadencia: 100 huecos. Con el sync por
 * defecto (15 min) cubre las últimas ~25 h, así un cambio de intervalo se
 * refleja el mismo día y una caída vieja no queda dentro de la muestra.
 */
const CADENCE_SAMPLE_LIMIT = 101;

export interface HealthMetric {
  device_id: string | null;
  capture_status: string | null;
  packets_seen: number;
  packets_dropped: number;
  parse_errors: number;
  queue_depth: number | null;
  spool_bytes: number | null;
  collector_packets_received: number | null;
  collector_packets_dropped: number | null;
  collector_parse_errors: number | null;
  collector_templates_cached: number | null;
  collector_flows_normalized: number | null;
  /** Señales OT del bloque `ot` de la última ventana (null si no hay bloque). */
  ot_assets_count: number | null;
  ot_protocols: string[] | null;
  ot_events_count: number | null;
  blacklist_entries: number | null;
  last_error: string | null;
  recorded_at: string | null;
  /** Último ingest aceptado (`devices.last_seen_at`); sobrevive a la retención. */
  last_seen_at: string | null;
  /** Alta del device: ancla cuando todavía no hay ningún reporte. */
  enrolled_at: string | null;
  /** F1.5: ventanas de los últimos 7 días (retención de agent_health) con bloque `ot` descartado. */
  ot_discarded_windows_7d: number;
  ot_discarded_bytes_7d: number;
  ot_last_discard_at: string | null;
  /** Mediana observada de los huecos entre reportes (ms); null sin serie. */
  ingest_cadence_ms: number | null;
}

interface HealthRow {
  device_id: string;
  capture_status: string;
  packets_seen: number | string | null;
  packets_dropped: number | string | null;
  parse_errors: number | string | null;
  queue_depth: number | string | null;
  spool_bytes: number | string | null;
  collector_packets_received: number | string | null;
  collector_packets_dropped: number | string | null;
  collector_parse_errors: number | string | null;
  collector_templates_cached: number | string | null;
  collector_flows_normalized: number | string | null;
  ot_assets_count: number | string | null;
  ot_protocols: unknown;
  ot_events_count: number | string | null;
  blacklist_entries: number | string | null;
  last_error: string | null;
  recorded_at: Date | string | null;
}

interface DeviceAnchors {
  last_seen_at: string | null;
  enrolled_at: string | null;
}

const NO_ANCHORS: DeviceAnchors = { last_seen_at: null, enrolled_at: null };

/**
 * Anclas que no viven en `agent_health`: el último ingest aceptado y el alta.
 * Son la referencia del atraso cuando no queda ninguna fila de salud (device
 * que nunca reportó, o cuya serie la retención ya borró).
 */
async function queryDeviceAnchors(deviceId: string, database: QueryDb): Promise<DeviceAnchors> {
  const rows = await queryRows<{
    enrolled_at: Date | string | null;
    last_seen_at: Date | string | null;
  }>(
    database,
    sql`SELECT enrolled_at, last_seen_at FROM devices WHERE id = ${deviceId} LIMIT 1`
  );
  const row = rows[0];
  return {
    last_seen_at: isoOrNull(row?.last_seen_at),
    enrolled_at: isoOrNull(row?.enrolled_at),
  };
}

function emptyHealth(deviceId: string | null, anchors: DeviceAnchors = NO_ANCHORS): HealthMetric {
  return {
    device_id: deviceId,
    capture_status: null,
    packets_seen: 0,
    packets_dropped: 0,
    parse_errors: 0,
    queue_depth: null,
    spool_bytes: null,
    collector_packets_received: null,
    collector_packets_dropped: null,
    collector_parse_errors: null,
    collector_templates_cached: null,
    collector_flows_normalized: null,
    ot_assets_count: null,
    ot_protocols: null,
    ot_events_count: null,
    blacklist_entries: null,
    last_error: null,
    recorded_at: null,
    ...anchors,
    ot_discarded_windows_7d: 0,
    ot_discarded_bytes_7d: 0,
    ot_last_discard_at: null,
    ingest_cadence_ms: null,
  };
}

interface OtDiscardRow {
  windows: number | string | null;
  bytes: number | string | null;
  last_at: Date | string | null;
}

function bigintOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function queryHealth(
  deviceId?: string | null,
  database: QueryDb = defaultQueryDb
): Promise<HealthMetric> {
  if (!deviceId) return emptyHealth(null);

  const rows = await queryRows<HealthRow>(
    database,
    sql`SELECT device_id,
               capture_status,
               packets_seen,
               packets_dropped,
               parse_errors,
               queue_depth,
               spool_bytes,
               collector_packets_received,
               collector_packets_dropped,
               collector_parse_errors,
               collector_templates_cached,
               collector_flows_normalized,
               ot_assets_count,
               ot_protocols,
               ot_events_count,
               blacklist_entries,
               last_error,
               recorded_at
        FROM agent_health
        WHERE device_id = ${deviceId}
        ORDER BY recorded_at DESC
        LIMIT 1`
  );
  const anchors = await queryDeviceAnchors(deviceId, database);

  const row = rows[0];
  if (!row) return emptyHealth(deviceId, anchors);

  // F1.5: la card muestra el último reporte, pero la pérdida de bloques `ot` se
  // agrega sobre la retención de la tabla (7 días). Índice (device_id, recorded_at).
  const discardRows = await queryRows<OtDiscardRow>(
    database,
    sql`SELECT COUNT(*) FILTER (WHERE ot_block_discarded) AS windows,
               COALESCE(SUM(ot_block_bytes) FILTER (WHERE ot_block_discarded), 0) AS bytes,
               MAX(recorded_at) FILTER (WHERE ot_block_discarded) AS last_at
        FROM agent_health
        WHERE device_id = ${deviceId}
          AND recorded_at > now() - interval '7 days'`
  );
  const discards = discardRows[0];

  // Frescura del ingest: la cadencia real sale de la serie de reportes, no de una
  // constante del panel. Índice (device_id, recorded_at) y retención de 7 días.
  const cadenceRows = await queryRows<{ recorded_at: Date | string | null }>(
    database,
    sql`SELECT recorded_at
        FROM agent_health
        WHERE device_id = ${deviceId}
          AND recorded_at > now() - interval '7 days'
        ORDER BY recorded_at DESC
        LIMIT ${CADENCE_SAMPLE_LIMIT}`
  );

  return {
    device_id: row.device_id,
    capture_status: row.capture_status,
    packets_seen: bigintToNumber(row.packets_seen),
    packets_dropped: bigintToNumber(row.packets_dropped),
    parse_errors: bigintToNumber(row.parse_errors),
    queue_depth: bigintOrNull(row.queue_depth),
    spool_bytes: bigintOrNull(row.spool_bytes),
    collector_packets_received: bigintOrNull(row.collector_packets_received),
    collector_packets_dropped: bigintOrNull(row.collector_packets_dropped),
    collector_parse_errors: bigintOrNull(row.collector_parse_errors),
    collector_templates_cached: bigintOrNull(row.collector_templates_cached),
    collector_flows_normalized: bigintOrNull(row.collector_flows_normalized),
    ot_assets_count: bigintOrNull(row.ot_assets_count),
    ot_protocols: Array.isArray(row.ot_protocols)
      ? (row.ot_protocols as unknown[]).map((value) =>
          typeof value === 'string' ? sanitizeClassCValue(value) : sanitizeClassCValue(String(value ?? ''))
        )
      : null,
    ot_events_count: bigintOrNull(row.ot_events_count),
    blacklist_entries: bigintOrNull(row.blacklist_entries),
    last_error: row.last_error,
    recorded_at: isoOrNull(row.recorded_at),
    ...anchors,
    ot_discarded_windows_7d: bigintToNumber(discards?.windows ?? 0),
    ot_discarded_bytes_7d: bigintToNumber(discards?.bytes ?? 0),
    ot_last_discard_at: isoOrNull(discards?.last_at ?? null),
    ingest_cadence_ms: medianCadenceMs(cadenceRows.map((sample) => sample.recorded_at)),
  };
}
