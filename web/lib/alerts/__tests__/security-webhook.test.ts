// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Alertas de seguridad por webhook (§3, D10): dedup, reformateo por canal,
// reintentos y payload clase B. Sin red ni base.

import { describe, expect, it, vi } from 'vitest';
import {
  AUTH_FAILURE_THRESHOLD,
  SECURITY_ALERT_CHANNEL_ENV,
  SECURITY_ALERT_CHANNELS,
  SECURITY_ALERT_TEAMS_WEBHOOK_ENV,
  SECURITY_ALERT_WEBHOOK_ENV,
  SECURITY_EVENT_POLICY,
  SPOOL_MAX_BYTES,
  SPOOL_OVERFLOW_BYTES,
  WEBHOOK_MAX_BYTES,
  buildSecurityAlertPayload,
  channelOf,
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
const TEAMS =
  'https://prod-00.westus.logic.azure.com/workflows/abc/triggers/manual/paths/invoke?api-version=2022-05-01';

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

function twoChannelEnv(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    [SECURITY_ALERT_WEBHOOK_ENV]: SLACK,
    [SECURITY_ALERT_TEAMS_WEBHOOK_ENV]: TEAMS,
    FEATURE_TEAMS: '1',
    ...extra,
  } as unknown as NodeJS.ProcessEnv;
}

