// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// POST /api/ingest/siem/ack — el agente confirma resultados de envío syslog.

import { NextRequest, NextResponse } from 'next/server';
import { authenticateDeviceToken } from '@/lib/auth/device';
import { featureNotFoundResponse, isFeatureEnabled } from '@/lib/config/flags';
import { recordSiemAck } from '@/lib/siem/outbox';
import { logServerError } from '@/lib/logging/error';
import { checkRateLimit } from '@/lib/rate-limit/ingest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

export async function POST(request: NextRequest) {
  if (!isFeatureEnabled('FEATURE_SIEM')) return featureNotFoundResponse('FEATURE_SIEM');

  const auth = await authenticateDeviceToken(request.headers.get('authorization'));
  if (!auth.valid) {
    return NextResponse.json(
      { error: auth.error ?? 'unauthorized' },
      { status: auth.error === 'forbidden' ? 403 : 401, headers: noStoreHeaders }
    );
  }

  const deviceId = auth.deviceId!;
  const limit = checkRateLimit(`siem_ack_${deviceId}`, 60, 30);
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

  let body: { results?: Array<{ id: number; status: string; error?: string }> };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'bad_request' }, { status: 400, headers: noStoreHeaders });
  }

  const results = Array.isArray(body?.results) ? body.results : [];

  try {
    for (const r of results) {
      await recordSiemAck({
        id: r.id,
        status: r.status === 'sent' ? 'sent' : 'failed',
        error: r.error,
        deviceId,
      });
    }
    return NextResponse.json({ ok: true }, { status: 200, headers: noStoreHeaders });
  } catch (error) {
    logServerError('siem_ack_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}
