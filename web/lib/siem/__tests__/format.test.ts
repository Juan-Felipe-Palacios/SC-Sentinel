// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { describe, expect, it } from 'vitest';
import { formatSiemEvent } from '@/lib/siem/format';

describe('formatSiemEvent', () => {
  it('alert.created conserva solo los campos clase B', () => {
    const payload = formatSiemEvent('alert.created', {
      severity: 'high',
      event_type: 'beaconing',
      count: 3,
      window_start: '2026-12-26T10:00:00.000Z',
      device_id: 'dev_1',
      ip: '203.0.113.10',
      host: 'srv-1',
    });
    expect(payload).toEqual({
      type: 'alert.created',
      severity: 'high',
      event_type: 'beaconing',
      count: 3,
      window_start: '2026-12-26T10:00:00.000Z',
    });
  });

  it('alert.resolved conserva solo los campos clase B', () => {
    const payload = formatSiemEvent('alert.resolved', {
      severity: 'critical',
      event_type: 'dns_tunnel',
      resolved_at: '2026-12-26T11:00:00.000Z',
      device_id: 'dev_1',
    });
    expect(payload).toEqual({
      type: 'alert.resolved',
      severity: 'critical',
      event_type: 'dns_tunnel',
      resolved_at: '2026-12-26T11:00:00.000Z',
    });
  });

  it('trust.denied conserva solo los campos clase B', () => {
    const payload = formatSiemEvent('trust.denied', {
      reason: 'unknown_device',
      occurred_at: '2026-12-26T12:00:00.000Z',
      token: 'secret',
    });
    expect(payload).toEqual({
      type: 'trust.denied',
      reason: 'unknown_device',
      occurred_at: '2026-12-26T12:00:00.000Z',
    });
  });

  it('recorta campos largos para mantener el payload en 4 KB con JSON válido', () => {
    const payload = formatSiemEvent('alert.created', {
      severity: 'high',
      event_type: 'x'.repeat(10_000),
      count: 1,
      window_start: '2026-12-26T10:00:00.000Z',
    });
    expect(Buffer.byteLength(JSON.stringify(payload), 'utf8')).toBeLessThanOrEqual(4096);
    expect(JSON.parse(JSON.stringify(payload)).type).toBe('alert.created');
    expect((payload.event_type as string).length).toBeLessThan(10_000);
  });

  it('ingest.rejected conserva solo los campos clase B', () => {
    const payload = formatSiemEvent('ingest.rejected', {
      reason: 'schema_validation',
      status: 400,
      occurred_at: '2026-12-26T13:00:00.000Z',
      ip: '203.0.113.10',
    });
    expect(payload).toEqual({
      type: 'ingest.rejected',
      reason: 'schema_validation',
      status: 400,
      occurred_at: '2026-12-26T13:00:00.000Z',
    });
  });
});
