// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Configuración de retención y topes de exportación (Fase 9, ADR-0038).
// Un valor inválido falla el arranque con un mensaje que nombra la variable.

export const RETENTION_CONFIG_DEFAULTS = {
  retentionFlowWindowsDays: 7,
  retentionDailyTrendsDays: 90,
  retentionSiemOutboxDays: 7,
  retentionAlertRuleStateDays: 90,
  exportPdfRowLimit: 2_000,
  exportTabularRowLimit: 10_000,
} as const;

export type RetentionConfig = {
  retentionFlowWindowsDays: number;
  retentionDailyTrendsDays: number;
  retentionSiemOutboxDays: number;
  retentionAlertRuleStateDays: number;
  exportPdfRowLimit: number;
  exportTabularRowLimit: number;
};

export class RetentionConfigError extends Error {
  readonly variable: string;
  readonly value: string;

  constructor(variable: string, value: string, message: string) {
    super(`Valor inválido para ${variable}: "${value}". ${message}`);
    this.name = 'RetentionConfigError';
    this.variable = variable;
    this.value = value;
  }
}

interface VariableSpec {
  key: keyof RetentionConfig;
  env: string;
  min: number;
  max: number;
}

const RETENTION_MIN = 1;
const RETENTION_MAX = 3_650;
const EXPORT_MIN = 1;
const EXPORT_MAX = 10_000;

const VARIABLES: VariableSpec[] = [
  { key: 'retentionFlowWindowsDays', env: 'RETENTION_FLOW_WINDOWS_DAYS', min: RETENTION_MIN, max: RETENTION_MAX },
  { key: 'retentionDailyTrendsDays', env: 'RETENTION_DAILY_TRENDS_DAYS', min: RETENTION_MIN, max: RETENTION_MAX },
  { key: 'retentionSiemOutboxDays', env: 'RETENTION_SIEM_OUTBOX_DAYS', min: RETENTION_MIN, max: RETENTION_MAX },
  { key: 'retentionAlertRuleStateDays', env: 'RETENTION_ALERT_RULE_STATE_DAYS', min: RETENTION_MIN, max: RETENTION_MAX },
  { key: 'exportPdfRowLimit', env: 'EXPORT_PDF_ROW_LIMIT', min: EXPORT_MIN, max: EXPORT_MAX },
  { key: 'exportTabularRowLimit', env: 'EXPORT_TABULAR_ROW_LIMIT', min: EXPORT_MIN, max: EXPORT_MAX },
];

type Env = Readonly<Record<string, string | undefined>>;

export function readRetentionConfig(env: Env = process.env): RetentionConfig {
  const config = { ...RETENTION_CONFIG_DEFAULTS } as RetentionConfig;
  for (const spec of VARIABLES) {
    const raw = env[spec.env];
    if (raw === undefined) continue;
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new RetentionConfigError(
        spec.env,
        raw,
        `Debe ser un entero entre ${spec.min} y ${spec.max}.`
      );
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < spec.min || parsed > spec.max) {
      throw new RetentionConfigError(
        spec.env,
        raw,
        `Debe ser un entero entre ${spec.min} y ${spec.max}.`
      );
    }
    config[spec.key] = parsed;
  }
  return config;
}
