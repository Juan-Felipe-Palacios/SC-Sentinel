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
import { deviceIdFilter, normalizeDeviceIds } from './device';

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
    deviceIds: [],
    aggregate: false,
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
  deviceId: string | string[] | null | undefined,
  range: TrendsRange = '30d',
  database: QueryDb = defaultQueryDb,
  now: Date = new Date()
): Promise<TrendsResponse> {
  const deviceIds = normalizeDeviceIds(deviceId);
  if (deviceIds.length === 0) return emptyTrends(range);
  const singleDeviceId = deviceIds.length === 1 ? deviceIds[0] : null;

  const endDay = now.toISOString().slice(0, 10);
  const startDate = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) -
      (RANGE_DAYS[range] - 1) * 24 * 60 * 60 * 1000
  );
  const startDay = startDate.toISOString().slice(0, 10);
  const deviceFilter = deviceIdFilter(sql`device_id`, deviceIds);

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
        WHERE ${deviceFilter}
          AND day >= ${startDay}::date
          AND day <= ${endDay}::date
        ORDER BY day ASC`
  );

  // Varios devices pueden compartir el mismo día: se suma por día.
  const byDay = new Map<
    string,
    {
      bytes_in: number;
      bytes_out: number;
      packets: number;
      hosts_observed: number;
      critical: number;
      high: number;
      medium: number;
      low: number;
      totals_complete: boolean;
    }
  >();
  for (const row of rows) {
    const key = String(row.day).slice(0, 10);
    const current = byDay.get(key) ?? {
      bytes_in: 0,
      bytes_out: 0,
      packets: 0,
      hosts_observed: 0,
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      totals_complete: true,
    };
    current.bytes_in += bigintToNumber(row.bytes_in);
    current.bytes_out += bigintToNumber(row.bytes_out);
    current.packets += bigintToNumber(row.packets);
    current.hosts_observed += bigintToNumber(row.hosts_observed);
    current.critical += bigintToNumber(row.alerts_critical);
    current.high += bigintToNumber(row.alerts_high);
    current.medium += bigintToNumber(row.alerts_medium);
    current.low += bigintToNumber(row.alerts_low);
    current.totals_complete = current.totals_complete && Boolean(row.totals_complete);
    byDay.set(key, current);
  }

  const totals = {
    bytes_in: 0,
    bytes_out: 0,
    packets: 0,
    hosts_observed: 0,
    alerts: { critical: 0, high: 0, medium: 0, low: 0 },
  };

  const days = Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => {
      const base = {
        day: key,
        bytes_in: value.bytes_in,
        bytes_out: value.bytes_out,
        packets: value.packets,
        hosts_observed: value.hosts_observed,
        alerts: {
          critical: value.critical,
          high: value.high,
          medium: value.medium,
          low: value.low,
        },
        totals_complete: value.totals_complete,
      };
      const day = singleDeviceId ? { ...base, device_id: singleDeviceId } : base;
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
    deviceIds,
    aggregate: deviceIds.length > 1,
    metric_source: metricSource,
    totals_complete: allComplete,
    days,
    totals,
  };
}
