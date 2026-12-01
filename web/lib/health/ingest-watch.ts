// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Webhook de silencio del ingest: si el agente deja de reportar, avisa al webhook
// configurado en `INGEST_ALERT_WEBHOOK_URL` una sola vez por episodio.
//
// El umbral no es una constante: sale de la cadencia observada del device
// (`ingest_cadence_ms`, mediana de los huecos entre `agent_health.recorded_at`).
// Niveles: `atrasado` a partir de 2 syncs perdidos, `caido` a partir de 6.
//
// El atraso se mide desde el último dato disponible: `recorded_at` del último
// reporte → `devices.last_seen_at` (sobrevive a la retención de 7 días) →
// `devices.enrolled_at`. Ese último escalón cubre el device que se enroló y
// nunca reportó: sin ancla no hay forma de saber que faltan datos y el silencio
// quedaba invisible justo en el caso más grave (instalación que nunca arrancó).
// Con el enrolamiento reciente manda el umbral de gracia normal.
//
// Deduplicación por episodio: el estado vive en `ingest_watch_state` (una fila
// por device). Se avisa al entrar en `atrasado` y al escalar a `caido`; el mismo
// nivel no repite el POST. Al volver a `ok` el episodio se cierra, así que un
// silencio nuevo vuelve a avisar. No se avisa la recuperación.
//
// §8.3: la URL es un secreto, solo HTTPS, sin loopback/privadas/link-local, sin
// redirecciones y con timeout acotado. El payload es clase B: no lleva IP,
// host, MAC ni el identificador del device.
// Best-effort: un fallo del webhook nunca rompe el cron que lo invoca.

import { sql } from 'drizzle-orm';
import { defaultQueryDb, isoOrNull, queryRows, type QueryDb } from '@/lib/query/db-rows';
import { queryHealth } from '@/lib/query/health';
import { ingestFreshness, type IngestFreshness, type IngestFreshnessLevel } from './ingest-freshness';

export const INGEST_ALERT_WEBHOOK_ENV = 'INGEST_ALERT_WEBHOOK_URL';
/** Un webhook colgado no debe consumir el maxDuration del cron. */
export const WEBHOOK_TIMEOUT_MS = 5_000;

export type WatchLevel = IngestFreshnessLevel;
export type WatchReason = 'first' | 'escalated' | 'duplicate' | 'recovered' | 'no_data';
export type WebhookOutcome = 'sent' | 'not_configured' | 'blocked' | 'failed' | 'not_needed';

export interface WatchState {
  level: WatchLevel;
  episode_started_at: string | null;
  notified_level: WatchLevel | null;
  notified_at: string | null;
  last_recorded_at: string | null;
}

export interface WatchDecision {
  /** Nivel y episodio siguientes; `notified_*` se conserva hasta que el envío salga. */
  state: WatchState;
  notify: boolean;
  reason: WatchReason;
}

export interface WatchHealth {
  recorded_at: string | null;
  ingest_cadence_ms: number | null;
  /** Enrolamiento: ancla cuando el device todavía no reportó. */
  enrolled_at: string | null;
  /** Último ingest aceptado; sigue ahí cuando la retención borró `agent_health`. */
  last_seen_at: string | null;
}

