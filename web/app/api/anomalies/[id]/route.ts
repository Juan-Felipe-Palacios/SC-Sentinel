// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// PATCH /api/anomalies/[id] — decisión admin (approved/rejected), Fase 10.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorize } from '@/lib/auth/resolve';
import { recordAdminAudit } from '@/lib/auth/audit';
import { featureNotFoundResponse, isFeatureEnabled } from '@/lib/config/flags';
import { updateAnomalyDecision } from '@/lib/query/anomalies';
import { logServerError } from '@/lib/logging/error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };
const DecisionSchema = z.object({ decision: z.enum(['approved', 'rejected']) }).strict();

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!isFeatureEnabled('FEATURE_ML')) return featureNotFoundResponse('FEATURE_ML');
  const check = await authorize(request, { requiredRole: 'admin', allowGuest: false });
  if (!check.ok) return check.response;
  if (check.auth.role === 'guest') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const actor = check.auth.principal;

  const rawId = (await params).id;
  if (!/^\d+$/.test(rawId)) {
    return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStoreHeaders });
  }
  const id = Number(rawId);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'bad_request', message: 'El cuerpo debe ser JSON válido.' },
      { status: 400, headers: noStoreHeaders }
    );
  }
  const parsed = DecisionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'bad_request', message: 'decision debe ser approved o rejected.' },
      { status: 400, headers: noStoreHeaders }
    );
  }

  try {
    const anomaly = await updateAnomalyDecision(id, parsed.data.decision);
    if (!anomaly) {
      return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStoreHeaders });
    }
    await recordAdminAudit({
      request,
      actor,
      action: 'anomaly.decision',
      targetType: 'anomaly_candidate',
      targetId: rawId,
      details: { decision: parsed.data.decision },
    });
    return NextResponse.json({ anomaly }, { status: 200, headers: noStoreHeaders });
  } catch (error) {
    logServerError('anomaly_decision_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}
