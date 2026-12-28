// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Worker de outbox SIEM (Fase 6, ADR-0036).

import { sql } from 'drizzle-orm';
import { defaultQueryDb, queryRows, type QueryDb } from '@/lib/query/db-rows';
import { isAllowedWebhookUrl, resolvesToPublicAddress } from '@/lib/alerts/webhook-url';
import { isFeatureEnabled } from '@/lib/config/flags';
import { siemTransport } from './config';
import { formatSiemEvent, type SiemEventType } from './format';

export interface SiemEventInput {
  eventType: SiemEventType;
  data: Record<string, unknown>;
  deviceId?: string | null;
}

export interface DrainResult {
  processed: number;
  sent: number;
  failed: number;
}

const MAX_ATTEMPTS = 5;
const RETRY_DELAY = '2 minutes';
/** Topes de la cola (ADR-0036): 10 000 filas y 50 MB. */
export const SIEM_MAX_QUEUE_ROWS = 10_000;
export const SIEM_MAX_QUEUE_BYTES = 50 * 1024 * 1024;

export async function enqueueSiemEvent(
  input: SiemEventInput,
  database: QueryDb = defaultQueryDb
): Promise<void> {
  if (!isFeatureEnabled('FEATURE_SIEM')) return;

  const usage = await queryRows<{ rows: number | string | null; bytes: number | string | null }>(
    database,
    sql`SELECT count(*)::bigint AS rows,
               COALESCE(SUM(octet_length(payload::text) + octet_length(event_type) + 128), 0)::bigint AS bytes
        FROM siem_outbox`
  );
  const rows = Number(usage[0]?.rows ?? 0);
  const bytes = Number(usage[0]?.bytes ?? 0);
  if (rows >= SIEM_MAX_QUEUE_ROWS || bytes >= SIEM_MAX_QUEUE_BYTES) {
    console.warn(
      JSON.stringify({ event: 'siem_outbox_full', rows, bytes, event_type: input.eventType })
    );
    return;
  }

  const transport = siemTransport();
  let deviceId = input.deviceId ?? null;

  // Para syslog el device_id identifica al device que recoge el evento.
  if (transport === 'syslog' && !deviceId) {
    deviceId = process.env.SIEM_SYSLOG_TARGET_DEVICE_ID?.trim() || null;
    if (!deviceId) {
      console.warn(
        JSON.stringify({ event: 'siem_event_omitted', event_type: input.eventType, reason: 'no_syslog_target' })
      );
      return;
    }
  }

  const payload = formatSiemEvent(input.eventType, input.data);
  await queryRows(
    database,
    sql`INSERT INTO siem_outbox (event_type, payload, device_id, transport)
        VALUES (${input.eventType}, ${JSON.stringify(payload)}::jsonb, ${deviceId}, ${transport})`
  );
}

/**
 * Única transición de estado tras un intento de entrega (HTTPS o ack syslog).
 * Con `deviceId` solo se puede confirmar un evento syslog del propio device.
 */
export async function recordSiemAck(
  ack: { id: number; status: 'sent' | 'failed'; error?: string; deviceId?: string },
  database: QueryDb = defaultQueryDb
): Promise<void> {
  const ownerFilter = ack.deviceId
    ? sql` AND transport = 'syslog' AND device_id = ${ack.deviceId}`
    : sql``;

  if (ack.status === 'sent') {
    await queryRows(
      database,
      sql`UPDATE siem_outbox SET status = 'sent', delivered_at = now()
          WHERE id = ${ack.id}${ownerFilter}`
    );
    return;
  }

  await queryRows(
    database,
    sql`UPDATE siem_outbox
        SET attempts = attempts + 1,
            last_error = ${ack.error ?? ''},
            delivered_at = NULL,
            status = CASE WHEN attempts + 1 >= ${MAX_ATTEMPTS} THEN 'dead' ELSE 'pending' END,
            next_attempt_at = CASE WHEN attempts + 1 >= ${MAX_ATTEMPTS}
              THEN next_attempt_at ELSE now() + interval '${sql.raw(RETRY_DELAY)}' END
        WHERE id = ${ack.id} AND status = 'pending'${ownerFilter}`
  );
}

async function postOnce(url: string, body: unknown): Promise<{ ok: boolean; error?: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
      redirect: 'error',
    });
    return res.ok ? { ok: true } : { ok: false, error: `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timeout);
  }
}

export async function drainSiemOutbox(
  options: { limit?: number; database?: QueryDb } = {}
): Promise<DrainResult> {
  if (!isFeatureEnabled('FEATURE_SIEM')) return { processed: 0, sent: 0, failed: 0 };

  const database = options.database ?? defaultQueryDb;
  const limit = options.limit ?? 50;

  const webhookUrl = process.env.SIEM_WEBHOOK_URL?.trim();
  if (!webhookUrl) return { processed: 0, sent: 0, failed: 0 };

  if (!isAllowedWebhookUrl(webhookUrl) || !(await resolvesToPublicAddress(webhookUrl))) {
    console.warn(JSON.stringify({ event: 'siem_webhook_blocked' }));
    return { processed: 0, sent: 0, failed: 0 };
  }

  const rows = await queryRows<{ id: number; payload: unknown }>(
    database,
    sql`SELECT id, payload
        FROM siem_outbox
        WHERE status = 'pending' AND transport = 'https' AND next_attempt_at <= now()
        ORDER BY created_at ASC
        LIMIT ${limit}`
  );

  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    const result = await postOnce(webhookUrl, row.payload);
    await recordSiemAck(
      { id: row.id, status: result.ok ? 'sent' : 'failed', error: result.error },
      database
    );
    if (result.ok) sent++;
    else failed++;
  }

  return { processed: rows.length, sent, failed };
}
