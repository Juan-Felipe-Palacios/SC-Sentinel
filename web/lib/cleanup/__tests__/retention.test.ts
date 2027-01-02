// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { describe, expect, it } from 'vitest';
import { RETENTION_DAYS, retentionCutoff } from '@/lib/cleanup/retention';

describe('lib/cleanup/retention', () => {
  it('define la retención de spec §12.1', () => {
    expect(RETENTION_DAYS).toEqual({
      flowWindows: 7,
      hostStats: 7,
      asnStats: 7,
      alerts: 30,
      alertAudit: 90,
      adminAudit: 90,
      agentHealth: 7,
      aiInsights: 15,
      ingestBatches: 2,
      blacklistManaged: 90,
      securityAuthFailures: 7,
      exportLogs: 90,
      chatMessages: 30,
      chatConversations: 30,
      trustAccessLogs: 90,
      securityAlertState: 90,
      dailyTrends: 90,
      siemOutbox: 7,
      alertRuleState: 90,
      anomalyCandidates: 30,
      baselineCommands: 30,
      deviceInventory: 30,
    });
  });

  it('retentionCutoff resta exactamente N días', () => {
    const now = new Date('2026-11-04T03:00:00.000Z');
    const cutoff = retentionCutoff(7, now);
    expect(cutoff.toISOString()).toBe('2026-10-28T03:00:00.000Z');
  });

  it('retentionCutoff(30) cubre la retención de alertas', () => {
    const now = new Date('2026-11-04T03:00:00.000Z');
    const cutoff = retentionCutoff(30, now);
    expect(cutoff.toISOString()).toBe('2026-10-05T03:00:00.000Z');
  });

  it('asn_stats comparte plazo con host_stats (deriva del mismo snapshot)', () => {
    expect(RETENTION_DAYS.asnStats).toBe(RETENTION_DAYS.hostStats);
  });

  it('ot_assets queda fuera de RETENTION_DAYS: poda propia (ADR-0021)', () => {
    expect(Object.keys(RETENTION_DAYS)).not.toContain('otAssets');
    expect(Object.keys(RETENTION_DAYS).filter((key) => /^ot/i.test(key))).toEqual([]);
  });
});
