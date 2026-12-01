// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Webhook de silencio del ingest: decisión por episodio, guardas de URL y envío.
// Sin red ni base: la persistencia se prueba en ingest-watch.integration.test.ts.

import { describe, expect, it, vi } from 'vitest';
import { ingestFreshness } from '../ingest-freshness';
import {
  INGEST_ALERT_WEBHOOK_ENV,
  decideWatch,
  isAllowedWebhookUrl,
  runIngestWatch,
  type WatchDeps,
  type WatchHealth,
  type WatchState,
} from '../ingest-watch';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const CADENCE = 15 * 60_000;
const MIN = 60_000;

function stale(recordedAt: string | null, now: number = NOW) {
  return ingestFreshness(recordedAt, CADENCE, now);
}

function ago(ms: number): string {
  return new Date(NOW - ms).toISOString();
}

function state(overrides: Partial<WatchState> = {}): WatchState {
  return {
    level: 'ok',
    episode_started_at: null,
    notified_level: null,
    notified_at: null,
    last_recorded_at: null,
    ...overrides,
  };
}

function health(overrides: Partial<WatchHealth> = {}): WatchHealth {
  return {
    recorded_at: ago(100 * MIN),
    ingest_cadence_ms: CADENCE,
    enrolled_at: ago(30 * 24 * 60 * MIN),
    last_seen_at: ago(100 * MIN),
    ...overrides,
  };
}

function deps(overrides: Partial<WatchDeps> = {}): WatchDeps {
  return {
    health: vi.fn().mockResolvedValue(health()),
    state: vi.fn().mockResolvedValue(null),
    saveState: vi.fn().mockResolvedValue(undefined),
    now: () => NOW,
    env: { [INGEST_ALERT_WEBHOOK_ENV]: 'https://hooks.example.com/sentinel' } as unknown as NodeJS.ProcessEnv,
    fetchImpl: vi.fn().mockResolvedValue({ ok: true, status: 200 }),
    ...overrides,
  };
}

function sentBody(fetchImpl: typeof fetch): Record<string, unknown> {
  const calls = vi.mocked(fetchImpl).mock.calls;
  return JSON.parse(String(calls[calls.length - 1]?.[1]?.body ?? '{}'));
}

describe('decideWatch · un aviso por episodio', () => {
  it('avisa al entrar en atrasado sin estado previo e inicia el episodio', () => {
    const decision = decideWatch({
      freshness: stale(ago(40 * MIN)),
      recordedAt: ago(40 * MIN),
      previous: null,
      now: NOW,
    });

    expect(decision.notify).toBe(true);
    expect(decision.reason).toBe('first');
    expect(decision.state.level).toBe('atrasado');
    expect(decision.state.episode_started_at).toBe(new Date(NOW).toISOString());
  });

  it('no marca el aviso: eso lo hace el envío, no la decisión', () => {
    const decision = decideWatch({
      freshness: stale(ago(40 * MIN)),
      recordedAt: ago(40 * MIN),
      previous: null,
      now: NOW,
    });

    expect(decision.notify).toBe(true);
    expect(decision.state.notified_level).toBeNull();
    expect(decision.state.notified_at).toBeNull();
  });

  it('no repite el aviso si el nivel no cambió', () => {
    const previous = state({
      level: 'caido',
      episode_started_at: ago(2 * 60 * MIN),
      notified_level: 'caido',
      notified_at: ago(30 * MIN),
    });

    const decision = decideWatch({
      freshness: stale(ago(120 * MIN)),
      recordedAt: ago(120 * MIN),
      previous,
      now: NOW,
    });

    expect(decision.notify).toBe(false);
    expect(decision.reason).toBe('duplicate');
    expect(decision.state.episode_started_at).toBe(previous.episode_started_at);
    expect(decision.state.notified_at).toBe(previous.notified_at);
  });

  it('avisa de nuevo al escalar de atrasado a caído, dentro del mismo episodio', () => {
    const startedAt = ago(50 * MIN);
    const previous = state({
      level: 'atrasado',
      episode_started_at: startedAt,
      notified_level: 'atrasado',
      notified_at: startedAt,
    });

    const decision = decideWatch({
      freshness: stale(ago(150 * MIN)),
      recordedAt: ago(150 * MIN),
      previous,
      now: NOW,
    });

    expect(decision.notify).toBe(true);
    expect(decision.reason).toBe('escalated');
    expect(decision.state.level).toBe('caido');
    expect(decision.state.episode_started_at).toBe(startedAt);
  });

  it('cierra el episodio al recuperarse, sin avisar de la recuperación', () => {
    const previous = state({
      level: 'caido',
      episode_started_at: ago(3 * 60 * MIN),
      notified_level: 'caido',
      notified_at: ago(2 * 60 * MIN),
    });

    const decision = decideWatch({
      freshness: stale(ago(1 * MIN)),
      recordedAt: ago(1 * MIN),
      previous,
      now: NOW,
    });

    expect(decision.notify).toBe(false);
    expect(decision.reason).toBe('recovered');
    expect(decision.state).toEqual(state({ level: 'ok', last_recorded_at: ago(1 * MIN) }));
  });

  it('sin reportes y sin ancla de enrolamiento no hay episodio ni aviso', () => {
    const decision = decideWatch({
      freshness: stale(null),
      recordedAt: null,
      previous: state({ level: 'caido', notified_level: 'caido' }),
      now: NOW,
    });

    expect(decision.notify).toBe(false);
    expect(decision.reason).toBe('no_data');
    expect(decision.state).toEqual(state({ level: 'unknown' }));
  });
});

