// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Motor de reglas configurables (Fase 8, ADR-0037).
//
// Evalúa las reglas activas después de persistir una ventana aceptada, con un
// presupuesto de 50 reglas por ventana. Las alertas generadas se deduplican por
// (rule_id, device_id, last_window_start) y se propagan a siem_outbox.

import { sql } from 'drizzle-orm';
import { alertDeadlines } from '@/lib/alerts/policy';
import { isFeatureEnabled } from '@/lib/config/flags';
import { listEnabledAlertRules, type AlertRule } from '@/lib/alerts/rules';
import { enqueueSiemEvent } from '@/lib/siem/outbox';
import { defaultQueryDb, queryRows, type QueryDb } from '@/lib/query/db-rows';
import { ALERT_RULES_LIMIT, type AlertRuleClause } from '@/lib/schemas/alert-rules';

export interface WindowAlertRow {
  rule_id: string;
  severity: string;
}

export interface EvaluateWindowInput {
  deviceId: string;
  windowId: string;
  windowStart: Date;
  database?: QueryDb;
  now?: Date;
}

export interface EvaluateWindowResult {
  evaluated: number;
  deferred: number;
  fired: number;
  skipped: number;
}

function matchesValue(actual: string, op: string, value: AlertRuleClause['value']): boolean {
  if (op === 'eq') return actual === value;
  if (op === 'in') return Array.isArray(value) && value.includes(actual);
  return false;
}

/** Descripción derivada de las cláusulas, solo clase B (sin identificadores). */
export function describeCondition(rule: AlertRule): string {
  const parts = rule.condition.all.map((clause) => {
    if (clause.field === 'count') return `count ${clause.op} ${String(clause.value)} en ${clause.window_seconds ?? 0}s`;
    const value = Array.isArray(clause.value) ? clause.value.join(', ') : String(clause.value);
    return `${clause.field} ${clause.op} ${value}`;
  });
  return `Regla "${rule.name}": ${parts.join(' AND ')}`;
}

async function countMatches(
  input: EvaluateWindowInput,
  windowSeconds: number,
  ruleIdFilter: string[] | null,
  severityFilter: string[] | null,
  database: QueryDb
): Promise<number> {
  const windowStart = input.windowStart.toISOString();
  const since = new Date(input.windowStart.getTime() - windowSeconds * 1000).toISOString();
  const ruleClause = ruleIdFilter
    ? sql` AND a.rule_id IN (${sql.join(ruleIdFilter.map((v) => sql`${v}`), sql`, `)})`
    : sql``;
  const severityClause = severityFilter
    ? sql` AND a.severity IN (${sql.join(severityFilter.map((v) => sql`${v}`), sql`, `)})`
    : sql``;
  const rows = await queryRows<{ total: number | string | null }>(
    database,
    sql`SELECT count(*)::int AS total
        FROM alerts a
        INNER JOIN flow_windows fw ON fw.window_id = a.window_id
        WHERE fw.device_id = ${input.deviceId}
          AND fw.start_at >= ${since}::timestamptz
          AND fw.start_at <= ${windowStart}::timestamptz
          ${ruleClause}${severityClause}`
  );
  return Number(rows[0]?.total ?? 0);
}

export async function evaluateRule(
  rule: AlertRule,
  windowAlerts: WindowAlertRow[],
  input: EvaluateWindowInput,
  database: QueryDb
): Promise<boolean> {
  let ruleIdFilter: string[] | null = null;
  let severityFilter: string[] | null = null;
  for (const clause of rule.condition.all) {
    if (clause.field === 'severity') {
      const values = Array.isArray(clause.value) ? clause.value : [String(clause.value)];
      if (clause.op === 'eq' || clause.op === 'in') {
        severityFilter = values;
        if (!windowAlerts.some((alert) => matchesValue(alert.severity, clause.op, clause.value))) {
          return false;
        }
      }
    } else if (clause.field === 'event_type') {
      const values = Array.isArray(clause.value) ? clause.value : [String(clause.value)];
      if (clause.op === 'eq' || clause.op === 'in') {
        ruleIdFilter = values;
        if (!windowAlerts.some((alert) => matchesValue(alert.rule_id, clause.op, clause.value))) {
          return false;
        }
      }
    }
  }

  for (const clause of rule.condition.all) {
    if (clause.field !== 'count') continue;
    const count = await countMatches(
      input,
      clause.window_seconds ?? 60,
      ruleIdFilter,
      severityFilter,
      database
    );
    const expected = Number(clause.value);
    if (clause.op === 'gte' && !(count >= expected)) return false;
    if (clause.op === 'eq' && !(count === expected)) return false;
  }
  return true;
}

