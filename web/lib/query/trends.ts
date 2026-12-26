// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Consulta de la serie diaria agregada (Fase 4, ADR-0032).

import { sql } from 'drizzle-orm';
import {
  bigintToNumber,
  defaultQueryDb,
  queryRows,
  type QueryDb,
} from './db-rows';
import type { TrendsRange, TrendsResponse } from '@/lib/schemas/trends';

const RANGE_DAYS: Record<TrendsRange, number> = { '30d': 30, '90d': 90 };

interface TrendRow {
  day: string;
  bytes_in: number | string | null;
  bytes_out: number | string | null;
  packets: number | string | null;
  hosts_observed: number | string | null;
  alerts_critical: number | string | null;
  alerts_high: number | string | null;
  alerts_medium: number | string | null;
  alerts_low: number | string | null;
  totals_complete: boolean | null;
}

function emptyTrends(range: TrendsRange): TrendsResponse {
  return {
    range,
    metric_source: 'hosts_observed',
    totals_complete: false,
    days: [],
    totals: {
      bytes_in: 0,
      bytes_out: 0,
      packets: 0,
      hosts_observed: 0,
      alerts: { critical: 0, high: 0, medium: 0, low: 0 },
    },
  };
}

/** `/api/trends`: existe el device (cualquier estado) en `devices`. */
export async function trendsDeviceExists(
  deviceId: string,
  database: QueryDb = defaultQueryDb
): Promise<boolean> {
  const rows = await queryRows<{ id: string }>(
    database,
    sql`SELECT id FROM devices WHERE id = ${deviceId} LIMIT 1`
  );
  return rows.length > 0;
}

export async function queryDailyTrends(
  deviceId: string | null | undefined,
  range: TrendsRange = '30d',
  database: QueryDb = defaultQueryDb,
  now: Date = new Date()
): Promise<TrendsResponse> {
  if (!deviceId) return emptyTrends(range);

  const endDay = now.toISOString().slice(0, 10);
  const startDate = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) -
      (RANGE_DAYS[range] - 1) * 24 * 60 * 60 * 1000
  );
  const startDay = startDate.toISOString().slice(0, 10);

  const rows = await queryRows<TrendRow>(
    database,
    sql`SELECT to_char(day, 'YYYY-MM-DD') AS day,
               bytes_in,
               bytes_out,
               packets,
               hosts_observed,
               alerts_critical,
               alerts_high,
               alerts_medium,
               alerts_low,
               totals_complete
        FROM daily_trends
        WHERE device_id = ${deviceId}
          AND day >= ${startDay}::date
          AND day <= ${endDay}::date
        ORDER BY day ASC`
  );

  const totals = {
    bytes_in: 0,
    bytes_out: 0,
    packets: 0,
    hosts_observed: 0,
    alerts: { critical: 0, high: 0, medium: 0, low: 0 },
  };

  const days = rows.map((row) => {
    const day = {
      day: String(row.day).slice(0, 10),
      device_id: deviceId,
      bytes_in: bigintToNumber(row.bytes_in),
      bytes_out: bigintToNumber(row.bytes_out),
      packets: bigintToNumber(row.packets),
      hosts_observed: bigintToNumber(row.hosts_observed),
      alerts: {
        critical: bigintToNumber(row.alerts_critical),
        high: bigintToNumber(row.alerts_high),
        medium: bigintToNumber(row.alerts_medium),
        low: bigintToNumber(row.alerts_low),
      },
      totals_complete: Boolean(row.totals_complete),
    };
    totals.bytes_in += day.bytes_in;
    totals.bytes_out += day.bytes_out;
    totals.packets += day.packets;
    totals.hosts_observed += day.hosts_observed;
    totals.alerts.critical += day.alerts.critical;
    totals.alerts.high += day.alerts.high;
    totals.alerts.medium += day.alerts.medium;
    totals.alerts.low += day.alerts.low;
    return day;
  });

  const anyComplete = days.some((day) => day.totals_complete);
  const allComplete = days.length > 0 && days.every((day) => day.totals_complete);
  const metricSource: TrendsResponse['metric_source'] = allComplete
    ? 'totals'
    : anyComplete
      ? 'mixed'
      : 'hosts_observed';

  return {
    range,
    metric_source: metricSource,
    totals_complete: allComplete,
    days,
    totals,
  };
}
