// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Rollup diario de tendencias (Fase 4, ADR-0032).
// Recalcula los días UTC recientes de flow_windows y alerts en daily_trends.
// Es idempotente: el upsert pisa las columnas de tráfico y de alertas por
// separado, así un día con alertas sin ventanas conserva lo que corresponde.
// Nota: el driver neon-http no soporta transacción interactiva; las dos
// sentencias son idempotentes y el reintento completo es seguro (igual que
// runRetentionCleanup).

import { sql } from 'drizzle-orm';
import { isFeatureEnabled } from '@/lib/config/flags';
import { defaultQueryDb, queryRows, type QueryDb } from '@/lib/query/db-rows';

export const ROLLUP_WINDOW_DAYS = 7;

export interface RollupReport {
  ok: true;
  skipped: boolean;
  rowsUpserted: number;
  alertsRowsUpserted: number;
}

export async function rollupDailyTrends(
  now: Date = new Date(),
  database: QueryDb = defaultQueryDb
): Promise<RollupReport> {
  if (!isFeatureEnabled('FEATURE_TRENDS')) {
    return { ok: true, skipped: true, rowsUpserted: 0, alertsRowsUpserted: 0 };
  }

  const nowIso = now.toISOString();
  const windowStart = sql`((date_trunc('day', ${nowIso}::timestamptz AT TIME ZONE 'UTC') - interval '7 days') AT TIME ZONE 'UTC')`;

  const trafficRows = await queryRows<{ device_id: string }>(
    database,
    sql`
      INSERT INTO daily_trends (
        device_id, day, bytes_in, bytes_out, packets,
        hosts_observed, windows_count, totals_complete, updated_at
      )
      SELECT device_id,
             (start_at AT TIME ZONE 'UTC')::date,
             COALESCE(sum((snapshot_json->'totals'->>'bytes_in')::bigint), 0),
             COALESCE(sum((snapshot_json->'totals'->>'bytes_out')::bigint), 0),
             COALESCE(sum((snapshot_json->'totals'->>'packets')::bigint), 0),
             COALESCE(sum(jsonb_array_length(COALESCE(snapshot_json->'top_hosts', '[]'::jsonb))), 0),
             count(*),
             bool_and(snapshot_json ? 'totals'),
             ${nowIso}::timestamptz
      FROM flow_windows
      WHERE start_at >= ${windowStart}
      GROUP BY 1, 2
      ON CONFLICT (device_id, day) DO UPDATE SET
        bytes_in = EXCLUDED.bytes_in,
        bytes_out = EXCLUDED.bytes_out,
        packets = EXCLUDED.packets,
        hosts_observed = EXCLUDED.hosts_observed,
        windows_count = EXCLUDED.windows_count,
        totals_complete = EXCLUDED.totals_complete,
        updated_at = EXCLUDED.updated_at
      RETURNING device_id
    `
  );

  const alertRows = await queryRows<{ device_id: string }>(
    database,
    sql`
      INSERT INTO daily_trends (
        device_id, day,
        alerts_critical, alerts_high, alerts_medium, alerts_low, updated_at
      )
      SELECT fw.device_id,
             (fw.start_at AT TIME ZONE 'UTC')::date,
             count(*) FILTER (WHERE a.severity = 'critical'),
             count(*) FILTER (WHERE a.severity = 'high'),
             count(*) FILTER (WHERE a.severity = 'medium'),
             count(*) FILTER (WHERE a.severity = 'low'),
             ${nowIso}::timestamptz
      FROM alerts a
      JOIN flow_windows fw ON fw.window_id = a.window_id
      WHERE fw.start_at >= ${windowStart}
      GROUP BY 1, 2
      ON CONFLICT (device_id, day) DO UPDATE SET
        alerts_critical = EXCLUDED.alerts_critical,
        alerts_high = EXCLUDED.alerts_high,
        alerts_medium = EXCLUDED.alerts_medium,
        alerts_low = EXCLUDED.alerts_low,
        updated_at = EXCLUDED.updated_at
      RETURNING device_id
    `
  );

  return {
    ok: true,
    skipped: false,
    rowsUpserted: trafficRows.length,
    alertsRowsUpserted: alertRows.length,
  };
}
