// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Alertas de seguridad por webhook desde la nube (roadmap §3, decisión D10).
//
// El agente no envía webhooks: la nube evalúa después del sync y publica en
// `SECURITY_ALERT_WEBHOOK_URL` (Slack, Discord o URL propia) y, con
// `FEATURE_TEAMS` activa, también en `SECURITY_ALERT_TEAMS_WEBHOOK_URL`.
// El payload es clase B: agregados, severidad, conteos y timestamp, sin device
// id, IP, host ni MAC. Las URLs son secretos y nunca se registran.
//
// Reglas de §3.2/§3.3:
// - solo HTTPS, sin loopback, privadas ni link-local, y sin redirecciones;
// - timeout 5 s y reintentos acotados (1 s, 2 s, 4 s), best-effort;
// - máximo 1 alerta por tipo, device y ventana de dedup, con marca `reopened`
//   cuando el incidente se resolvió y volvió a ocurrir;
// - payload truncado a 4 KB; Slack hasta 3 000 caracteres, Discord 1 800 y
//   Teams con Adaptive Card (1.4) recortada manteniendo JSON válido.

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { isFeatureEnabled } from '@/lib/config/flags';
import { defaultQueryDb, isoOrNull, queryRows, type QueryDb } from '@/lib/query/db-rows';
import {
  isAllowedWebhookUrl,
  resolvesToPublicAddress,
  type HostLookup,
} from './webhook-url';

export { isAllowedWebhookUrl };

export const SECURITY_ALERT_WEBHOOK_ENV = 'SECURITY_ALERT_WEBHOOK_URL';
export const SECURITY_ALERT_TEAMS_WEBHOOK_ENV = 'SECURITY_ALERT_TEAMS_WEBHOOK_URL';
export const SECURITY_ALERT_CHANNEL_ENV = 'SECURITY_ALERT_CHANNEL';
export const SECURITY_ALERT_CHANNELS = ['auto', 'slack', 'discord', 'teams', 'generic'] as const;
export type SecurityAlertChannel = (typeof SECURITY_ALERT_CHANNELS)[number];
export type WebhookChannel = Exclude<SecurityAlertChannel, 'auto'>;
export type WebhookChannelKey = WebhookChannel | 'teams_legacy';

export const WEBHOOK_TIMEOUT_MS = 5_000;
export const WEBHOOK_MAX_BYTES = 4_096;
export const WEBHOOK_RETRY_DELAYS_MS = [1_000, 2_000, 4_000] as const;

/** Goteo máximo que dispara `spool_overflow`: 80 % de la cota de 500 MB. */
export const SPOOL_OVERFLOW_RATIO = 0.8;
export const SPOOL_MAX_BYTES = 500 * 1024 * 1024;
export const SPOOL_OVERFLOW_BYTES = SPOOL_MAX_BYTES * SPOOL_OVERFLOW_RATIO;

/** Ventana de conteo para `auth_failure_burst`: 3+ fallos en 10 min. */
export const AUTH_FAILURE_WINDOW_MS = 10 * 60_000;
export const AUTH_FAILURE_THRESHOLD = 3;

const MINUTE = 60_000;

export type SecurityEventType =
  | 'auth_failure_burst'
  | 'device_reenrollment_required'
  | 'spool_overflow'
  | 'sync_failed_24h'
  | 'leak_detected'
  | 'cost_threshold_exceeded'
  | 'tamper_or_integrity_failure';

export type WebhookOutcome = 'sent' | 'not_configured' | 'blocked' | 'failed' | 'not_needed';

interface EventPolicy {
  severity: 'medium' | 'high' | 'critical';
  /** 0 = sin dedup. */
  dedupMs: number;
}

export const SECURITY_EVENT_POLICY: Record<SecurityEventType, EventPolicy> = {
  auth_failure_burst: { severity: 'high', dedupMs: 15 * MINUTE },
  device_reenrollment_required: { severity: 'high', dedupMs: 15 * MINUTE },
  spool_overflow: { severity: 'medium', dedupMs: 30 * MINUTE },
  sync_failed_24h: { severity: 'medium', dedupMs: 30 * MINUTE },
  leak_detected: { severity: 'critical', dedupMs: 15 * MINUTE },
  cost_threshold_exceeded: { severity: 'medium', dedupMs: 60 * MINUTE },
  tamper_or_integrity_failure: { severity: 'critical', dedupMs: 0 },
};