export async function evaluateAlertRules(input: EvaluateWindowInput): Promise<EvaluateWindowResult> {
  const result: EvaluateWindowResult = { evaluated: 0, deferred: 0, fired: 0, skipped: 0 };
  if (!isFeatureEnabled('FEATURE_ALERT_RULES')) return result;

  const database = input.database ?? defaultQueryDb;
  const now = input.now ?? new Date();
  const rules = await listEnabledAlertRules(input.deviceId, database);
  const budget = rules.slice(0, ALERT_RULES_LIMIT);
  result.deferred = Math.max(0, rules.length - budget.length);
  if (result.deferred > 0) {
    console.warn(
      JSON.stringify({
        event: 'alert_rule_budget_exhausted',
        device_id: input.deviceId,
        evaluated: budget.length,
        deferred: result.deferred,
      })
    );
  }

  const windowAlertRows = await queryRows<WindowAlertRow>(
    database,
    sql`SELECT rule_id, severity FROM alerts WHERE window_id = ${input.windowId}`
  );

  for (const rule of budget) {
    result.evaluated += 1;
    const windowStartIso = input.windowStart.toISOString();
    const ruleKey = `rule_${rule.id}`;

    const stateRows = await queryRows<{
      last_fired_at: Date | string | null;
      last_window_start: Date | string | null;
    }>(
      database,
      sql`SELECT last_fired_at, last_window_start
          FROM alert_rule_state
          WHERE rule_id = ${rule.id} AND device_id = ${input.deviceId}
          LIMIT 1`
    );
    const state = stateRows[0];
    if (state?.last_window_start) {
      const lastWindow = new Date(state.last_window_start).getTime();
      if (Number.isFinite(lastWindow) && lastWindow === input.windowStart.getTime()) {
        result.skipped += 1;
        continue;
      }
    }
    if (state?.last_fired_at) {
      const lastFired = new Date(state.last_fired_at).getTime();
      if (Number.isFinite(lastFired) && now.getTime() - lastFired < rule.cooldown_seconds * 1000) {
        result.skipped += 1;
        continue;
      }
    }

    const matched = await evaluateRule(rule, windowAlertRows, input, database);
    if (!matched) {
      result.skipped += 1;
      continue;
    }

    const deadlines = alertDeadlines(rule.severity, input.windowStart);
    const alertId = `alt_rule_${rule.id}_${input.deviceId}_${Math.floor(input.windowStart.getTime() / 1000)}`;
    const inserted = await queryRows<{ id: string }>(
      database,
      sql`INSERT INTO alerts (id, window_id, device_id, rule_id, severity, title, description, evidence, sla_due_at, expires_at)
          VALUES (${alertId}, ${input.windowId}, ${input.deviceId}, ${ruleKey}, ${rule.severity},
                  ${rule.name}, ${describeCondition(rule)}, ${JSON.stringify({ rule_id: rule.id })}::jsonb,
                  ${deadlines.slaDueAt.toISOString()}::timestamptz,
                  ${deadlines.expiresAt.toISOString()}::timestamptz)
          ON CONFLICT DO NOTHING
          RETURNING id`
    );

    await queryRows(
      database,
      sql`INSERT INTO alert_rule_state (rule_id, device_id, last_fired_at, last_window_start, incident_open)
          VALUES (${rule.id}, ${input.deviceId}, ${now.toISOString()}::timestamptz, ${windowStartIso}::timestamptz, true)
          ON CONFLICT (rule_id, device_id) DO UPDATE SET
            last_fired_at = EXCLUDED.last_fired_at,
            last_window_start = EXCLUDED.last_window_start,
            incident_open = true`
    );

    if (inserted.length === 0) {
      result.skipped += 1;
      continue;
    }
    result.fired += 1;

    try {
      await enqueueSiemEvent(
        {
          eventType: 'alert.created',
          data: {
            severity: rule.severity,
            event_type: ruleKey,
            count: 1,
            window_start: windowStartIso,
          },
          deviceId: input.deviceId,
        },
        database
      );
    } catch {
      // best-effort: no afectar la alerta local
    }
  }

  return result;
}
