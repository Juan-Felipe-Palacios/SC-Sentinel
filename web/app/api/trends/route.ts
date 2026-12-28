// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// GET /api/trends?range=30d|90d&device_id=...
// Serie diaria agregada del device (Fase 4, ADR-0032). Auth como /api/export.

import { NextRequest, NextResponse } from 'next/server';
import { authorize, clientIp } from '@/lib/auth/resolve';
import { featureNotFoundResponse, isFeatureEnabled } from '@/lib/config/flags';
import { checkGuestRequestLimit, guestRateLimitResponse } from '@/lib/rate-limit/guest';
import {
  DeviceNotFoundError,
  DeviceScopeLimitError,
  resolveDeviceId,
  resolveDeviceScope,
} from '@/lib/query/device';
import { queryDailyTrends, trendsDeviceExists } from '@/lib/query/trends';
import { TrendsQuerySchema } from '@/lib/schemas/trends';
import { logServerError } from '@/lib/logging/error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

export async function GET(request: NextRequest) {
  const check = await authorize(request, { requiredRole: 'operator', allowGuest: true });
  if (!check.ok) return check.response;
  const { auth } = check;

  if (!isFeatureEnabled('FEATURE_TRENDS')) {
    return featureNotFoundResponse('FEATURE_TRENDS');
  }

  const { searchParams } = new URL(request.url);
  const parsed = TrendsQuerySchema.safeParse({
    range: searchParams.get('range') ?? undefined,
    device_id: searchParams.get('device_id') ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'bad_request', message: parsed.error.issues[0]?.message ?? 'Invalid trends params' },
      { status: 400, headers: noStoreHeaders }
    );
  }
  const { range, device_id } = parsed.data;

  if (auth.role === 'guest') {
    const limit = checkGuestRequestLimit(clientIp(request));
    if (!limit.allowed) return guestRateLimitResponse(limit.retryAfterSeconds);
    if (device_id && device_id !== auth.guest.deviceId) {
      return NextResponse.json(
        { error: 'forbidden', message: 'El visitante solo puede consultar su device de demostración.' },
        { status: 403, headers: noStoreHeaders }
      );
    }
    try {
      const trends = await queryDailyTrends(auth.guest.deviceId, range);
      return NextResponse.json(trends, { status: 200, headers: noStoreHeaders });
    } catch (error) {
      logServerError('trends_failed', error);
      return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
    }
  }

  try {
    if (isFeatureEnabled('FEATURE_MULTIDEVICE')) {
      const scope = await resolveDeviceScope(auth.principal, device_id);
      const trends = await queryDailyTrends(scope.deviceIds, range);
      return NextResponse.json(
        { ...trends, deviceIds: scope.deviceIds, aggregate: scope.aggregate },
        { status: 200, headers: noStoreHeaders }
      );
    }

    let deviceId: string | null;
    if (device_id) {
      if (!(await trendsDeviceExists(device_id))) {
        return NextResponse.json(
          { error: 'bad_request', message: 'device_id inexistente' },
          { status: 400, headers: noStoreHeaders }
        );
      }
      deviceId = device_id;
    } else {
      deviceId = await resolveDeviceId();
    }
    const trends = await queryDailyTrends(deviceId, range);
    return NextResponse.json(trends, { status: 200, headers: noStoreHeaders });
  } catch (error) {
    if (error instanceof DeviceScopeLimitError) {
      return NextResponse.json(
        { error: 'bad_request', message: 'device_scope_limit' },
        { status: 400, headers: noStoreHeaders }
      );
    }
    if (error instanceof DeviceNotFoundError) {
      return NextResponse.json(
        { error: 'not_found', message: 'device_not_found' },
        { status: 404, headers: noStoreHeaders }
      );
    }
    logServerError('trends_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}
