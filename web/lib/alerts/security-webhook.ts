// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Alertas de seguridad por webhook desde la nube (roadmap §3, decisión D10).
//
// El agente no envía webhooks: la nube evalúa después del sync y publica en
// `SECURITY_ALERT_WEBHOOK_URL` (Slack, Discord o URL propia). El payload es
// clase B: agregados, severidad, conteos y timestamp, sin device id, IP, host
// ni MAC. La URL es un secreto y nunca se registra.
//
// Reglas de §3.2/§3.3:
// - solo HTTPS, sin loopback, privadas ni link-local, y sin redirecciones;
// - timeout 5 s y reintentos acotados (1 s, 2 s, 4 s), best-effort;
// - máximo 1 alerta por tipo y ventana de dedup, con marca `reopened` cuando
//   el incidente se resolvió y volvió a ocurrir;
// - payload truncado a 4 KB; Slack hasta 3 000 caracteres, Discord 1 800.

import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { defaultQueryDb, isoOrNull, queryRows, type QueryDb } from '@/lib/query/db-rows';
import {
  isAllowedWebhookUrl,
  resolvesToPublicAddress,
  type HostLookup,
} from './webhook-url';

export { isAllowedWebhookUrl };

export const SECURITY_ALERT_WEBHOOK_ENV = 'SECURITY_ALERT_WEBHOOK_URL';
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

export interface SecurityAlertState {
  event_type: SecurityEventType;
  last_sent_at: string | null;
  incident_open: boolean;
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
      last_sent_at: previous?.last_sent_at ?? null,
      incident_open: previous?.incident_open ?? false,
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
  return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1))}…`;
}

function channelOf(url: string): 'slack' | 'discord' | 'generic' {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === 'hooks.slack.com' || host.endsWith('.slack.com')) return 'slack';
    if (host === 'discord.com' || host === 'discordapp.com' || host.endsWith('.discord.com')) {
      return 'discord';
    }
  } catch {
    // Una URL inválida ya quedó bloqueada antes; cae en genérico.
  }
  return 'generic';
}

/** Cuerpo listo para el canal, con los límites de §3.3 y tope de 4 KB. */
export function formatWebhookBody(url: string, payload: SecurityAlertPayload): string {
  const channel = channelOf(url);
  const text = payload.text;

  const base =
    channel === 'slack'
      ? {
          // El bloque lleva el texto completo (hasta 3 000); `text` es el
          // fallback corto que Slack muestra en notificaciones.
          text: truncate(text, 300),
          blocks: [{ type: 'section', text: { type: 'mrkdwn', text: truncate(text, 3_000) } }],
        }
      : channel === 'discord'
        ? { content: truncate(text, 1_800) }
        : payload;

  let body = JSON.stringify(base);
  if (Buffer.byteLength(body, 'utf-8') <= WEBHOOK_MAX_BYTES) return body;

  // Recorte final: se descartan detalles y se trunca el texto hasta entrar.
  const minimal = {
    type: payload.type,
    severity: payload.severity,
    text,
    sent_at: payload.sent_at,
    reopened: payload.reopened,
  };
  body = JSON.stringify(minimal);
  if (Buffer.byteLength(body, 'utf-8') <= WEBHOOK_MAX_BYTES) return body;

  return JSON.stringify({ ...minimal, text: truncate(text, 1_000) });
}

export interface DeliverDeps {
  env: NodeJS.ProcessEnv;
  fetchImpl: typeof fetch;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  readState: (eventType: SecurityEventType) => Promise<SecurityAlertState | null>;
  saveState: (state: SecurityAlertState) => Promise<void>;
  /** Resolución DNS del host del webhook; inyectable en tests. */
  lookupHost?: HostLookup;
}

export interface DeliverResult {
  outcome: WebhookOutcome;
  attempts: number;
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

/**
 * Un intento inicial y hasta 3 reintentos con backoff (1 s, 2 s, 4 s).
 * Devuelve `failed` sin lanzar: nunca rompe el pipeline que lo invoca.
 */
export async function deliverSecurityAlert(
  eventType: SecurityEventType,
  details: SecurityAlertDetails,
  deps: DeliverDeps
): Promise<DeliverResult> {
  const url = (deps.env[SECURITY_ALERT_WEBHOOK_ENV] ?? '').trim();
  if (!url) return { outcome: 'not_configured', attempts: 0 };
  if (!isAllowedWebhookUrl(url)) return { outcome: 'blocked', attempts: 0 };
  // SSRF por DNS: un nombre público puede resolver a 10.x/127.x/link-local.
  if (!(await resolvesToPublicAddress(url, deps.lookupHost))) {
    return { outcome: 'blocked', attempts: 0 };
  }

  const now = deps.now();
  const previous = await deps.readState(eventType);
  const decision = decideSecurityAlert({ eventType, previous, now });
  if (!decision.send) return { outcome: 'not_needed', attempts: 0 };

  const payload = buildSecurityAlertPayload(eventType, details, now, decision.reopened);
  const body = formatWebhookBody(url, payload);

  let attempts = 0;
  for (let index = 0; index <= WEBHOOK_RETRY_DELAYS_MS.length; index += 1) {
    if (index > 0) await deps.sleep(WEBHOOK_RETRY_DELAYS_MS[index - 1]!);
    attempts += 1;
    if (await postOnce(url, body, deps.fetchImpl)) {
      await deps.saveState({ ...decision.state, last_sent_at: new Date(now).toISOString(), incident_open: true });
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
  }

  console.warn(
    JSON.stringify({ event: 'security_alert_webhook', type: eventType, outcome: 'failed', attempts })
  );
  return { outcome: 'failed', attempts };
}

/** Marca el incidente como resuelto para que una recaída llegue con `reopened`. */
export async function resolveSecurityIncident(
  eventType: SecurityEventType,
  database: QueryDb = defaultQueryDb
): Promise<void> {
  await database.execute(
    sql`UPDATE security_alert_state
        SET incident_open = false, updated_at = now()
        WHERE event_type = ${eventType} AND incident_open = true`
  );
}

export async function readSecurityAlertState(
  eventType: SecurityEventType,
  database: QueryDb = defaultQueryDb
): Promise<SecurityAlertState | null> {
  const rows = await queryRows<{
    event_type: string;
    last_sent_at: Date | string | null;
    incident_open: boolean;
  }>(
    database,
    sql`SELECT event_type, last_sent_at, incident_open
        FROM security_alert_state
        WHERE event_type = ${eventType}
        LIMIT 1`
  );
  const row = rows[0];
  if (!row) return null;
  return {
    event_type: row.event_type as SecurityEventType,
    last_sent_at: isoOrNull(row.last_sent_at),
    incident_open: row.incident_open === true,
  };
}

export async function saveSecurityAlertState(
  state: SecurityAlertState,
  database: QueryDb = defaultQueryDb
): Promise<void> {
  await database.execute(
    sql`INSERT INTO security_alert_state (event_type, last_sent_at, incident_open, updated_at)
        VALUES (${state.event_type}, ${state.last_sent_at}, ${state.incident_open}, now())
        ON CONFLICT (event_type) DO UPDATE SET
          last_sent_at = EXCLUDED.last_sent_at,
          incident_open = EXCLUDED.incident_open,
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
    readState: (eventType) => readSecurityAlertState(eventType, database),
    saveState: (state) => saveSecurityAlertState(state, database),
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
