// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Motor de reglas configurables (Fase 8) contra PGlite.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { queryRows, type QueryDb } from '@/lib/query/db-rows';
import { createAlertRule } from '@/lib/alerts/rules';
import { evaluateAlertRules } from '@/lib/alerts/engine';

const migrationPath = (name: string) =>
  fileURLToPath(new URL(`../../db/migrations/${name}`, import.meta.url));

let client: PGlite;
let queryDb: QueryDb;
let previousFlag: string | undefined;
let previousSiem: string | undefined;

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
  await client.exec(readFileSync(migrationPath('0029_alert_rules.sql'), 'utf8'));
  queryDb = drizzle(client) as unknown as QueryDb;
}, 30_000);

afterAll(async () => {
  await client?.close();
});

beforeEach(async () => {
  previousFlag = process.env.FEATURE_ALERT_RULES;
  previousSiem = process.env.FEATURE_SIEM;
  process.env.FEATURE_ALERT_RULES = '1';
  delete process.env.FEATURE_SIEM;
  await client.query('DELETE FROM alert_rule_state');
  await client.query('DELETE FROM alert_rules');
  await client.query('DELETE FROM alerts');
  await client.query('DELETE FROM siem_outbox');
  await client.query('DELETE FROM flow_windows');
  await client.query('DELETE FROM devices');
  await client.query("INSERT INTO devices (id) VALUES ('dev_1')");
});

afterEach(() => {
  if (previousFlag === undefined) delete process.env.FEATURE_ALERT_RULES;
  else process.env.FEATURE_ALERT_RULES = previousFlag;
  if (previousSiem === undefined) delete process.env.FEATURE_SIEM;
  else process.env.FEATURE_SIEM = previousSiem;
});

async function insertWindow(windowId: string, start: string, alerts: Array<[string, string]>) {
  await client.query(
    'INSERT INTO flow_windows (id, window_id, device_id, start_at) VALUES ($1, $2, $3, $4)',
    [`fw_${windowId}`, windowId, 'dev_1', start]
  );
  for (const [ruleId, severity] of alerts) {
    await client.query(
      `INSERT INTO alerts (id, window_id, device_id, rule_id, severity, title, description, sla_due_at, expires_at)
       VALUES ($1, $2, 'dev_1', $3, $4, 't', 'd', now(), now())`,
      [`a_${windowId}_${ruleId}`, windowId, ruleId, severity]
    );
  }
}