/** Datos agregados permitidos en el payload (clase B, sin identificadores). */
export interface SecurityAlertDetails {
  failures_10m?: number;
  spool_bytes?: number;
  spool_mb?: number;
  spool_percent?: number;
  minutes_without_sync?: number;
  accesses_24h?: number;
  cost_usd?: number;
  threshold_usd?: number;
}

export interface SecurityAlertPayload {
  type: SecurityEventType;
  severity: EventPolicy['severity'];
  text: string;
  details: SecurityAlertDetails;
  sent_at: string;
  reopened: boolean;
}

export type ChannelDeliveryStatus = 'sent' | 'failed';

export interface ChannelDeliveryState {
  status: ChannelDeliveryStatus;
  attempts: number;
  last_error: string | null;
  last_sent_at: string | null;
}

export type AlertChannels = Record<string, ChannelDeliveryState>;

export interface SecurityAlertState {
  event_type: SecurityEventType;
  /** Identificador interno de control; nunca viaja en el payload. */
  device_id?: string;
  last_sent_at: string | null;
  incident_open: boolean;
  channels?: AlertChannels;
}

export interface SecurityAlertDecision {
  send: boolean;
  reopened: boolean;
  state: SecurityAlertState;
}

/**
 * Decide si corresponde enviar. Puro: el estado solo se guarda cuando el POST
 * sale bien, así un fallo se reintenta en la próxima evaluación.
 */
export function decideSecurityAlert(args: {
  eventType: SecurityEventType;
  previous: SecurityAlertState | null;
  now: number;
}): SecurityAlertDecision {
  const { eventType, previous, now } = args;
  const policy = SECURITY_EVENT_POLICY[eventType];
  const lastSent = previous?.last_sent_at ? Date.parse(previous.last_sent_at) : NaN;

  const withinWindow =
    policy.dedupMs > 0 &&
    previous?.incident_open === true &&
    Number.isFinite(lastSent) &&
    now - lastSent < policy.dedupMs;

  const reopened = previous !== null && previous.incident_open === false && previous.last_sent_at !== null;

  return {
    send: !withinWindow,
    reopened,
    state: {
      event_type: eventType,
      device_id: previous?.device_id ?? 'global',
      last_sent_at: previous?.last_sent_at ?? null,
      incident_open: previous?.incident_open ?? false,
      channels: previous?.channels ?? {},
    },
  };
}

function buildText(type: SecurityEventType, details: SecurityAlertDetails): string {
  switch (type) {
    case 'auth_failure_burst':
      return `Fallos de autenticación repetidos: ${details.failures_10m ?? 0} en 10 min. Revisá el token del agente y el enrolamiento.`;
    case 'device_reenrollment_required':
      return 'Un agente quedó inactivo o revocado y necesita reenrolamiento. Sin acción, sus datos dejan de llegar.';
    case 'spool_overflow':
      return `Spool del agente cerca del tope: ${details.spool_percent ?? 0} % de 500 MB (${details.spool_mb ?? 0} MB). El agente puede empezar a descartar ventanas.`;
    case 'sync_failed_24h':
      return `Sin sync exitoso en las últimas ${details.minutes_without_sync ?? 0} min. Revisá red y servicio del agente.`;
    case 'leak_detected':
      return `Posible filtración de una Trust Page: ${details.accesses_24h ?? 0} accesos en 24 h.`;
    case 'cost_threshold_exceeded':
      return `Presupuesto de IA superado: ${details.cost_usd ?? 0} USD contra ${details.threshold_usd ?? 0} USD.`;
    case 'tamper_or_integrity_failure':
      return 'Fallo de integridad o manipulación detectado en los datos recibidos.';
  }
}

/** Payload clase B: nunca device id, IP, host ni MAC. */
export function buildSecurityAlertPayload(
  type: SecurityEventType,
  details: SecurityAlertDetails,
  now: number,
  reopened = false
): SecurityAlertPayload {
  return {
    type,
    severity: SECURITY_EVENT_POLICY[type].severity,
    text: buildText(type, details),
    details,
    sent_at: new Date(now).toISOString(),
    reopened,
  };
}