describe('Fase 3 · canales simultáneos y formato por URL', () => {
  it('enum SECURITY_ALERT_CHANNEL y detección por host', () => {
    expect(SECURITY_ALERT_CHANNELS).toEqual(['auto', 'slack', 'discord', 'teams', 'generic']);
    expect(channelOf(SLACK)).toBe('slack');
    expect(channelOf(DISCORD)).toBe('discord');
    expect(channelOf(TEAMS)).toBe('teams');
    expect(channelOf('https://hooks.example.com/x')).toBe('generic');
    expect(channelOf('https://hooks.example.com/x', 'slack')).toBe('slack');
    expect(channelOf('https://hooks.example.com/x', 'discord')).toBe('discord');
    expect(channelOf('https://hooks.example.com/x', 'generic')).toBe('generic');
    expect(channelOf('https://hooks.example.com/x', 'teams')).toBe('teams');
    // Un host de Teams siempre recibe Adaptive Card, incluso con override.
    expect(channelOf(TEAMS, 'slack')).toBe('teams');
  });

  it('aplica el override a cada valor de SECURITY_ALERT_CHANNEL', () => {
    const payload = buildSecurityAlertPayload('spool_overflow', { spool_mb: 450 }, NOW);
    const url = 'https://hooks.example.com/x';
    expect(JSON.parse(formatWebhookBody(url, payload, 'auto')).type).toBe('spool_overflow');
    expect(JSON.parse(formatWebhookBody(url, payload, 'generic')).type).toBe('spool_overflow');
    expect(JSON.parse(formatWebhookBody(url, payload, 'slack')).blocks).toBeTruthy();
    expect(JSON.parse(formatWebhookBody(url, payload, 'discord')).content).toBeTruthy();
    expect(JSON.parse(formatWebhookBody(url, payload, 'teams')).attachments[0].content.type).toBe(
      'AdaptiveCard'
    );
    // Un override explícito reemplaza el formateador de un host reconocido (excepto Teams).
    expect(JSON.parse(formatWebhookBody(SLACK, payload, 'discord')).content).toBeTruthy();
  });

  it('Teams: Adaptive Card exacta, JSON parseable y recorte a 4 KB', () => {
    const payload = buildSecurityAlertPayload('leak_detected', { accesses_24h: 4 }, NOW);
    const raw = formatWebhookBody(TEAMS, payload);
    const body = JSON.parse(raw);

    expect(Buffer.byteLength(raw, 'utf-8')).toBeLessThanOrEqual(WEBHOOK_MAX_BYTES);
    expect(body.type).toBe('message');
    expect(body.attachments).toHaveLength(1);
    expect(body.attachments[0].contentType).toBe('application/vnd.microsoft.card.adaptive');
    const card = body.attachments[0].content;
    expect(card.$schema).toBe('https://adaptivecards.io/schemas/adaptive-card.json');
    expect(card.type).toBe('AdaptiveCard');
    expect(card.version).toBe('1.4');
    expect(card.body[0]).toMatchObject({ type: 'TextBlock', weight: 'Bolder' });
    expect(card.body[1].type).toBe('FactSet');
    expect(card.body[1].facts.map((fact: { title: string }) => fact.title)).toEqual([
      'Tipo',
      'Severidad',
      'Detalle',
      'Enviado',
    ]);
    expect(card.body[1].facts[0].value).toBe('leak_detected');
    expect(card.body[1].facts[1].value).toBe('critical');
    expect(JSON.stringify(body)).not.toMatch(/dev_|device_id|host_key|ip_display|mac/i);

    const hugeRaw = formatWebhookBody(TEAMS, { ...payload, text: 'z'.repeat(20_000) });
    const huge = JSON.parse(hugeRaw);
    expect(Buffer.byteLength(hugeRaw, 'utf-8')).toBeLessThanOrEqual(WEBHOOK_MAX_BYTES);
    expect(huge.attachments[0].content.type).toBe('AdaptiveCard');
    expect(huge.attachments[0].content.body[1].facts[2].value.length).toBeLessThan(20_000);
  });

  it('entrega a Slack y Teams en simultáneo y guarda estado por canal', async () => {
    const d = deps({ env: twoChannelEnv() });

    const result = await deliverSecurityAlert('spool_overflow', { spool_mb: 450 }, d);

    expect(result.outcome).toBe('sent');
    expect(vi.mocked(d.fetchImpl!)).toHaveBeenCalledTimes(2);
    const calls = vi.mocked(d.fetchImpl!).mock.calls;
    expect(calls.map((call) => call[0])).toEqual([SLACK, TEAMS]);
    expect(JSON.parse(String(calls[0]![1]?.body)).blocks).toBeTruthy();
    expect(JSON.parse(String(calls[1]![1]?.body)).attachments[0].content.type).toBe('AdaptiveCard');
    const saved = vi.mocked(d.saveState!).mock.calls[0]![0];
    expect(saved).toMatchObject({
      event_type: 'spool_overflow',
      device_id: 'global',
      incident_open: true,
      channels: {
        slack: { status: 'sent', attempts: 1, last_error: null },
        teams: { status: 'sent', attempts: 1, last_error: null },
      },
    });
    expect(saved.channels?.slack?.last_sent_at).toBe(new Date(NOW).toISOString());
  });

  it('un canal caído no bloquea al otro ni a la alerta local', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === TEAMS) throw new Error('teams down');
      return { ok: true, status: 200 };
    });
    const d = deps({ env: twoChannelEnv(), fetchImpl: fetchImpl as unknown as typeof fetch });

    const result = await deliverSecurityAlert('spool_overflow', { spool_mb: 450 }, d);

    expect(result.outcome).toBe('sent');
    expect((result.channels ?? []).find((c) => c.channel === 'slack')).toMatchObject({
      outcome: 'sent',
      attempts: 1,
    });
    expect(result.channels?.find((c) => c.channel === 'teams')).toMatchObject({
      outcome: 'failed',
      attempts: 4,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(5);
    expect(vi.mocked(d.sleep!).mock.calls.map((call) => call[0])).toEqual([1_000, 2_000, 4_000]);
    const saved = vi.mocked(d.saveState!).mock.calls[0]![0];
    expect(saved.channels?.slack?.status).toBe('sent');
    expect(saved.channels?.teams).toMatchObject({
      status: 'failed',
      attempts: 4,
      last_error: 'request_failed',
    });
  });

  it('deduplica por canal: no reenvía el que ya salió y reintenta el fallido', async () => {
    const previous = state({
      channels: {
        slack: {
          status: 'sent',
          attempts: 1,
          last_error: null,
          last_sent_at: new Date(NOW - 2 * MIN).toISOString(),
        },
        teams: {
          status: 'failed',
          attempts: 4,
          last_error: 'request_failed',
          last_sent_at: new Date(NOW - 2 * MIN).toISOString(),
        },
      },
    });
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === SLACK) throw new Error('no debería reenviar Slack');
      return { ok: true, status: 200 };
    });
    const d = deps({
      env: twoChannelEnv(),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      readState: vi.fn().mockResolvedValue(previous),
    });

    const result = await deliverSecurityAlert('auth_failure_burst', { failures_10m: 3 }, d);

    expect(result.outcome).toBe('sent');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(TEAMS);
    const saved = vi.mocked(d.saveState!).mock.calls[0]![0];
    expect(saved.channels?.slack?.status).toBe('sent');
    expect(saved.channels?.teams?.status).toBe('sent');
  });

  it('SSRF independiente: un destino bloqueado no impide el otro', async () => {
    const lookupHost = vi.fn(async (host: string) =>
      host.includes('logic.azure.com') ? [{ address: '10.0.0.9' }] : [{ address: '203.0.113.10' }]
    );
    const d = deps({ env: twoChannelEnv(), lookupHost });

    const result = await deliverSecurityAlert('auth_failure_burst', { failures_10m: 3 }, d);

    expect(result.outcome).toBe('sent');
    expect(vi.mocked(d.fetchImpl!)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(d.fetchImpl!).mock.calls[0]?.[0]).toBe(SLACK);
    const saved = vi.mocked(d.saveState!).mock.calls[0]![0];
    expect(saved.channels?.teams).toMatchObject({ status: 'failed', attempts: 0, last_error: 'blocked' });
  });

  it('propaga deviceId al estado cuando FEATURE_TEAMS está encendida', async () => {
    const d = deps({ env: twoChannelEnv() });

    await deliverSecurityAlert('spool_overflow', {}, d, 'dev_123');

    expect(d.readState).toHaveBeenCalledWith('spool_overflow', 'dev_123');
    const saved = vi.mocked(d.saveState!).mock.calls[0]![0];
    expect(saved.device_id).toBe('dev_123');
    expect(vi.mocked(d.saveState!).mock.calls[0]![1]).toBe('dev_123');
  });

  it('con FEATURE_TEAMS apagada conserva el canal único y estado global', async () => {
    const env = {
      [SECURITY_ALERT_WEBHOOK_ENV]: SLACK,
      [SECURITY_ALERT_TEAMS_WEBHOOK_ENV]: TEAMS,
    } as unknown as NodeJS.ProcessEnv;
    const d = deps({ env });

    const result = await deliverSecurityAlert('spool_overflow', { spool_mb: 450 }, d, 'dev_123');

    expect(result.outcome).toBe('sent');
    expect(vi.mocked(d.fetchImpl!)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(d.fetchImpl!).mock.calls[0]?.[0]).toBe(SLACK);
    expect(d.readState).toHaveBeenCalledWith('spool_overflow', 'global');
    const saved = vi.mocked(d.saveState!).mock.calls[0]![0];
    expect(saved.device_id).toBe('global');
    expect(Object.keys(saved.channels ?? {})).toEqual(['slack']);
  });

  it('con FEATURE_TEAMS apagada y solo Teams configurado no envía', async () => {
    const d = deps({
      env: { [SECURITY_ALERT_TEAMS_WEBHOOK_ENV]: TEAMS, [SECURITY_ALERT_CHANNEL_ENV]: 'teams' } as unknown as NodeJS.ProcessEnv,
    });

    const result = await deliverSecurityAlert('auth_failure_burst', {}, d);

    expect(result.outcome).toBe('not_configured');
    expect(vi.mocked(d.fetchImpl!)).not.toHaveBeenCalled();
  });

  it('no colisiona la clave teams si la URL legacy también es de Teams', async () => {
    const legacyTeams =
      'https://prod-01.westus.logic.azure.com/workflows/legacy/triggers/manual/paths/invoke?api-version=2022-05-01';
    const d = deps({
      env: {
        [SECURITY_ALERT_WEBHOOK_ENV]: legacyTeams,
        [SECURITY_ALERT_TEAMS_WEBHOOK_ENV]: TEAMS,
        FEATURE_TEAMS: '1',
      } as unknown as NodeJS.ProcessEnv,
    });

    const result = await deliverSecurityAlert('spool_overflow', { spool_mb: 450 }, d);

    expect(result.outcome).toBe('sent');
    expect(vi.mocked(d.fetchImpl!)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(d.fetchImpl!).mock.calls.map((call) => call[0])).toEqual([legacyTeams, TEAMS]);
    expect((result.channels ?? []).map((c) => c.channel)).toEqual(['teams_legacy', 'teams']);
    const saved = vi.mocked(d.saveState!).mock.calls[0]![0];
    expect(saved.channels?.teams_legacy?.status).toBe('sent');
    expect(saved.channels?.teams?.status).toBe('sent');
  });
});
