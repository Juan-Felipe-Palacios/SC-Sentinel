// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// GET /api/ingest/siem/poll — el agente recoge eventos pendientes para syslog.
// Autenticación por Bearer de device. Devuelve hasta 50 eventos propios.

import { NextRequest, NextResponse } from 'next/server';
import { authenticateDeviceToken } from '@/lib/auth/device';
import { featureNotFoundResponse, isFeatureEnabled } from '@/lib/config/flags';
import { sql } from 'drizzle-orm';
import { defaultQueryDb, queryRows } from '@/lib/query/db-rows';
import { logServerError } from '@/lib/logging/error';
import { checkRateLimit } from '@/lib/rate-limit/ingest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

export async function GET(request: NextRequest) {
  if (!isFeatureEnabled('FEATURE_SIEM')) return featureNotFoundResponse('FEATURE_SIEM');

  const auth = await authenticateDeviceToken(request.headers.get('authorization'));
  if (!auth.valid) {
    return NextResponse.json(
      { error: auth.error ?? 'unauthorized' },
      { status: auth.error === 'forbidden' ? 403 : 401, headers: noStoreHeaders }
    );
  }

  const deviceId = auth.deviceId;
  const limit = checkRateLimit(`siem_poll_${deviceId}`, 60, 30);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'rate_limited' },
      {
        status: 429,
        headers: {
          ...noStoreHeaders,
          'Retry-After': String(limit.retryAfterSeconds ?? 30),
        },
      }
    );
  }

  try {
    const rows = await queryRows<{ id: number; event_type: string; payload: unknown }>(
      defaultQueryDb,
      sql`SELECT id, event_type, payload
          FROM siem_outbox
          WHERE status = 'pending'
            AND transport = 'syslog'
            AND device_id = ${deviceId}
            AND delivered_at IS NULL
            AND next_attempt_at <= now()
          ORDER BY created_at ASC
          LIMIT 50`
    );

    // Marcar como entregados (en vuelo).
    if (rows.length > 0) {
      const ids = rows.map((r) => r.id);
      await queryRows(
        defaultQueryDb,
        sql`UPDATE siem_outbox SET delivered_at = now()
            WHERE id = ANY(${ids}) AND delivered_at IS NULL`
      );
    }

    return NextResponse.json(
      { events: rows.map((r) => ({ id: r.id, event_type: r.event_type, payload: r.payload })) },
      { status: 200, headers: noStoreHeaders }
    );
  } catch (error) {
    logServerError('siem_poll_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}