describe('isAllowedWebhookUrl · guardas de §8.3', () => {
  it('acepta HTTPS público', () => {
    expect(isAllowedWebhookUrl('https://hooks.slack.com/services/T/B/x')).toBe(true);
    expect(isAllowedWebhookUrl('https://discord.com/api/webhooks/1/abc')).toBe(true);
  });

  it('rechaza HTTP sin TLS', () => {
    expect(isAllowedWebhookUrl('http://hooks.example.com/x')).toBe(false);
  });

  it('rechaza loopback, privadas y link-local', () => {
    expect(isAllowedWebhookUrl('https://localhost/x')).toBe(false);
    expect(isAllowedWebhookUrl('https://api.localhost/x')).toBe(false);
    expect(isAllowedWebhookUrl('https://127.0.0.1/x')).toBe(false);
    expect(isAllowedWebhookUrl('https://10.0.0.5/x')).toBe(false);
    expect(isAllowedWebhookUrl('https://172.16.4.2/x')).toBe(false);
    expect(isAllowedWebhookUrl('https://192.168.1.10/x')).toBe(false);
    expect(isAllowedWebhookUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isAllowedWebhookUrl('https://100.64.0.1/x')).toBe(false);
    expect(isAllowedWebhookUrl('https://[::1]/x')).toBe(false);
    expect(isAllowedWebhookUrl('https://[fd00::1]/x')).toBe(false);
    expect(isAllowedWebhookUrl('https://[fe80::1]/x')).toBe(false);
  });

  it('rechaza credenciales embebidas y esquemas que no son URL', () => {
    expect(isAllowedWebhookUrl('https://user:pass@hooks.example.com/x')).toBe(false);
    expect(isAllowedWebhookUrl('hooks.example.com/x')).toBe(false);
    expect(isAllowedWebhookUrl('file:///etc/passwd')).toBe(false);
  });
});