export interface WatchDeps {
  health: (deviceId: string) => Promise<WatchHealth>;
  state: (deviceId: string) => Promise<WatchState | null>;
  saveState: (deviceId: string, state: WatchState) => Promise<void>;
  now?: () => number;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

export interface WatchResult {
  level: WatchLevel;
  reason: WatchReason;
  webhook: WebhookOutcome;
  neverReported: boolean;
  lagMs: number | null;
  cadenceMs: number;
}

const LEVEL_RANK: Record<WatchLevel, number> = { unknown: -1, ok: 0, atrasado: 1, caido: 2 };

function blankState(level: WatchLevel, recordedAt: string | null = null): WatchState {
  return {
    level,
    episode_started_at: null,
    notified_level: null,
    notified_at: null,
    last_recorded_at: recordedAt,
  };
}

/**
 * Decide el estado siguiente y si corresponde avisar. Puro: sin base ni red.
 * Los niveles de un mismo episodio solo avisan al subir (atrasado → caido);
 * repetir el nivel o bajar no genera un POST nuevo. No marca `notified_*`: eso
 * lo hace `runIngestWatch` recién cuando el aviso salió, así un fallo reintenta.
 */
export function decideWatch(args: {
  freshness: IngestFreshness;
  recordedAt: string | null;
  previous: WatchState | null;
  now: number;
}): WatchDecision {
  const { freshness, recordedAt, previous, now } = args;

  if (freshness.level === 'unknown') {
    return { state: blankState('unknown'), notify: false, reason: 'no_data' };
  }
  if (freshness.level === 'ok') {
    return { state: blankState('ok', recordedAt), notify: false, reason: 'recovered' };
  }

  const notified = previous?.notified_level ?? null;
  const escalate = notified === null || LEVEL_RANK[freshness.level] > LEVEL_RANK[notified];

  return {
    state: {
      level: freshness.level,
      episode_started_at: previous?.episode_started_at ?? new Date(now).toISOString(),
      notified_level: notified,
      notified_at: previous?.notified_at ?? null,
      last_recorded_at: recordedAt,
    },
    notify: escalate,
    reason: escalate ? (notified === null ? 'first' : 'escalated') : 'duplicate',
  };
}

function isBlockedIPv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  if (octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) return false;
  const [a, b] = octets as [number, number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

function isBlockedIPv6(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (!bare.includes(':')) return false;
  if (bare === '::1' || bare === '::') return true;
  // fc00::/7 (unique local) y fe80::/10 (link-local).
  if (/^f[cd][0-9a-f]{0,2}:/.test(bare)) return true;
  if (/^fe[89ab][0-9a-f]?:/.test(bare)) return true;
  // IPv4 mapeada (::ffff:127.0.0.1).
  const mapped = bare.match(/::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  return mapped ? isBlockedIPv4(mapped[1]!) : false;
}

/**
 * Guardas de §8.3 para la URL del webhook. Rechaza lo que no puede ser un
 * destino público legítimo; no resuelve DNS (el host tiene que ser un nombre
 * público o una IP pública literal).
 */
export function isAllowedWebhookUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;

  const host = url.hostname.toLowerCase();
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return false;

  const bare = host.replace(/^\[|\]$/g, '');
  if (bare.includes(':')) return !isBlockedIPv6(host);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(bare)) return !isBlockedIPv4(bare);
  return true;
}

function minutes(ms: number): number {
  return Math.round(ms / 60_000);
}

const LEVEL_LABEL: Record<WatchLevel, string> = {
  unknown: 'sin datos',
  ok: 'al día',
  atrasado: 'atrasado',
  caido: 'caído',
};

function buildPayload(
  freshness: IngestFreshness,
  recordedAt: string | null,
  neverReported: boolean
) {
  const lagMinutes = freshness.lagMs === null ? null : minutes(freshness.lagMs);
  const cadenceMinutes = minutes(freshness.cadenceMs);
  const threshold = freshness.level === 'caido' ? freshness.downAfterMs : freshness.warnAfterMs;
  const text = neverReported
    ? `Ingest ${LEVEL_LABEL[freshness.level]}: el agente nunca reportó desde el enrolamiento ` +
      `(hace ${lagMinutes ?? '?'} min, aviso a los ${minutes(threshold)} min).`
    : `Ingest ${LEVEL_LABEL[freshness.level]}: el último reporte fue hace ${lagMinutes ?? '?'} min ` +
      `(cadencia ${cadenceMinutes} min, aviso a los ${minutes(threshold)} min).`;

  return {
    type: 'ingest_silence',
    level: freshness.level,
    text,
    never_reported: neverReported,
    lag_minutes: lagMinutes,
    cadence_minutes: cadenceMinutes,
    warn_after_minutes: minutes(freshness.warnAfterMs),
    down_after_minutes: minutes(freshness.downAfterMs),
    recorded_at: recordedAt,
  };
}

/** Un intento por chequeo: el cron de 15 min ya es el reintento siguiente. */
async function postWebhook(
  url: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch
): Promise<boolean> {
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function deliverAlert(
  env: NodeJS.ProcessEnv,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch
): Promise<WebhookOutcome> {
  const url = (env[INGEST_ALERT_WEBHOOK_ENV] ?? '').trim();
  if (!url) return 'not_configured';
  if (!isAllowedWebhookUrl(url)) return 'blocked';
  return (await postWebhook(url, payload, fetchImpl)) ? 'sent' : 'failed';
}

/** Lee el estado guardado del device; null si nunca se chequeó. */
export async function readWatchState(
  deviceId: string,
  database: QueryDb = defaultQueryDb
): Promise<WatchState | null> {
  const rows = await queryRows<{
    level: string;
    episode_started_at: Date | string | null;
    notified_level: string | null;
    notified_at: Date | string | null;
    last_recorded_at: Date | string | null;
  }>(
    database,
    sql`SELECT level, episode_started_at, notified_level, notified_at, last_recorded_at
        FROM ingest_watch_state
        WHERE device_id = ${deviceId}
        LIMIT 1`
  );
  const row = rows[0];
  if (!row) return null;
  return {
    level: row.level as WatchLevel,
    episode_started_at: isoOrNull(row.episode_started_at),
    notified_level: (row.notified_level as WatchLevel | null) ?? null,
    notified_at: isoOrNull(row.notified_at),
    last_recorded_at: isoOrNull(row.last_recorded_at),
  };
}

/** Upsert idempotente: una sola fila por device. */
export async function saveWatchState(
  deviceId: string,
  state: WatchState,
  database: QueryDb = defaultQueryDb
): Promise<void> {
  await database.execute(
    sql`INSERT INTO ingest_watch_state (
          device_id, level, episode_started_at, notified_level, notified_at, last_recorded_at, updated_at
        )
        VALUES (
          ${deviceId}, ${state.level}, ${state.episode_started_at}, ${state.notified_level},
          ${state.notified_at}, ${state.last_recorded_at}, now()
        )
        ON CONFLICT (device_id) DO UPDATE SET
          level = EXCLUDED.level,
          episode_started_at = EXCLUDED.episode_started_at,
          notified_level = EXCLUDED.notified_level,
          notified_at = EXCLUDED.notified_at,
          last_recorded_at = EXCLUDED.last_recorded_at,
          updated_at = now()`
  );
}

/** Anclas de silencio que no viven en `agent_health`. */
async function readDeviceSince(
  deviceId: string,
  database: QueryDb
): Promise<Pick<WatchHealth, 'enrolled_at' | 'last_seen_at'>> {
  const rows = await queryRows<{ enrolled_at: Date | string | null; last_seen_at: Date | string | null }>(
    database,
    sql`SELECT enrolled_at, last_seen_at FROM devices WHERE id = ${deviceId} LIMIT 1`
  );
  return {
    enrolled_at: isoOrNull(rows[0]?.enrolled_at),
    last_seen_at: isoOrNull(rows[0]?.last_seen_at),
  };
}

/** Dependencias reales (queryHealth + anclas del device + tabla de estado). */
export function dbWatchDeps(
  database: QueryDb = defaultQueryDb,
  overrides: Partial<WatchDeps> = {}
): WatchDeps {
  return {
    health: async (deviceId) => {
      const [metric, device] = await Promise.all([
        queryHealth(deviceId, database),
        readDeviceSince(deviceId, database),
      ]);
      return {
        recorded_at: metric.recorded_at,
        ingest_cadence_ms: metric.ingest_cadence_ms,
        ...device,
      };
    },
    state: (deviceId) => readWatchState(deviceId, database),
    saveState: (deviceId, state) => saveWatchState(deviceId, state, database),
    ...overrides,
  };
}

/**
 * Un chequeo completo: frescura → decisión → aviso (si corresponde) → estado.
 * Devuelve el resultado para el log del cron; no lanza por el webhook.
 */
export async function runIngestWatch(
  deviceId: string,
  deps: WatchDeps = dbWatchDeps()
): Promise<WatchResult> {
  const now = deps.now?.() ?? Date.now();
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;

  const health = await deps.health(deviceId);
  const previous = await deps.state(deviceId);
  const neverReported = health.recorded_at === null && health.last_seen_at === null;
  const since = health.recorded_at ?? health.last_seen_at ?? health.enrolled_at;
  const freshness = ingestFreshness(since, health.ingest_cadence_ms, now);

  const decision = decideWatch({
    freshness,
    recordedAt: health.recorded_at,
    previous,
    now,
  });

  let state = decision.state;
  let webhook: WebhookOutcome = 'not_needed';

  if (decision.notify) {
    webhook = await deliverAlert(env, buildPayload(freshness, health.recorded_at, neverReported), fetchImpl);
    // El episodio solo queda marcado si el aviso salió: si no, el próximo
    // chequeo del cron lo reintenta.
    if (webhook === 'sent') {
      state = { ...state, notified_level: state.level, notified_at: new Date(now).toISOString() };
    }

    console.warn(
      JSON.stringify({
        event: 'ingest_silence',
        level: freshness.level,
        reason: decision.reason,
        webhook,
        never_reported: neverReported,
        lag_minutes: freshness.lagMs === null ? null : minutes(freshness.lagMs),
        cadence_minutes: minutes(freshness.cadenceMs),
      })
    );
  }

  await deps.saveState(deviceId, state);

  return {
    level: state.level,
    reason: decision.reason,
    webhook,
    neverReported,
    lagMs: freshness.lagMs,
    cadenceMs: freshness.cadenceMs,
  };
}
