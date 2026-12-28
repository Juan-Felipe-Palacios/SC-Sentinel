// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// POST /api/anomalies/reset — reinicia la línea base de un device (admin, Fase 10).

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorize } from '@/lib/auth/resolve';
import { featureNotFoundResponse, isFeatureEnabled } from '@/lib/config/flags';
import { requestBaselineReset } from '@/lib/query/anomalies';
import { logServerError } from '@/lib/logging/error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };
const ResetSchema = z.object({ device_id: z.string().trim().min(1).max(128) }).strict();

export async function POST(request: NextRequest) {
  if (!isFeatureEnabled('FEATURE_ML')) return featureNotFoundResponse('FEATURE_ML');
  const check = await authorize(request, { requiredRole: 'admin', allowGuest: false });
  if (!check.ok) return check.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'bad_request', message: 'El cuerpo debe ser JSON válido.' },
      { status: 400, headers: noStoreHeaders }
    );
  }
  const parsed = ResetSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'bad_request', message: 'device_id es obligatorio.' },
      { status: 400, headers: noStoreHeaders }
    );
  }

  try {
    const command = await requestBaselineReset(parsed.data.device_id);
    if (!command) {
      return NextResponse.json({ error: 'bad_request' }, { status: 400, headers: noStoreHeaders });
    }
    return NextResponse.json({ ok: true, id: command.id }, { status: 201, headers: noStoreHeaders });
  } catch (error) {
    if (error instanceof Error && /foreign key/i.test(`${error.message} ${String((error as Error & { cause?: unknown }).cause ?? '')}`)) {
      return NextResponse.json(
        { error: 'bad_request', message: 'El device indicado no existe.' },
        { status: 400, headers: noStoreHeaders }
      );
    }
    logServerError('anomaly_reset_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}
