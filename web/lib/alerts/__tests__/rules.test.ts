// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// DSL y CRUD de reglas configurables (Fase 8) contra PGlite.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { QueryDb } from '@/lib/query/db-rows';
import {
  AlertRuleInputSchema,
  AlertRuleUpdateSchema,
  alertRuleConditionSchema,
} from '@/lib/schemas/alert-rules';
import {
  AlertRuleLimitError,
  AlertRuleNameConflictError,
  createAlertRule,
  deleteAlertRule,
  listAlertRules,
  updateAlertRule,
} from '@/lib/alerts/rules';

const migrationPath = (name: string) =>
  fileURLToPath(new URL(`../../db/migrations/${name}`, import.meta.url));

let client: PGlite;
let queryDb: QueryDb;

beforeAll(async () => {
  client = new PGlite();
  await client.exec('CREATE TABLE devices (id text PRIMARY KEY);');
  await client.exec(readFileSync(migrationPath('0029_alert_rules.sql'), 'utf8'));
  queryDb = drizzle(client) as unknown as QueryDb;
}, 30_000);

afterAll(async () => {
  await client?.close();
});

beforeEach(async () => {
  await client.query('DELETE FROM alert_rule_state');
  await client.query('DELETE FROM alert_rules');
  await client.query('DELETE FROM devices');
});

describe('alertRuleConditionSchema', () => {
  it('acepta 1 a 3 cláusulas permitidas', () => {
    expect(
      alertRuleConditionSchema.safeParse({
        all: [
          { field: 'severity', op: 'in', value: ['high', 'critical'] },
          { field: 'event_type', op: 'eq', value: 'beaconing' },
          { field: 'count', op: 'gte', value: 3, window_seconds: 300 },
        ],
      }).success
    ).toBe(true);
    expect(alertRuleConditionSchema.safeParse({ all: [] }).success).toBe(false);
    expect(
      alertRuleConditionSchema.safeParse({
        all: Array.from({ length: 4 }, () => ({ field: 'severity', op: 'eq', value: 'high' })),
      }).success
    ).toBe(false);
  });

  it('rechaza campos clase C, SQL libre y combinaciones inválidas', () => {
    expect(alertRuleConditionSchema.safeParse({ all: [{ field: 'hostname', op: 'eq', value: 'x' }] }).success).toBe(false);
    expect(alertRuleConditionSchema.safeParse({ all: [{ field: 'severity', op: 'eq', value: 'x' }] }).success).toBe(false);
    expect(alertRuleConditionSchema.safeParse({ all: [{ field: 'count', op: 'gte', value: 2 }] }).success).toBe(false);
    expect(
      alertRuleConditionSchema.safeParse({ all: [{ field: 'count', op: 'gte', value: 2, window_seconds: 30 }] }).success
    ).toBe(false);
    expect(
      alertRuleConditionSchema.safeParse({ all: [{ field: 'severity', op: 'gte', value: 'high' }] }).success
    ).toBe(false);
    expect(
      alertRuleConditionSchema.safeParse({ all: [{ field: 'severity', op: 'eq', value: 'high', extra: 1 }] }).success
    ).toBe(false);
  });

  it('valida reglas de entrada y actualización', () => {
    const valid = { name: 'R1', severity: 'high', condition: { all: [{ field: 'severity', op: 'eq', value: 'high' }] } };
    expect(AlertRuleInputSchema.safeParse(valid).success).toBe(true);
    expect(AlertRuleInputSchema.safeParse({ ...valid, name: '' }).success).toBe(false);
    expect(AlertRuleUpdateSchema.safeParse({}).success).toBe(false);
    expect(AlertRuleUpdateSchema.safeParse({ enabled: false }).success).toBe(true);
  });
});

describe('CRUD de reglas', () => {
  it('crea, lista, actualiza y elimina', async () => {
    const rule = await createAlertRule(
      {
        name: 'Crítica alta',
        severity: 'critical',
        condition: { all: [{ field: 'severity', op: 'eq', value: 'high' }] },
      },
      queryDb
    );
    expect(rule).toMatchObject({ name: 'Crítica alta', enabled: true, cooldown_seconds: 300 });

    const updated = await updateAlertRule(rule.id, { enabled: false, cooldown_seconds: 60 }, queryDb);
    expect(updated).toMatchObject({ enabled: false, cooldown_seconds: 60 });

    expect(await listAlertRules(queryDb)).toHaveLength(1);
    expect(await deleteAlertRule(rule.id, queryDb)).toBe(true);
    expect(await listAlertRules(queryDb)).toHaveLength(0);
    expect(await updateAlertRule(rule.id, { enabled: true }, queryDb)).toBeNull();
  });

  it('rechaza nombres duplicados', async () => {
    const input = {
      name: 'Dup',
      severity: 'high',
      condition: { all: [{ field: 'severity' as const, op: 'eq' as const, value: 'high' }] },
    };
    await createAlertRule(input, queryDb);
    await expect(createAlertRule(input, queryDb)).rejects.toBeInstanceOf(AlertRuleNameConflictError);
  });

  it('limita a 50 reglas', async () => {
    for (let i = 0; i < 50; i += 1) {
      await createAlertRule(
        {
          name: `R${i}`,
          severity: 'medium',
          condition: { all: [{ field: 'severity', op: 'eq', value: 'medium' }] },
        },
        queryDb
      );
    }
    await expect(
      createAlertRule(
        { name: 'R51', severity: 'medium', condition: { all: [{ field: 'severity', op: 'eq', value: 'medium' }] } },
        queryDb
      )
    ).rejects.toBeInstanceOf(AlertRuleLimitError);
  }, 30_000);

  it('borra el estado en cascada al eliminar el device', async () => {
    await client.query("INSERT INTO devices (id) VALUES ('dev_1')");
    const rule = await createAlertRule(
      {
        name: 'Por device',
        severity: 'high',
        device_id: 'dev_1',
        condition: { all: [{ field: 'severity', op: 'eq', value: 'high' }] },
      },
      queryDb
    );
    await client.query("INSERT INTO alert_rule_state (rule_id, device_id) VALUES ($1, 'dev_1')", [rule.id]);
    await client.query("DELETE FROM devices WHERE id = 'dev_1'");
    expect(await listAlertRules(queryDb)).toHaveLength(0);
    const state = await client.query('SELECT * FROM alert_rule_state');
    expect(state.rows).toHaveLength(0);
  });
});
