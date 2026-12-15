// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Alertas de seguridad por webhook (§3, D10): dedup, reformateo por canal,
// reintentos y payload clase B. Sin red ni base.

import { describe, expect, it, vi } from 'vitest';
import {
  AUTH_FAILURE_THRESHOLD,
  SECURITY_ALERT_WEBHOOK_ENV,
  SECURITY_EVENT_POLICY,
  SPOOL_MAX_BYTES,
  SPOOL_OVERFLOW_BYTES,
  WEBHOOK_MAX_BYTES,
  buildSecurityAlertPayload,
  decideSecurityAlert,
  deliverSecurityAlert,
  formatWebhookBody,
  isAllowedWebhookUrl,
  type DeliverDeps,
  type SecurityAlertState,
} from '../security-webhook';

const NOW = Date.parse('2026-12-11T12:00:00Z');
const MIN = 60_000;
const SLACK = 'https://hooks.slack.com/services/T/B/x';
const DISCORD = 'https://discord.com/api/webhooks/1/abc';

function state(overrides: Partial<SecurityAlertState> = {}): SecurityAlertState {
  return {
    event_type: 'auth_failure_burst',
    last_sent_at: new Date(NOW - 5 * MIN).toISOString(),
    incident_open: true,
    ...overrides,
  };
}

function deps(overrides: Partial<DeliverDeps> = {}): DeliverDeps {
  return {
    env: { [SECURITY_ALERT_WEBHOOK_ENV]: SLACK } as unknown as NodeJS.ProcessEnv,
    fetchImpl: vi.fn().mockResolvedValue({ ok: true, status: 200 }),
    now: () => NOW,
    sleep: vi.fn().mockResolvedValue(undefined),
    readState: vi.fn().mockResolvedValue(null),
    saveState: vi.fn().mockResolvedValue(undefined),
    // Resolución pública por defecto: los tests no deben salir a la red.
    lookupHost: vi.fn().mockResolvedValue([{ address: '203.0.113.10' }]),
    ...overrides,
  };
}

describe('decideSecurityAlert · dedup por ventana y reapertura', () => {
  it('envía la primera vez', () => {
    const decision = decideSecurityAlert({ eventType: 'auth_failure_burst', previous: null, now: NOW });

    expect(decision.send).toBe(true);
    expect(decision.reopened).toBe(false);
  });

  it('no repite dentro de la ventana de 15 min', () => {
    const decision = decideSecurityAlert({
      eventType: 'auth_failure_burst',
      previous: state({ last_sent_at: new Date(NOW - 14 * MIN).toISOString() }),
      now: NOW,
    });

    expect(decision.send).toBe(false);
  });

  it('vuelve a enviar pasada la ventana', () => {
    const decision = decideSecurityAlert({
      eventType: 'spool_overflow',
      previous: state({
        event_type: 'spool_overflow',
        last_sent_at: new Date(NOW - 31 * MIN).toISOString(),
      }),
      now: NOW,
    });

    expect(decision.send).toBe(true);
    expect(decision.reopened).toBe(false);
  });

  it('marca reopened cuando el incidente se resolvió y vuelve a ocurrir', () => {
    const decision = decideSecurityAlert({
      eventType: 'spool_overflow',
      previous: state({
        event_type: 'spool_overflow',
        incident_open: false,
        last_sent_at: new Date(NOW - 5 * MIN).toISOString(),
      }),
      now: NOW,
    });

    expect(decision.send).toBe(true);
    expect(decision.reopened).toBe(true);
  });

  it('sin dedup (tamper) siempre envía', () => {
    for (const minutesAgo of [0, 1, 5]) {
      const decision = decideSecurityAlert({
        eventType: 'tamper_or_integrity_failure',
        previous: state({
          event_type: 'tamper_or_integrity_failure',
          last_sent_at: new Date(NOW - minutesAgo * MIN).toISOString(),
        }),
        now: NOW,
      });
      expect(decision.send).toBe(true);
    }
  });

  it('las ventanas coinciden con §3.3', () => {
    expect(SECURITY_EVENT_POLICY.auth_failure_burst.dedupMs).toBe(15 * MIN);
    expect(SECURITY_EVENT_POLICY.device_reenrollment_required.dedupMs).toBe(15 * MIN);
    expect(SECURITY_EVENT_POLICY.spool_overflow.dedupMs).toBe(30 * MIN);
    expect(SECURITY_EVENT_POLICY.cost_threshold_exceeded.dedupMs).toBe(60 * MIN);
    expect(SECURITY_EVENT_POLICY.tamper_or_integrity_failure.dedupMs).toBe(0);
  });
});

