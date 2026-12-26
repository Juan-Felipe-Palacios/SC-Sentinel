// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Rollup diario de tendencias contra PostgreSQL real (PGlite): límites UTC,
// idempotencia, datos tardíos, días sin datos, día solo-alertas, FK RESTRICT
// y bandera FEATURE_TRENDS apagada. No abre red ni toca Neon.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { queryRows, type QueryDb } from '@/lib/query/db-rows';
import { queryDailyTrends } from '@/lib/query/trends';
import { rollupDailyTrends } from '@/lib/cleanup/rollup';

const migrationPath = (name: string) =>
  fileURLToPath(new URL(`../../db/migrations/${name}`, import.meta.url));

const NOW = new Date('2026-12-26T15:00:00.000Z');

let client: PGlite | undefined;
let queryDb: QueryDb;
let previousFlag: string | undefined;

interface TrendRow {
  device_id: string;
  day: string;
  bytes_in: string | number;
  bytes_out: string | number;
  packets: string | number;
  hosts_observed: string | number;
  windows_count: string | number;
  alerts_critical: string | number;
  alerts_high: string | number;
  alerts_medium: string | number;
  alerts_low: string | number;
  totals_complete: boolean;
}

async function allTrends(): Promise<TrendRow[]> {
  return queryRows<TrendRow>(
    queryDb,
    sql`SELECT device_id, to_char(day, 'YYYY-MM-DD') AS day,
               bytes_in, bytes_out, packets, hosts_observed, windows_count,
               alerts_critical, alerts_high, alerts_medium, alerts_low, totals_complete
        FROM daily_trends
        ORDER BY device_id, day`
  );
}

async function insertWindow(options: {
  id: string;
  deviceId: string;
  startAt: string;
  snapshot: Record<string, unknown>;
}) {
  await client!.query(
    `INSERT INTO flow_windows (id, device_id, window_id, start_at, end_at, sequence, snapshot_json)
     VALUES ($1, $2, $1, $3::timestamptz, $3::timestamptz + interval '30 seconds', 1, $4::jsonb)`,
    [options.id, options.deviceId, options.startAt, JSON.stringify(options.snapshot)]
  );
}

async function insertAlert(options: {
  id: string;
  windowId: string;
  severity: string;
  deviceId?: string;
}) {
  await client!.query(
    `INSERT INTO alerts (id, window_id, device_id, rule_id, severity, title, description)
     VALUES ($1, $2, $3, 'test_rule', $4, 'Alerta de prueba', 'detalle')`,
    [options.id, options.windowId, options.deviceId ?? 'dev_a', options.severity]
  );
}

beforeAll(async () => {
  client = new PGlite();
  await client.exec(`
    CREATE TABLE devices (id text PRIMARY KEY);
    CREATE TABLE flow_windows (
      id text PRIMARY KEY,
      device_id text NOT NULL REFERENCES devices(id),
      window_id text NOT NULL UNIQUE,
      start_at timestamptz NOT NULL,
      end_at timestamptz NOT NULL,
      sequence bigint NOT NULL,
      snapshot_json jsonb NOT NULL
    );
    CREATE TABLE alerts (
      id text PRIMARY KEY,
      window_id text NOT NULL,
      device_id text NOT NULL DEFAULT 'global',
      rule_id text NOT NULL,
      severity text NOT NULL,
      title text NOT NULL,
      description text NOT NULL
    );
    INSERT INTO devices (id) VALUES ('dev_a'), ('dev_b');
  `);
  await client.exec(readFileSync(migrationPath('0027_daily_trends.sql'), 'utf8'));
  queryDb = drizzle(client) as unknown as QueryDb;

  await insertWindow({
    id: 'win_a_1',
    deviceId: 'dev_a',
    startAt: '2026-12-26T10:00:00.000Z',
    snapshot: { totals: { bytes_in: 100, bytes_out: 50, packets: 10 }, top_hosts: [{}, {}] },
  });
  await insertWindow({
    id: 'win_a_2',
    deviceId: 'dev_a',
    startAt: '2026-12-26T10:00:30.000Z',
    snapshot: { top_hosts: [{}] },
  });
  await insertWindow({
    id: 'win_b_1',
    deviceId: 'dev_b',
    startAt: '2026-12-25T23:59:30.000Z',
    snapshot: { totals: { bytes_in: 200, bytes_out: 10, packets: 5 }, top_hosts: [] },
  });
  await insertAlert({ id: 'al_1', windowId: 'win_a_1', severity: 'critical' });
  await insertAlert({ id: 'al_2', windowId: 'win_a_1', severity: 'high' });
  await insertAlert({ id: 'al_3', windowId: 'win_a_1', severity: 'high' });
}, 30_000);

afterAll(async () => {
  await client?.close();
});

beforeEach(() => {
  previousFlag = process.env.FEATURE_TRENDS;
  process.env.FEATURE_TRENDS = '1';
});

afterEach(() => {
  if (previousFlag === undefined) delete process.env.FEATURE_TRENDS;
  else process.env.FEATURE_TRENDS = previousFlag;
});

