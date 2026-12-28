// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { describe, expect, it } from 'vitest';
import {
  RETENTION_CONFIG_DEFAULTS,
  RetentionConfigError,
  readRetentionConfig,
} from '@/lib/config/retention';
import { RETENTION_DAYS } from '@/lib/cleanup/retention';

describe('readRetentionConfig', () => {
  it('usa los valores por defecto sin variables de entorno', () => {
    expect(readRetentionConfig({})).toEqual({
      retentionFlowWindowsDays: 7,
      retentionDailyTrendsDays: 90,
      retentionSiemOutboxDays: 7,
      retentionAlertRuleStateDays: 90,
      exportPdfRowLimit: 2_000,
      exportTabularRowLimit: 10_000,
    });
    expect(RETENTION_CONFIG_DEFAULTS.retentionFlowWindowsDays).toBe(RETENTION_DAYS.flowWindows);
    expect(RETENTION_CONFIG_DEFAULTS.retentionDailyTrendsDays).toBe(RETENTION_DAYS.dailyTrends);
    expect(RETENTION_CONFIG_DEFAULTS.retentionSiemOutboxDays).toBe(RETENTION_DAYS.siemOutbox);
    expect(RETENTION_CONFIG_DEFAULTS.retentionAlertRuleStateDays).toBe(RETENTION_DAYS.alertRuleState);
  });

  it('acepta valores válidos', () => {
    expect(
      readRetentionConfig({
        RETENTION_FLOW_WINDOWS_DAYS: '14',
        RETENTION_DAILY_TRENDS_DAYS: '365',
        RETENTION_SIEM_OUTBOX_DAYS: '1',
        RETENTION_ALERT_RULE_STATE_DAYS: '3650',
        EXPORT_PDF_ROW_LIMIT: '100',
        EXPORT_TABULAR_ROW_LIMIT: '10000',
      })
    ).toEqual({
      retentionFlowWindowsDays: 14,
      retentionDailyTrendsDays: 365,
      retentionSiemOutboxDays: 1,
      retentionAlertRuleStateDays: 3_650,
      exportPdfRowLimit: 100,
      exportTabularRowLimit: 10_000,
    });
  });

  it('falla nombrando la variable ante valores inválidos', () => {
    const cases: Array<[string, string, string]> = [
      ['RETENTION_FLOW_WINDOWS_DAYS', '0', 'retentionFlowWindowsDays'],
      ['RETENTION_DAILY_TRENDS_DAYS', '3651', 'retentionDailyTrendsDays'],
      ['RETENTION_SIEM_OUTBOX_DAYS', 'abc', 'retentionSiemOutboxDays'],
      ['RETENTION_ALERT_RULE_STATE_DAYS', '1.5', 'retentionAlertRuleStateDays'],
      ['EXPORT_PDF_ROW_LIMIT', '', 'exportPdfRowLimit'],
      ['EXPORT_TABULAR_ROW_LIMIT', '10001', 'exportTabularRowLimit'],
    ];
    for (const [variable, value, key] of cases) {
      let caught: unknown;
      try {
        readRetentionConfig({ [variable]: value });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(RetentionConfigError);
      expect((caught as RetentionConfigError).message).toContain(variable);
      expect((caught as RetentionConfigError).variable).toBe(variable);
      expect(key).toBeTruthy();
    }
  });

  it('mantiene separados los topes de PDF y tabular', () => {
    const config = readRetentionConfig({});
    expect(config.exportPdfRowLimit).toBeLessThan(config.exportTabularRowLimit);
  });
});