describe('buildSecurityAlertPayload · clase B', () => {
  it('no incluye device id, IP, host ni MAC', () => {
    const payload = buildSecurityAlertPayload('spool_overflow', { spool_mb: 450 }, NOW);
    const serialized = JSON.stringify(payload);

    expect(payload.severity).toBe('medium');
    expect(payload.reopened).toBe(false);
    expect(serialized).not.toMatch(/dev_|device_id|host_key|ip_display|mac/i);
  });

  it('usa la severidad de la política', () => {
    expect(buildSecurityAlertPayload('device_reenrollment_required', {}, NOW).severity).toBe('high');
    expect(buildSecurityAlertPayload('leak_detected', {}, NOW).severity).toBe('critical');
  });
});

describe('formatWebhookBody · límites por canal', () => {
  it('Slack: texto hasta 3 000 caracteres', () => {
    const payload = buildSecurityAlertPayload('spool_overflow', { spool_mb: 450 }, NOW);
    const long = { ...payload, text: 'x'.repeat(5_000) };
    const body = JSON.parse(formatWebhookBody(SLACK, long));

    expect(body.blocks[0].text.text.length).toBeLessThanOrEqual(3_000);
    expect(body.text.length).toBeLessThanOrEqual(3_000);
  });

  it('Discord: contenido hasta 1 800 caracteres', () => {
    const payload = buildSecurityAlertPayload('spool_overflow', { spool_mb: 450 }, NOW);
    const long = { ...payload, text: 'x'.repeat(5_000) };
    const body = JSON.parse(formatWebhookBody(DISCORD, long));

    expect(body.content.length).toBeLessThanOrEqual(1_800);
  });

  it('URL propia: payload completo y bajo 4 KB', () => {
    const payload = buildSecurityAlertPayload('auth_failure_burst', { failures_10m: 3 }, NOW);
    const raw = formatWebhookBody('https://hooks.example.com/x', payload);
    const body = JSON.parse(raw);

    expect(Buffer.byteLength(raw, 'utf-8')).toBeLessThanOrEqual(WEBHOOK_MAX_BYTES);
    expect(body.type).toBe('auth_failure_burst');
    expect(body.details.failures_10m).toBe(3);
  });

  it('nunca supera 4 KB aunque el texto sea enorme', () => {
    const payload = buildSecurityAlertPayload('spool_overflow', { spool_mb: 450 }, NOW);
    const raw = formatWebhookBody('https://hooks.example.com/x', { ...payload, text: 'y'.repeat(20_000) });

    expect(Buffer.byteLength(raw, 'utf-8')).toBeLessThanOrEqual(WEBHOOK_MAX_BYTES);
  });
});