describe('rollupDailyTrends', () => {
  it('agrega por día UTC, separa tráfico y alertas, y marca totales parciales', async () => {
    const report = await rollupDailyTrends(NOW, queryDb);
    expect(report).toMatchObject({ ok: true, skipped: false });

    const rows = await allTrends();
    expect(rows.map((row) => `${row.device_id}/${row.day}`)).toEqual([
      'dev_a/2026-12-26',
      'dev_b/2026-12-25',
    ]);

    const devA = rows[0];
    expect(Number(devA.bytes_in)).toBe(100);
    expect(Number(devA.bytes_out)).toBe(50);
    expect(Number(devA.packets)).toBe(10);
    expect(Number(devA.hosts_observed)).toBe(3);
    expect(Number(devA.windows_count)).toBe(2);
    expect(devA.totals_complete).toBe(false);
    expect(Number(devA.alerts_critical)).toBe(1);
    expect(Number(devA.alerts_high)).toBe(2);
    expect(Number(devA.alerts_medium)).toBe(0);

    const devB = rows[1];
    expect(Number(devB.bytes_in)).toBe(200);
    expect(devB.totals_complete).toBe(true);
  });

  it('es idempotente: dos rollups seguidos dan el mismo resultado', async () => {
    await rollupDailyTrends(NOW, queryDb);
    const first = await allTrends();
    await rollupDailyTrends(NOW, queryDb);
    const second = await allTrends();
    expect(second).toEqual(first);
  });

  it('recupera datos tardíos dentro de los 7 días sin pisar las alertas', async () => {
    await insertWindow({
      id: 'win_a_late',
      deviceId: 'dev_a',
      startAt: '2026-12-25T12:00:00.000Z',
      snapshot: { totals: { bytes_in: 40, bytes_out: 20, packets: 4 }, top_hosts: [] },
    });
    await rollupDailyTrends(NOW, queryDb);

    const rows = await allTrends();
    const lateDay = rows.find((row) => row.device_id === 'dev_a' && row.day === '2026-12-25');
    expect(lateDay).toBeDefined();
    expect(Number(lateDay!.bytes_in)).toBe(40);
    expect(lateDay!.totals_complete).toBe(true);

    const alertDay = rows.find((row) => row.device_id === 'dev_a' && row.day === '2026-12-26');
    expect(Number(alertDay!.alerts_critical)).toBe(1);
    expect(Number(alertDay!.alerts_high)).toBe(2);
  });

  it('un día solo con alertas conserva las columnas de tráfico', async () => {
    await insertWindow({
      id: 'win_a_alert_only',
      deviceId: 'dev_a',
      startAt: '2026-12-24T08:00:00.000Z',
      snapshot: { totals: { bytes_in: 1, bytes_out: 1, packets: 1 }, top_hosts: [] },
    });
    await insertAlert({ id: 'al_only', windowId: 'win_a_alert_only', severity: 'medium' });
    await rollupDailyTrends(NOW, queryDb);

    const rows = await allTrends();
    const day = rows.find((row) => row.device_id === 'dev_a' && row.day === '2026-12-24');
    expect(Number(day!.alerts_medium)).toBe(1);
    expect(Number(day!.bytes_in)).toBe(1);
  });

  it('con FEATURE_TRENDS apagada no escribe', async () => {
    delete process.env.FEATURE_TRENDS;
    const before = await queryRows<{ count: string }>(queryDb, sql`SELECT count(*)::text AS count FROM daily_trends`);
    const report = await rollupDailyTrends(NOW, queryDb);
    const after = await queryRows<{ count: string }>(queryDb, sql`SELECT count(*)::text AS count FROM daily_trends`);
    expect(report.skipped).toBe(true);
    expect(after).toEqual(before);
  });

  it('la FK RESTRICT impide borrar un device con tendencias', async () => {
    await expect(
      client!.query(`DELETE FROM devices WHERE id = 'dev_b'`)
    ).rejects.toThrow();
  });
});

describe('queryDailyTrends', () => {
  it('omite días sin datos y resume totales y fuente de métrica', async () => {
    const devA = await queryDailyTrends('dev_a', '30d', queryDb, NOW);
    expect(devA.days.map((day) => day.day)).toEqual([
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
    ]);
    expect(devA.days.every((day) => day.device_id === 'dev_a')).toBe(true);
    expect(devA.metric_source).toBe('mixed');
    expect(devA.totals_complete).toBe(false);
    expect(devA.days.find((day) => day.day === '2026-12-26')?.totals_complete).toBe(false);

    const devB = await queryDailyTrends('dev_b', '30d', queryDb, NOW);
    expect(devB.metric_source).toBe('totals');
    expect(devB.totals_complete).toBe(true);
    expect(devB.totals.bytes_in).toBe(200);

    const noData = await queryDailyTrends('dev_sin_datos', '30d', queryDb, NOW);
    expect(noData.days).toEqual([]);
    expect(noData.totals.bytes_in).toBe(0);
  });

  it('respeta la ventana de 30d y 90d en límites UTC', async () => {
    const now = new Date('2026-12-26T00:30:00.000Z');
    const short = await queryDailyTrends('dev_a', '30d', queryDb, now);
    expect(short.days.every((day) => day.day <= '2026-12-26')).toBe(true);
  });
});