function truncate(value: string, max: number): string {
  if (max <= 0) return '';
  return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1))}…`;
}

function hostChannel(url: string): WebhookChannel | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === 'hooks.slack.com' || host.endsWith('.slack.com')) return 'slack';
    if (host === 'discord.com' || host === 'discordapp.com' || host.endsWith('.discord.com')) {
      return 'discord';
    }
    if (
      host === 'webhook.office.com' ||
      host.endsWith('.webhook.office.com') ||
      host === 'logic.azure.com' ||
      host.endsWith('.logic.azure.com') ||
      host.endsWith('.powerplatform.com')
    ) {
      return 'teams';
    }
  } catch {
    // Una URL inválida ya quedó bloqueada antes; cae en genérico.
  }
  return null;
}

/** Resuelve el formateador por host y por `SECURITY_ALERT_CHANNEL`. */
export function channelOf(
  url: string,
  override: SecurityAlertChannel = 'auto',
  forceTeams = false
): WebhookChannel {
  if (forceTeams) return 'teams';
  const detected = hostChannel(url);
  // Las URLs de Teams reciben siempre Adaptive Card, sin importar el override.
  if (detected === 'teams') return 'teams';
  if (override !== 'auto' && (SECURITY_ALERT_CHANNELS as readonly string[]).includes(override)) {
    return override;
  }
  return detected ?? 'generic';
}

function normalizeChannelOverride(raw: string | undefined): SecurityAlertChannel {
  const value = (raw ?? '').trim().toLowerCase();
  return (SECURITY_ALERT_CHANNELS as readonly string[]).includes(value)
    ? (value as SecurityAlertChannel)
    : 'auto';
}

function buildChannelBody(
  channel: WebhookChannel,
  payload: SecurityAlertPayload,
  text: string
): unknown {
  switch (channel) {
    case 'slack':
      return {
        // El bloque lleva el texto completo (hasta 3 000); `text` es el
        // fallback corto que Slack muestra en notificaciones.
        text: truncate(text, 300),
        blocks: [{ type: 'section', text: { type: 'mrkdwn', text: truncate(text, 3_000) } }],
      };
    case 'discord':
      return { content: truncate(text, 1_800) };
    case 'teams':
      return {
        type: 'message',
        attachments: [
          {
            contentType: 'application/vnd.microsoft.card.adaptive',
            content: {
              $schema: 'https://adaptivecards.io/schemas/adaptive-card.json',
              type: 'AdaptiveCard',
              version: '1.4',
              body: [
                {
                  type: 'TextBlock',
                  weight: 'Bolder',
                  text: 'SC-Sentinel — Alerta de seguridad',
                },
                {
                  type: 'FactSet',
                  facts: [
                    { title: 'Tipo', value: payload.type },
                    { title: 'Severidad', value: payload.severity },
                    { title: 'Detalle', value: truncate(text, 2_000) },
                    { title: 'Enviado', value: payload.sent_at },
                  ],
                },
              ],
            },
          },
        ],
      };
    case 'generic':
      return { ...payload, text };
  }
}

function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf-8');
}

/** Serializa recortando el texto justo antes de serializar para no superar 4 KB. */
function fitChannelBody(channel: WebhookChannel, payload: SecurityAlertPayload): string {
  const text = payload.text;
  const initialMax = channel === 'teams' ? 2_000 : channel === 'generic' ? text.length : channel === 'slack' ? 3_000 : 1_800;

  const at = (maxChars: number) => JSON.stringify(buildChannelBody(channel, payload, truncate(text, maxChars)));
  const cap = Math.max(0, initialMax);
  let candidate = at(cap);
  if (Buffer.byteLength(candidate, 'utf-8') <= WEBHOOK_MAX_BYTES) return candidate;

  let low = 0;
  let high = cap;
  candidate = at(0);
  if (Buffer.byteLength(candidate, 'utf-8') > WEBHOOK_MAX_BYTES) {
    // Respaldo mínimo: sin detalles ni texto, siempre JSON válido.
    return JSON.stringify({
      type: payload.type,
      severity: payload.severity,
      text: '',
      sent_at: payload.sent_at,
      reopened: payload.reopened,
    });
  }
  let best = candidate;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const current = at(mid);
    if (Buffer.byteLength(current, 'utf-8') <= WEBHOOK_MAX_BYTES) {
      best = current;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}

/**
 * Cuerpo listo para el canal, con los límites de §3.3 y tope de 4 KB.
 * El tercer argumento permite forzar el formateador (`SECURITY_ALERT_CHANNEL`).
 */
export function formatWebhookBody(
  url: string,
  payload: SecurityAlertPayload,
  override: SecurityAlertChannel = 'auto',
  forceTeams = false
): string {
  const channel = channelOf(url, override, forceTeams);
  if (channel === 'teams') return fitChannelBody('teams', payload);
  const serialized = fitChannelBody(channel, payload);
  // Para genérico, si el payload completo cabe se conserva idéntico al actual.
  if (channel === 'generic' && jsonBytes(payload) <= WEBHOOK_MAX_BYTES) return JSON.stringify(payload);
  return serialized;
}

export interface DeliverDeps {
  env: NodeJS.ProcessEnv;
  fetchImpl: typeof fetch;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  readState: (eventType: SecurityEventType, deviceId?: string) => Promise<SecurityAlertState | null>;
  saveState: (state: SecurityAlertState, deviceId?: string) => Promise<void>;
  /** Identificador de device para el estado; por defecto `global`. */
  deviceId?: string;
  /** Resolución DNS del host del webhook; inyectable en tests. */
  lookupHost?: HostLookup;
}

export interface ChannelDeliveryResult {
  channel: WebhookChannelKey;
  outcome: WebhookOutcome;
  attempts: number;
}

export interface DeliverResult {
  outcome: WebhookOutcome;
  attempts: number;
  channels?: ChannelDeliveryResult[];
}

async function postOnce(
  url: string,
  body: string,
  fetchImpl: typeof fetch
): Promise<boolean> {
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function postWithRetries(
  url: string,
  body: string,
  deps: DeliverDeps
): Promise<{ sent: boolean; attempts: number }> {
  let attempts = 0;
  for (let index = 0; index <= WEBHOOK_RETRY_DELAYS_MS.length; index += 1) {
    if (index > 0) await deps.sleep(WEBHOOK_RETRY_DELAYS_MS[index - 1]!);
    attempts += 1;
    if (await postOnce(url, body, deps.fetchImpl)) return { sent: true, attempts };
  }
  return { sent: false, attempts };
}

function teamsEnabled(env: NodeJS.ProcessEnv): boolean {
  try {
    return isFeatureEnabled('FEATURE_TEAMS', env);
  } catch {
    return false;
  }
}

function parseChannels(raw: unknown): AlertChannels {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: AlertChannels = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue;
    const entry = value as Record<string, unknown>;
    const status = entry.status === 'sent' || entry.status === 'failed' ? entry.status : 'failed';
    const attempts = typeof entry.attempts === 'number' && Number.isFinite(entry.attempts) ? entry.attempts : 0;
    const lastError = typeof entry.last_error === 'string' ? entry.last_error : null;
    const lastSent = typeof entry.last_sent_at === 'string' ? entry.last_sent_at : null;
    out[key] = { status, attempts, last_error: lastError, last_sent_at: lastSent };
  }
  return out;
}

function channelWithinWindow(
  entry: ChannelDeliveryState | undefined,
  incidentOpen: boolean,
  dedupMs: number,
  now: number,
  reopened: boolean
): boolean {
  if (reopened || dedupMs <= 0 || !incidentOpen || !entry || entry.status !== 'sent') return false;
  const last = entry.last_sent_at ? Date.parse(entry.last_sent_at) : NaN;
  return Number.isFinite(last) && now - last < dedupMs;
}

interface ChannelConfig {
  key: WebhookChannelKey;
  url: string;
  forceTeams: boolean;
}

/**
 * Con `FEATURE_TEAMS` apagada se conserva el canal único y el formato actuales
 * con estado en `device_id='global'`. Con la bandera activa se entrega a Slack
 * y Teams de forma independiente, con dedup y estado por canal.
 */
export async function deliverSecurityAlert(
  eventType: SecurityEventType,
  details: SecurityAlertDetails,
  deps: DeliverDeps,
  deviceIdArg?: string
): Promise<DeliverResult> {
  const env = deps.env;
  const override = normalizeChannelOverride(env[SECURITY_ALERT_CHANNEL_ENV]);
  const teamsOn = teamsEnabled(env);
  const requestedDeviceId = deviceIdArg ?? deps.deviceId ?? 'global';
  const stateDeviceId = teamsOn ? requestedDeviceId : 'global';

  const legacyUrl = (env[SECURITY_ALERT_WEBHOOK_ENV] ?? '').trim();
  const teamsUrl = teamsOn ? (env[SECURITY_ALERT_TEAMS_WEBHOOK_ENV] ?? '').trim() : '';

  const configs: ChannelConfig[] = [];
  if (legacyUrl) {
    const legacyKey = channelOf(legacyUrl, override, false);
    configs.push({
      // Si la URL legacy también es de Teams y hay URL dedicada, se distingue
      // la clave para no pisar el estado del canal dedicado.
      key: legacyKey === 'teams' && teamsUrl ? 'teams_legacy' : legacyKey,
      url: legacyUrl,
      forceTeams: false,
    });
  }
  if (teamsUrl) {
    configs.push({ key: 'teams', url: teamsUrl, forceTeams: true });
  }
  if (configs.length === 0) return { outcome: 'not_configured', attempts: 0 };

  // Validación de destino por canal: un canal bloqueado no impide al otro.
  const validated = await Promise.all(
    configs.map(async (config) => {
      if (!isAllowedWebhookUrl(config.url)) return { ...config, blocked: true };
      if (!(await resolvesToPublicAddress(config.url, deps.lookupHost))) {
        return { ...config, blocked: true };
      }
      return { ...config, blocked: false };
    })
  );
  if (validated.every((target) => target.blocked)) return { outcome: 'blocked', attempts: 0 };

  const now = deps.now();
  const isoNow = new Date(now).toISOString();
  const previous = await deps.readState(eventType, stateDeviceId);
  const decision = decideSecurityAlert({ eventType, previous, now });

  if (!teamsOn) {
    // Comportamiento histórico: un solo canal, sin guardar estado en fallos.
    if (!decision.send) return { outcome: 'not_needed', attempts: 0 };
    const target = validated[0]!;
    const payload = buildSecurityAlertPayload(eventType, details, now, decision.reopened);
    const body = formatWebhookBody(target.url, payload, override, false);

    const { sent, attempts } = await postWithRetries(target.url, body, deps);
    if (sent) {
      const channels: AlertChannels = {
        ...(previous?.channels ?? {}),
        [target.key]: {
          status: 'sent',
          attempts,
          last_error: null,
          last_sent_at: isoNow,
        },
      };
      await deps.saveState({
        ...decision.state,
        device_id: 'global',
        last_sent_at: isoNow,
        incident_open: true,
        channels,
      });
      console.warn(
        JSON.stringify({
          event: 'security_alert_webhook',
          type: eventType,
          severity: payload.severity,
          outcome: 'sent',
          reopened: payload.reopened,
          attempts,
        })
      );
      return { outcome: 'sent', attempts };
    }

    console.warn(
      JSON.stringify({ event: 'security_alert_webhook', type: eventType, outcome: 'failed', attempts })
    );
    return { outcome: 'failed', attempts };
  }

  // Fase 3: estado y dedup por canal; un fallo no bloquea al otro.
  const policy = SECURITY_EVENT_POLICY[eventType];
  const reopened = decision.reopened;
  const payload = buildSecurityAlertPayload(eventType, details, now, reopened);
  const channels: AlertChannels = { ...(previous?.channels ?? {}) };
  const results: ChannelDeliveryResult[] = [];
  let totalAttempts = 0;
  let anySent = false;

  for (const target of validated) {
    if (target.blocked) {
      channels[target.key] = {
        status: 'failed',
        attempts: 0,
        last_error: 'blocked',
        last_sent_at: isoNow,
      };
      results.push({ channel: target.key, outcome: 'blocked', attempts: 0 });
      continue;
    }

    if (
      channelWithinWindow(
        channels[target.key],
        previous?.incident_open === true,
        policy.dedupMs,
        now,
        reopened
      )
    ) {
      results.push({ channel: target.key, outcome: 'not_needed', attempts: 0 });
      continue;
    }

    const body = formatWebhookBody(target.url, payload, override, target.forceTeams);
    const { sent, attempts } = await postWithRetries(target.url, body, deps);
    totalAttempts += attempts;
    channels[target.key] = {
      status: sent ? 'sent' : 'failed',
      attempts,
      last_error: sent ? null : 'request_failed',
      last_sent_at: isoNow,
    };
    if (sent) anySent = true;
    results.push({ channel: target.key, outcome: sent ? 'sent' : 'failed', attempts });
    console.warn(
      JSON.stringify({
        event: 'security_alert_webhook',
        type: eventType,
        severity: payload.severity,
        channel: target.key,
        outcome: sent ? 'sent' : 'failed',
        reopened,
        attempts,
      })
    );
  }

  const allSkipped = results.length > 0 && results.every((r) => r.outcome === 'not_needed');
  if (!allSkipped) {
    try {
      await deps.saveState(
        {
          ...decision.state,
          device_id: stateDeviceId,
          last_sent_at: anySent ? isoNow : decision.state.last_sent_at,
          incident_open: anySent ? true : decision.state.incident_open,
          channels,
        },
        stateDeviceId
      );
    } catch {
      // El estado es best-effort: no debe romper el pipeline ni ocultar el envío.
    }
  }

  let outcome: WebhookOutcome;
  if (anySent) outcome = 'sent';
  else if (allSkipped) outcome = 'not_needed';
  else if (results.every((r) => r.outcome === 'blocked')) outcome = 'blocked';
  else outcome = 'failed';

  return { outcome, attempts: totalAttempts, channels: results };
}

/** Marca el incidente como resuelto para que una recaída llegue con `reopened`. */
export async function resolveSecurityIncident(
  eventType: SecurityEventType,
  database: QueryDb = defaultQueryDb,
  deviceId = 'global'
): Promise<void> {
  await database.execute(
    sql`UPDATE security_alert_state
        SET incident_open = false, updated_at = now()
        WHERE event_type = ${eventType} AND device_id = ${deviceId} AND incident_open = true`
  );
}

export async function readSecurityAlertState(
  eventType: SecurityEventType,
  database: QueryDb = defaultQueryDb,
  deviceId = 'global'
): Promise<SecurityAlertState | null> {
  const rows = await queryRows<{
    event_type: string;
    device_id: string | null;
    last_sent_at: Date | string | null;
    incident_open: boolean;
    channels: unknown;
  }>(
    database,
    sql`SELECT event_type, device_id, last_sent_at, incident_open, channels
        FROM security_alert_state
        WHERE event_type = ${eventType} AND device_id = ${deviceId}
        LIMIT 1`
  );
  const row = rows[0];
  if (!row) return null;
  return {
    event_type: row.event_type as SecurityEventType,
    device_id: row.device_id ?? deviceId,
    last_sent_at: isoOrNull(row.last_sent_at),
    incident_open: row.incident_open === true,
    channels: parseChannels(row.channels),
  };
}

export async function saveSecurityAlertState(
  state: SecurityAlertState,
  database: QueryDb = defaultQueryDb,
  deviceId = 'global'
): Promise<void> {
  const targetDeviceId = state.device_id ?? deviceId;
  const channels = state.channels ?? {};
  await database.execute(
    sql`INSERT INTO security_alert_state (event_type, device_id, last_sent_at, incident_open, channels, updated_at)
        VALUES (
          ${state.event_type},
          ${targetDeviceId},
          ${state.last_sent_at},
          ${state.incident_open},
          ${JSON.stringify(channels)}::jsonb,
          now()
        )
        ON CONFLICT (event_type, device_id) DO UPDATE SET
          last_sent_at = EXCLUDED.last_sent_at,
          incident_open = EXCLUDED.incident_open,
          channels = EXCLUDED.channels,
          updated_at = now()`
  );
}

export function defaultSecurityWebhookDeps(
  database: QueryDb = defaultQueryDb,
  overrides: Partial<DeliverDeps> = {}
): DeliverDeps {
  return {
    env: process.env,
    fetchImpl: globalThis.fetch,
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    readState: (eventType, deviceId) => readSecurityAlertState(eventType, database, deviceId ?? 'global'),
    saveState: (state, deviceId) => saveSecurityAlertState(state, database, deviceId),
    ...overrides,
  };
}

/**
 * Registra un fallo de autenticación con su razón (sin IP ni token) para el
 * conteo de `auth_failure_burst`. Best-effort: nunca rompe la respuesta.
 */
export async function recordAuthFailure(
  reason: string | undefined,
  database: QueryDb = defaultQueryDb
): Promise<void> {
  try {
    const safeReason = (reason ?? 'unauthorized').replace(/[^a-z0-9_]/g, '').slice(0, 64) || 'unauthorized';
    await database.execute(
      sql`INSERT INTO security_auth_failures (id, reason) VALUES (${randomUUID()}, ${safeReason})`
    );
  } catch {
    // best-effort
  }
}

export async function countAuthFailuresSince(
  since: number,
  database: QueryDb = defaultQueryDb
): Promise<number> {
  const rows = await queryRows<{ total: string }>(
    database,
    sql`SELECT COUNT(*)::text AS total FROM security_auth_failures
        WHERE created_at >= ${new Date(since).toISOString()}::timestamptz`
  );
  return Number(rows[0]?.total ?? 0);
}
