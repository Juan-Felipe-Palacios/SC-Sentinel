// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// POST /api/ingest/control/ack — confirmación de comandos de línea base (Fase 10).

import { NextRequest, NextResponse } from 'next/server';
import { authenticateDeviceToken } from '@/lib/auth/device';
import { featureNotFoundResponse, isFeatureEnabled } from '@/lib/config/flags';
import { ackBaselineCommands } from '@/lib/query/anomalies';
import { checkRateLimit } from '@/lib/rate-limit/ingest';
import { logServerError } from '@/lib/logging/error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

export async function POST(request: NextRequest) {
  if (!isFeatureEnabled('FEATURE_ML')) return featureNotFoundResponse('FEATURE_ML');
  const auth = await authenticateDeviceToken(request.headers.get('authorization'));
  if (!auth.valid) {
    return NextResponse.json(
      { error: auth.error ?? 'unauthorized' },
      { status: auth.error === 'forbidden' ? 403 : 401, headers: noStoreHeaders }
    );
  }
  const deviceId = auth.deviceId!;
  const limit = checkRateLimit(`control_ack_${deviceId}`, 60, 30);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'rate_limited' },
      {
        status: 429,
        headers: { ...noStoreHeaders, 'Retry-After': String(limit.retryAfterSeconds ?? 30) },
      }
    );
  }
  let body: { results?: Array<{ id: number; outcome: string; error?: string }> };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'bad_request' }, { status: 400, headers: noStoreHeaders });
  }
  const results = Array.isArray(body?.results) ? body.results : [];
  try {
    await ackBaselineCommands(
      deviceId,
      results
        .filter((item) => Number.isSafeInteger(item?.id) && item.id > 0)
        .map((item) => ({
          id: item.id,
          outcome: item.outcome === 'applied' ? ('applied' as const) : ('failed' as const),
          error: typeof item.error === 'string' ? item.error.slice(0, 200) : undefined,
        }))
    );
    return NextResponse.json({ ok: true }, { status: 200, headers: noStoreHeaders });
  } catch (error) {
    logServerError('control_ack_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}
