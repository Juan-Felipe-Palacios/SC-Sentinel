// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// POST /api/ingest/control/poll — comandos de línea base para el agente (Fase 10).

import { NextRequest, NextResponse } from 'next/server';
import { authenticateDeviceToken } from '@/lib/auth/device';
import { featureNotFoundResponse, isFeatureEnabled } from '@/lib/config/flags';
import { pollBaselineCommands } from '@/lib/query/anomalies';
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
  const limit = checkRateLimit(`control_poll_${deviceId}`, 60, 30);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'rate_limited' },
      {
        status: 429,
        headers: { ...noStoreHeaders, 'Retry-After': String(limit.retryAfterSeconds ?? 30) },
      }
    );
  }
  try {
    const commands = await pollBaselineCommands(deviceId);
    return NextResponse.json({ commands }, { status: 200, headers: noStoreHeaders });
  } catch (error) {
    logServerError('control_poll_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}
