// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Anomalías y comandos de línea base (Fase 10) contra PGlite.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { queryRows, type QueryDb } from '@/lib/query/db-rows';
import {
  ackBaselineCommands,
  countInterpretationsToday,
  listAnomalies,
  pollBaselineCommands,
  registerAnomalyCandidate,
  requestBaselineReset,
  saveAnomalyInterpretation,
  updateAnomalyDecision,
} from '@/lib/query/anomalies';
import {
  ANOMALY_INTERPRETATION_DAILY_LIMIT,
  AnomalyInterpretationSchema,
  interpretPendingAnomalies,
} from '@/lib/ai/anomaly-interpretation';

const migrationPath = (name: string) =>
  fileURLToPath(new URL(`../../db/migrations/${name}`, import.meta.url));

let client: PGlite;
let queryDb: QueryDb;
let previousMl: string | undefined;
let previousSiem: string | undefined;

const candidate = {
  device_id: 'dev_1',
  window_start: '2026-12-28T10:00:00Z',
  score: 7.4,
  baseline: { hours: 168 as const, samples: 168 },
  signals: [{ field: 'bytes_in' as const, value: 1500, baseline: 420, score: 7.4 }],
};

beforeAll(async () => {
  client = new PGlite();
  await client.exec(`
    CREATE TABLE devices (id text PRIMARY KEY);
    CREATE TABLE flow_windows (
      id text PRIMARY KEY,
      window_id text NOT NULL UNIQUE,
      device_id text NOT NULL,
      start_at timestamptz NOT NULL
    );
    CREATE TABLE alerts (
      id text PRIMARY KEY,
      window_id text NOT NULL,
      device_id text NOT NULL DEFAULT 'global',
      rule_id text NOT NULL,
      severity text NOT NULL,
      title text NOT NULL,
      description text NOT NULL,
      evidence jsonb,
      status text NOT NULL DEFAULT 'open',
      sla_due_at timestamptz NOT NULL,
      expires_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE siem_outbox (
      id bigserial PRIMARY KEY,
      event_type text NOT NULL,
      payload jsonb NOT NULL,
      device_id text,
      transport text NOT NULL,
      status text NOT NULL DEFAULT 'pending',
      attempts integer NOT NULL DEFAULT 0,
      next_attempt_at timestamptz NOT NULL DEFAULT now(),
      last_error text,
      delivered_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  await client.exec(readFileSync(migrationPath('0030_anomaly_candidates.sql'), 'utf8'));
  queryDb = drizzle(client) as unknown as QueryDb;
}, 30_000);

afterAll(async () => {
  await client?.close();
});

beforeEach(async () => {
  previousMl = process.env.FEATURE_ML;
  previousSiem = process.env.FEATURE_SIEM;
  process.env.FEATURE_ML = '1';
  delete process.env.FEATURE_SIEM;
  await client.query('DELETE FROM anomaly_candidates');
  await client.query('DELETE FROM baseline_commands');
  await client.query('DELETE FROM alerts');
  await client.query('DELETE FROM flow_windows');
  await client.query('DELETE FROM devices');
  await client.query("INSERT INTO devices (id) VALUES ('dev_1'), ('dev_2')");
  await client.query(
    "INSERT INTO flow_windows (id, window_id, device_id, start_at) VALUES ('fw1', 'w1', 'dev_1', '2026-12-28T10:00:00Z')"
  );
});

afterEach(() => {
  if (previousMl === undefined) delete process.env.FEATURE_ML;
  else process.env.FEATURE_ML = previousMl;
  if (previousSiem === undefined) delete process.env.FEATURE_SIEM;
  else process.env.FEATURE_SIEM = previousSiem;
  vi.unstubAllGlobals();
});

describe('candidatos de anomalía', () => {
  it('con FEATURE_ML apagada no registra nada', async () => {
    delete process.env.FEATURE_ML;
    const result = await registerAnomalyCandidate(
      { deviceId: 'dev_1', windowId: 'w1', windowStart: new Date('2026-12-28T10:00:00Z'), candidate },
      queryDb
    );
    expect(result).toBeNull();
    const rows = await queryRows<{ total: number }>(queryDb, sql`SELECT count(*)::int AS total FROM anomaly_candidates`);
    expect(rows[0]?.total).toBe(0);
  });

  it('registra candidato y alerta determinista una sola vez', async () => {
    const first = await registerAnomalyCandidate(
      { deviceId: 'dev_1', windowId: 'w1', windowStart: new Date('2026-12-28T10:00:00Z'), candidate },
      queryDb
    );
    expect(first?.inserted).toBe(true);
    const second = await registerAnomalyCandidate(
      { deviceId: 'dev_1', windowId: 'w1', windowStart: new Date('2026-12-28T10:00:00Z'), candidate },
      queryDb
    );
    expect(second).toEqual({ id: null, inserted: false });

    const alerts = await queryRows<{ rule_id: string; severity: string }>(
      queryDb,
      sql`SELECT rule_id, severity FROM alerts WHERE rule_id = 'anomaly_candidate'`
    );
    expect(alerts).toEqual([{ rule_id: 'anomaly_candidate', severity: 'critical' }]);
    const list = await listAnomalies(queryDb);
    expect(list).toHaveLength(1);
    expect(list[0]?.signals[0]?.field).toBe('bytes_in');
  });

  it('aprobar inserta comando approve y reset exige device válido', async () => {
    const created = await registerAnomalyCandidate(
      { deviceId: 'dev_1', windowId: 'w1', windowStart: new Date('2026-12-28T10:00:00Z'), candidate },
      queryDb
    );
    const updated = await updateAnomalyDecision(created!.id!, 'approved', queryDb);
    expect(updated?.status).toBe('approved');
    let commands = await queryRows<{ action: string }>(queryDb, sql`SELECT action FROM baseline_commands`);
    expect(commands).toEqual([{ action: 'approve' }]);

    const reset = await requestBaselineReset('dev_1', queryDb);
    expect(reset?.id).toBeGreaterThan(0);
    commands = await queryRows<{ action: string }>(queryDb, sql`SELECT action FROM baseline_commands ORDER BY id`);
    expect(commands.map((c) => c.action)).toEqual(['approve', 'reset']);
    await expect(requestBaselineReset('dev_inexistente', queryDb)).rejects.toThrow();
  });

  it('poll entrega hasta 20 pendientes propios y ack los confirma', async () => {
    for (let i = 0; i < 21; i += 1) {
      await requestBaselineReset('dev_1', queryDb);
    }
    await requestBaselineReset('dev_2', queryDb);
    const polled = await pollBaselineCommands('dev_1', queryDb);
    expect(polled).toHaveLength(20);
    expect(await pollBaselineCommands('dev_1', queryDb)).toHaveLength(1);
    await ackBaselineCommands('dev_1', [{ id: polled[0]!.id, outcome: 'applied' }], queryDb);
    const acked = await queryRows<{ acked_at: unknown }>(
      queryDb,
      sql`SELECT acked_at FROM baseline_commands WHERE id = ${polled[0]!.id}`
    );
    expect(acked[0]?.acked_at).not.toBeNull();
  });
});

describe('interpretación acotada', () => {
  it('valida el esquema de respuesta', () => {
    expect(
      AnomalyInterpretationSchema.safeParse({ summary: 'Subida de bytes', severity: 'high', confidence: 0.8 }).success
    ).toBe(true);
    expect(
      AnomalyInterpretationSchema.safeParse({ summary: 'x', severity: 'urgent', confidence: 2 }).success
    ).toBe(false);
  });

  it('sin key no llama a la red y deja la interpretación vacía', async () => {
    await registerAnomalyCandidate(
      { deviceId: 'dev_1', windowId: 'w1', windowStart: new Date('2026-12-28T10:00:00Z'), candidate },
      queryDb
    );
    const fetchMock = vi.fn();
    const result = await interpretPendingAnomalies(queryDb, { env: {}, fetchImpl: fetchMock as unknown as typeof fetch });
    expect(result.interpreted).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('interpreta con el proveedor existente y respeta el presupuesto diario', async () => {
    await registerAnomalyCandidate(
      { deviceId: 'dev_1', windowId: 'w1', windowStart: new Date('2026-12-28T10:00:00Z'), candidate },
      queryDb
    );
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ summary: 'Pico de tráfico', severity: 'high', confidence: 0.7 }) } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const result = await interpretPendingAnomalies(queryDb, {
      env: { OPENROUTER_API_KEY: 'test-key' },
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(result.interpreted).toBe(1);
    const list = await listAnomalies(queryDb);
    expect(list[0]?.interpretation?.summary).toBe('Pico de tráfico');

    // Presupuesto agotado: 50 interpretados hoy no llaman al modelo.
    const now = new Date();
    await client.query('DELETE FROM anomaly_candidates');
    for (let i = 0; i < ANOMALY_INTERPRETATION_DAILY_LIMIT; i += 1) {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO anomaly_candidates (device_id, window_start, signals, score, interpretation)
         VALUES ('dev_1', $1::timestamptz, '[]'::jsonb, 4, '{"summary":"x","severity":"low","confidence":0.5}'::jsonb)
         RETURNING id`,
        [new Date(now.getTime() - i * 1000).toISOString()]
      );
      void inserted;
    }
    await client.query(
      'UPDATE anomaly_candidates SET created_at = $1::timestamptz',
      [new Date().toISOString()]
    );
    expect(await countInterpretationsToday(queryDb)).toBe(50);
    fetchMock.mockClear();
    const blocked = await interpretPendingAnomalies(queryDb, {
      env: { OPENROUTER_API_KEY: 'test-key' },
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(blocked.skippedBudget).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    await saveAnomalyInterpretation(1, { summary: 'nuevo', severity: 'low', confidence: 0.1 }, queryDb);
  }, 30_000);
});
