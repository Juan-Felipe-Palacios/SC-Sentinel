// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// CRUD de reglas de alertas configurables (Fase 8, ADR-0037).

import { sql } from 'drizzle-orm';
import { defaultQueryDb, isoOrNull, queryRows, type QueryDb } from '@/lib/query/db-rows';
import { ALERT_RULES_LIMIT, type AlertRuleCondition } from '@/lib/schemas/alert-rules';

export interface AlertRule {
  id: number;
  name: string;
  enabled: boolean;
  severity: string;
  condition: AlertRuleCondition;
  cooldown_seconds: number;
  device_id: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export class AlertRuleLimitError extends Error {
  constructor() {
    super('alert_rules_limit');
    this.name = 'AlertRuleLimitError';
  }
}

export class AlertRuleNameConflictError extends Error {
  constructor() {
    super('alert_rule_name_conflict');
    this.name = 'AlertRuleNameConflictError';
  }
}

interface RuleRow {
  id: number | string;
  name: string;
  enabled: boolean;
  severity: string;
  condition: AlertRuleCondition | string;
  cooldown_seconds: number | string;
  device_id: string | null;
  created_at: Date | string | null;
  updated_at: Date | string | null;
}

function parseCondition(raw: unknown): AlertRuleCondition {
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as AlertRuleCondition;
    } catch {
      return { all: [] };
    }
  }
  return (raw ?? { all: [] }) as AlertRuleCondition;
}

function mapRule(row: RuleRow): AlertRule {
  return {
    id: Number(row.id),
    name: row.name,
    enabled: row.enabled === true,
    severity: row.severity,
    condition: parseCondition(row.condition),
    cooldown_seconds: Number(row.cooldown_seconds ?? 300),
    device_id: row.device_id ?? null,
    created_at: isoOrNull(row.created_at),
    updated_at: isoOrNull(row.updated_at),
  };
}

const COLUMNS = sql`id, name, enabled, severity, condition, cooldown_seconds, device_id, created_at, updated_at`;

function errorText(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = (error as Error & { cause?: unknown }).cause;
  const causeText = cause instanceof Error ? cause.message : cause ? String(cause) : '';
  return `${error.message} ${causeText}`;
}

export function isUniqueViolation(error: unknown): boolean {
  return /duplicate key|unique constraint|23505/i.test(errorText(error));
}

export function isForeignKeyViolation(error: unknown): boolean {
  return /foreign key|23503/i.test(errorText(error));
}

export async function listAlertRules(database: QueryDb = defaultQueryDb): Promise<AlertRule[]> {
  const rows = await queryRows<RuleRow>(
    database,
    sql`SELECT ${COLUMNS} FROM alert_rules ORDER BY id ASC`
  );
  return rows.map(mapRule);
}

export async function getAlertRule(
  id: number,
  database: QueryDb = defaultQueryDb
): Promise<AlertRule | null> {
  const rows = await queryRows<RuleRow>(
    database,
    sql`SELECT ${COLUMNS} FROM alert_rules WHERE id = ${id} LIMIT 1`
  );
  return rows[0] ? mapRule(rows[0]) : null;
}

export async function countAlertRules(database: QueryDb = defaultQueryDb): Promise<number> {
  const rows = await queryRows<{ total: number | string | null }>(
    database,
    sql`SELECT count(*)::int AS total FROM alert_rules`
  );
  return Number(rows[0]?.total ?? 0);
}

export async function createAlertRule(
  input: {
    name: string;
    enabled?: boolean;
    severity: string;
    condition: AlertRuleCondition;
    cooldown_seconds?: number;
    device_id?: string | null;
  },
  database: QueryDb = defaultQueryDb
): Promise<AlertRule> {
  const total = await countAlertRules(database);
  if (total >= ALERT_RULES_LIMIT) throw new AlertRuleLimitError();
  try {
    const rows = await queryRows<RuleRow>(
      database,
      sql`INSERT INTO alert_rules (name, enabled, severity, condition, cooldown_seconds, device_id)
          VALUES (${input.name}, ${input.enabled ?? true}, ${input.severity},
                  ${JSON.stringify(input.condition)}::jsonb, ${input.cooldown_seconds ?? 300},
                  ${input.device_id ?? null})
          RETURNING ${COLUMNS}`
    );
    return mapRule(rows[0]!);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AlertRuleNameConflictError();
    }
    throw error;
  }
}

export async function updateAlertRule(
  id: number,
  patch: {
    name?: string;
    enabled?: boolean;
    severity?: string;
    condition?: AlertRuleCondition;
    cooldown_seconds?: number;
    device_id?: string | null;
  },
  database: QueryDb = defaultQueryDb
): Promise<AlertRule | null> {
  const current = await getAlertRule(id, database);
  if (!current) return null;
  const next = {
    name: patch.name ?? current.name,
    enabled: patch.enabled ?? current.enabled,
    severity: patch.severity ?? current.severity,
    condition: patch.condition ?? current.condition,
    cooldown_seconds: patch.cooldown_seconds ?? current.cooldown_seconds,
    device_id: patch.device_id === undefined ? current.device_id : patch.device_id,
  };
  try {
    const rows = await queryRows<RuleRow>(
      database,
      sql`UPDATE alert_rules
          SET name = ${next.name},
              enabled = ${next.enabled},
              severity = ${next.severity},
              condition = ${JSON.stringify(next.condition)}::jsonb,
              cooldown_seconds = ${next.cooldown_seconds},
              device_id = ${next.device_id},
              updated_at = now()
          WHERE id = ${id}
          RETURNING ${COLUMNS}`
    );
    return rows[0] ? mapRule(rows[0]) : null;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AlertRuleNameConflictError();
    }
    throw error;
  }
}

export async function deleteAlertRule(
  id: number,
  database: QueryDb = defaultQueryDb
): Promise<boolean> {
  const rows = await queryRows<{ id: number | string }>(
    database,
    sql`DELETE FROM alert_rules WHERE id = ${id} RETURNING id`
  );
  return rows.length > 0;
}

export async function listEnabledAlertRules(
  deviceId: string,
  database: QueryDb = defaultQueryDb
): Promise<AlertRule[]> {
  const rows = await queryRows<RuleRow>(
    database,
    sql`SELECT ${COLUMNS}
        FROM alert_rules
        WHERE enabled = true AND (device_id IS NULL OR device_id = ${deviceId})
        ORDER BY id ASC`
  );
  return rows.map(mapRule);
}