describe('deliverSecurityAlert · entrega best-effort', () => {
  it('sin URL configurada no llama a fetch', async () => {
    const d = deps({ env: {} as unknown as NodeJS.ProcessEnv });

    const result = await deliverSecurityAlert('auth_failure_burst', {}, d);

    expect(result.outcome).toBe('not_configured');
    expect(vi.mocked(d.fetchImpl!)).not.toHaveBeenCalled();
  });

  it('una URL bloqueada no dispara la petición', async () => {
    const d = deps({
      env: { [SECURITY_ALERT_WEBHOOK_ENV]: 'http://169.254.169.254/x' } as unknown as NodeJS.ProcessEnv,
    });

    const result = await deliverSecurityAlert('auth_failure_burst', {}, d);

    expect(result.outcome).toBe('blocked');
    expect(vi.mocked(d.fetchImpl!)).not.toHaveBeenCalled();
  });

  it('bloquea un host que resuelve a una dirección privada (SSRF por DNS)', async () => {
    const d = deps({
      env: {
        [SECURITY_ALERT_WEBHOOK_ENV]: 'https://rebind.example.com/x',
      } as unknown as NodeJS.ProcessEnv,
      lookupHost: vi.fn().mockResolvedValue([{ address: '10.0.0.7' }]),
    });

    const result = await deliverSecurityAlert('auth_failure_burst', {}, d);

    expect(result.outcome).toBe('blocked');
    expect(vi.mocked(d.fetchImpl!)).not.toHaveBeenCalled();
  });

  it('envía, no redirige y guarda el estado del incidente', async () => {
    const d = deps();

    const result = await deliverSecurityAlert('spool_overflow', { spool_mb: 450 }, d);

    expect(result.outcome).toBe('sent');
    expect(vi.mocked(d.fetchImpl!)).toHaveBeenCalledTimes(1);
    const [url, init] = vi.mocked(d.fetchImpl!).mock.calls[0]!;
    expect(url).toBe(SLACK);
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('error');
    expect(d.saveState).toHaveBeenCalledWith(
      expect.objectContaining({
        event_type: 'spool_overflow',
        incident_open: true,
        last_sent_at: new Date(NOW).toISOString(),
      })
    );
  });

  it('reintenta con backoff 1 s, 2 s y 4 s y luego sale bien', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockResolvedValueOnce({ ok: false, status: 500 })
      .mockResolvedValueOnce({ ok: true, status: 200 });
    const d = deps({ fetchImpl });

    const result = await deliverSecurityAlert('auth_failure_burst', { failures_10m: 3 }, d);

    expect(result).toMatchObject({ outcome: 'sent', attempts: 3 });
    expect(vi.mocked(d.sleep!).mock.calls.map((call) => call[0])).toEqual([1_000, 2_000]);
  });

  it('agota los reintentos sin marcar el incidente como notificado', async () => {
    const d = deps({ fetchImpl: vi.fn().mockRejectedValue(new Error('reset')) });

    const result = await deliverSecurityAlert('auth_failure_burst', { failures_10m: 3 }, d);

    expect(result).toMatchObject({ outcome: 'failed', attempts: 4 });
    expect(d.saveState).not.toHaveBeenCalled();
    expect(vi.mocked(d.sleep!).mock.calls.map((call) => call[0])).toEqual([1_000, 2_000, 4_000]);
  });

  it('dentro de la ventana no llama a fetch', async () => {
    const d = deps({ readState: vi.fn().mockResolvedValue(state()) });

    const result = await deliverSecurityAlert('auth_failure_burst', {}, d);

    expect(result.outcome).toBe('not_needed');
    expect(vi.mocked(d.fetchImpl!)).not.toHaveBeenCalled();
  });
});

describe('guardas de URL y umbrales', () => {
  it('reutiliza las guardas de §8.3', () => {
    expect(isAllowedWebhookUrl(SLACK)).toBe(true);
    expect(isAllowedWebhookUrl('http://hooks.example.com/x')).toBe(false);
    expect(isAllowedWebhookUrl('https://127.0.0.1/x')).toBe(false);
    expect(isAllowedWebhookUrl('https://user:pass@hooks.example.com/x')).toBe(false);
  });

  it('spool_overflow se dispara al 80 % de 500 MB', () => {
    expect(SPOOL_OVERFLOW_BYTES).toBe(SPOOL_MAX_BYTES * 0.8);
    expect(SPOOL_OVERFLOW_BYTES).toBe(419_430_400);
    expect(AUTH_FAILURE_THRESHOLD).toBe(3);
  });
});