describe('runIngestWatch · envío best-effort', () => {
  it('manda un único POST con el nivel y el atraso, sin identificar el dispositivo', async () => {
    const d = deps();

    const result = await runIngestWatch('dev_h', d);

    expect(result.level).toBe('caido');
    expect(result.webhook).toBe('sent');
    const fetchMock = vi.mocked(d.fetchImpl!);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://hooks.example.com/sentinel');
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('error');
    const body = JSON.parse(String(init?.body ?? '{}'));
    expect(body.type).toBe('ingest_silence');
    expect(body.level).toBe('caido');
    expect(body.never_reported).toBe(false);
    expect(body.lag_minutes).toBe(100);
    expect(body.cadence_minutes).toBe(15);
    expect(String(body.text)).toContain('caído');
    expect(JSON.stringify(body)).not.toContain('dev_h');
    expect(d.saveState).toHaveBeenCalledWith(
      'dev_h',
      expect.objectContaining({ level: 'caido', notified_level: 'caido' })
    );
  });

  it('sin URL configurada no llama a fetch y deja el aviso pendiente', async () => {
    const d = deps({ env: {} as unknown as NodeJS.ProcessEnv });

    const result = await runIngestWatch('dev_h', d);

    expect(result.webhook).toBe('not_configured');
    expect(vi.mocked(d.fetchImpl!)).not.toHaveBeenCalled();
    expect(d.saveState).toHaveBeenCalledWith(
      'dev_h',
      expect.objectContaining({ level: 'caido', notified_level: null })
    );
  });

  it('una URL bloqueada por las guardas no dispara la petición', async () => {
    const d = deps({
      env: { [INGEST_ALERT_WEBHOOK_ENV]: 'http://169.254.169.254/x' } as unknown as NodeJS.ProcessEnv,
    });

    const result = await runIngestWatch('dev_h', d);

    expect(result.webhook).toBe('blocked');
    expect(vi.mocked(d.fetchImpl!)).not.toHaveBeenCalled();
  });

  it('un fallo del webhook no marca el episodio como notificado', async () => {
    const d = deps({ fetchImpl: vi.fn().mockRejectedValue(new Error('reset')) });

    const result = await runIngestWatch('dev_h', d);

    expect(result.webhook).toBe('failed');
    expect(d.saveState).toHaveBeenCalledWith(
      'dev_h',
      expect.objectContaining({ level: 'caido', notified_level: null })
    );
  });

  it('con el episodio ya avisado no vuelve a llamar al webhook', async () => {
    const previous = state({
      level: 'caido',
      episode_started_at: ago(3 * 60 * MIN),
      notified_level: 'caido',
      notified_at: ago(60 * MIN),
    });
    const d = deps({ state: vi.fn().mockResolvedValue(previous) });

    const result = await runIngestWatch('dev_h', d);

    expect(result.webhook).toBe('not_needed');
    expect(vi.mocked(d.fetchImpl!)).not.toHaveBeenCalled();
    expect(d.saveState).toHaveBeenCalledWith('dev_h', expect.objectContaining({ level: 'caido' }));
  });
});

describe('runIngestWatch · device enrolado que nunca reportó', () => {
  function neverReported(enrolledAgoMs: number, lastSeenAgoMs: number | null = null) {
    return {
      health: vi.fn().mockResolvedValue(
        health({
          recorded_at: null,
          ingest_cadence_ms: null,
          enrolled_at: ago(enrolledAgoMs),
          last_seen_at: lastSeenAgoMs === null ? null : ago(lastSeenAgoMs),
        })
      ),
    } satisfies Partial<WatchDeps>;
  }

  it('avisa cuando el enrolamiento supera el umbral sin ningún reporte', async () => {
    const d = deps(neverReported(40 * MIN));

    const result = await runIngestWatch('dev_h', d);

    expect(result.level).toBe('atrasado');
    expect(result.neverReported).toBe(true);
    expect(result.webhook).toBe('sent');
    const body = sentBody(d.fetchImpl!);
    expect(body.never_reported).toBe(true);
    expect(body.recorded_at).toBeNull();
    expect(body.lag_minutes).toBe(40);
    expect(String(body.text)).toContain('nunca reportó');
    expect(JSON.stringify(body)).not.toContain('dev_h');
  });

  it('respeta el umbral de gracia de un enrolamiento reciente', async () => {
    const d = deps(neverReported(5 * MIN));

    const result = await runIngestWatch('dev_h', d);

    expect(result.level).toBe('ok');
    expect(result.webhook).toBe('not_needed');
    expect(vi.mocked(d.fetchImpl!)).not.toHaveBeenCalled();
  });

  it('escala a caído en el primer chequeo si el enrolamiento es viejo', async () => {
    const d = deps(neverReported(3 * 60 * MIN));

    const result = await runIngestWatch('dev_h', d);

    expect(result.level).toBe('caido');
    expect(result.webhook).toBe('sent');
    expect(sentBody(d.fetchImpl!).level).toBe('caido');
  });

  it('usa last_seen_at cuando la retención borró agent_health', async () => {
    const d = deps(neverReported(30 * 24 * 60 * MIN, 10 * 24 * 60 * MIN));

    const result = await runIngestWatch('dev_h', d);

    expect(result.level).toBe('caido');
    expect(result.neverReported).toBe(false);
    const body = sentBody(d.fetchImpl!);
    expect(body.never_reported).toBe(false);
    expect(body.lag_minutes).toBe(10 * 24 * 60);
  });
});