describe('evaluateAlertRules', () => {
  it('con la bandera apagada no evalúa', async () => {
    delete process.env.FEATURE_ALERT_RULES;
    await createAlertRule(
      { name: 'R', severity: 'high', condition: { all: [{ field: 'severity', op: 'eq', value: 'high' }] } },
      queryDb
    );
    await insertWindow('w0', '2026-12-28T10:00:00Z', [['beaconing', 'high']]);
    const result = await evaluateAlertRules({
      deviceId: 'dev_1',
      windowId: 'w0',
      windowStart: new Date('2026-12-28T10:00:00Z'),
      database: queryDb,
    });
    expect(result).toEqual({ evaluated: 0, deferred: 0, fired: 0, skipped: 0 });
  });

  it('dispara una vez por ventana y crea alerta con rule_id rule_<id>', async () => {
    const rule = await createAlertRule(
      { name: 'Beaconing', severity: 'critical', condition: { all: [{ field: 'event_type', op: 'eq', value: 'beaconing' }] } },
      queryDb
    );
    await insertWindow('w1', '2026-12-28T10:00:00Z', [['beaconing', 'medium']]);
    const start = new Date('2026-12-28T10:00:00Z');
    const first = await evaluateAlertRules({
      deviceId: 'dev_1',
      windowId: 'w1',
      windowStart: start,
      database: queryDb,
      now: start,
    });
    expect(first.fired).toBe(1);

    const second = await evaluateAlertRules({
      deviceId: 'dev_1',
      windowId: 'w1',
      windowStart: start,
      database: queryDb,
      now: new Date(start.getTime() + 1000),
    });
    expect(second.fired).toBe(0);
    expect(second.skipped).toBe(1);

    const alerts = await queryRows<{ rule_id: string; severity: string; device_id: string; title: string }>(
      queryDb,
      sql`SELECT rule_id, severity, device_id, title FROM alerts WHERE rule_id = ${`rule_${rule.id}`}`
    );
    expect(alerts).toEqual([
      { rule_id: `rule_${rule.id}`, severity: 'critical', device_id: 'dev_1', title: 'Beaconing' },
    ]);
    const state = await queryRows<{ incident_open: boolean }>(
      queryDb,
      sql`SELECT incident_open FROM alert_rule_state WHERE rule_id = ${rule.id}`
    );
    expect(state[0]?.incident_open).toBe(true);
  });

  it('respeta cooldown y condición count en ventana', async () => {
    const rule = await createAlertRule(
      {
        name: 'Muchas altas',
        severity: 'high',
        cooldown_seconds: 600,
        condition: { all: [{ field: 'count', op: 'gte', value: 2, window_seconds: 300 }] },
      },
      queryDb
    );
    await insertWindow('w1', '2026-12-28T10:00:00Z', [['r1', 'high']]);
    await insertWindow('w2', '2026-12-28T10:00:30Z', [['r1', 'high']]);
    const t0 = new Date('2026-12-28T10:00:30Z');
    const fired = await evaluateAlertRules({
      deviceId: 'dev_1',
      windowId: 'w2',
      windowStart: t0,
      database: queryDb,
      now: t0,
    });
    expect(fired.fired).toBe(1);

    await insertWindow('w3', '2026-12-28T10:02:00Z', [['r1', 'high']]);
    const inCooldown = await evaluateAlertRules({
      deviceId: 'dev_1',
      windowId: 'w3',
      windowStart: new Date('2026-12-28T10:02:00Z'),
      database: queryDb,
      now: new Date('2026-12-28T10:02:00Z'),
    });
    expect(inCooldown.fired).toBe(0);

    await insertWindow('w3b', '2026-12-28T10:10:50Z', [['r1', 'high']]);
    await insertWindow('w4', '2026-12-28T10:11:00Z', [['r1', 'high']]);
    const afterCooldown = await evaluateAlertRules({
      deviceId: 'dev_1',
      windowId: 'w4',
      windowStart: new Date('2026-12-28T10:11:00Z'),
      database: queryDb,
      now: new Date('2026-12-28T10:11:00Z'),
    });
    expect(afterCooldown.fired).toBe(1);
    const state = await queryRows<{ fires: number }>(
      queryDb,
      sql`SELECT count(*)::int AS fires FROM alert_rule_state WHERE rule_id = ${rule.id}`
    );
    expect(state[0]?.fires).toBe(1);
  });

  it('no dispara si la condición no se cumple', async () => {
    await createAlertRule(
      { name: 'Solo críticas', severity: 'high', condition: { all: [{ field: 'severity', op: 'eq', value: 'critical' }] } },
      queryDb
    );
    await insertWindow('w1', '2026-12-28T10:00:00Z', [['x', 'low']]);
    const result = await evaluateAlertRules({
      deviceId: 'dev_1',
      windowId: 'w1',
      windowStart: new Date('2026-12-28T10:00:00Z'),
      database: queryDb,
    });
    expect(result.fired).toBe(0);
  });

  it('aplica presupuesto de 50 reglas y registra el retraso', async () => {
    for (let i = 0; i < 51; i += 1) {
      await client.query(
        `INSERT INTO alert_rules (name, severity, condition) VALUES ($1, 'low', $2::jsonb)`,
        [`R${i}`, JSON.stringify({ all: [{ field: 'severity', op: 'eq', value: 'low' }] })]
      );
    }
    await insertWindow('w1', '2026-12-28T10:00:00Z', [['x', 'low']]);
    const result = await evaluateAlertRules({
      deviceId: 'dev_1',
      windowId: 'w1',
      windowStart: new Date('2026-12-28T10:00:00Z'),
      database: queryDb,
    });
    expect(result.evaluated).toBe(50);
    expect(result.deferred).toBe(1);
  }, 30_000);
});
