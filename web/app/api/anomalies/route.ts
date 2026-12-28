// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// GET /api/anomalies — lista de candidatos (operator y admin, Fase 10).

import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth/resolve';
import { featureNotFoundResponse, isFeatureEnabled } from '@/lib/config/flags';
import { listAnomalies } from '@/lib/query/anomalies';
import { logServerError } from '@/lib/logging/error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

export async function GET(request: NextRequest) {
  if (!isFeatureEnabled('FEATURE_ML')) return featureNotFoundResponse('FEATURE_ML');
  const check = await authorize(request, { requiredRole: 'operator', allowGuest: false });
  if (!check.ok) return check.response;

  try {
    const anomalies = await listAnomalies();
    return NextResponse.json({ anomalies }, { status: 200, headers: noStoreHeaders });
  } catch (error) {
    logServerError('anomalies_list_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}
