// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// /api/alert-rules/[id] — GET operator; PATCH/DELETE solo admin (Fase 8).

import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth/resolve';
import { recordAdminAudit } from '@/lib/auth/audit';
import { featureNotFoundResponse, isFeatureEnabled } from '@/lib/config/flags';
import { AlertRuleUpdateSchema } from '@/lib/schemas/alert-rules';
import {
  AlertRuleNameConflictError,
  deleteAlertRule,
  getAlertRule,
  isForeignKeyViolation,
  updateAlertRule,
} from '@/lib/alerts/rules';
import { logServerError } from '@/lib/logging/error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

function parseId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function notFound() {
  return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStoreHeaders });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!isFeatureEnabled('FEATURE_ALERT_RULES')) return featureNotFoundResponse('FEATURE_ALERT_RULES');
  const check = await authorize(request, { requiredRole: 'operator', allowGuest: false });
  if (!check.ok) return check.response;

  const id = parseId((await params).id);
  if (id === null) return notFound();
  try {
    const rule = await getAlertRule(id);
    if (!rule) return notFound();
    return NextResponse.json({ rule }, { status: 200, headers: noStoreHeaders });
  } catch (error) {
    logServerError('alert_rule_get_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!isFeatureEnabled('FEATURE_ALERT_RULES')) return featureNotFoundResponse('FEATURE_ALERT_RULES');
  const check = await authorize(request, { requiredRole: 'admin', allowGuest: false });
  if (!check.ok) return check.response;
  if (check.auth.role === 'guest') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const actor = check.auth.principal;

  const id = parseId((await params).id);
  if (id === null) return notFound();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'bad_request', message: 'El cuerpo debe ser JSON válido.' },
      { status: 400, headers: noStoreHeaders }
    );
  }
  const parsed = AlertRuleUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'bad_request', message: parsed.error.issues[0]?.message ?? 'Regla inválida.' },
      { status: 400, headers: noStoreHeaders }
    );
  }

  try {
    const rule = await updateAlertRule(id, parsed.data);
    if (!rule) return notFound();
    await recordAdminAudit({
      request,
      actor,
      action: 'alert_rule.update',
      targetType: 'alert_rule',
      targetId: String(id),
    });
    return NextResponse.json({ rule }, { status: 200, headers: noStoreHeaders });
  } catch (error) {
    if (error instanceof AlertRuleNameConflictError) {
      return NextResponse.json(
        { error: 'conflict', message: 'Ya existe una regla con ese nombre.' },
        { status: 409, headers: noStoreHeaders }
      );
    }
    if (isForeignKeyViolation(error)) {
      return NextResponse.json(
        { error: 'bad_request', message: 'El device indicado no existe.' },
        { status: 400, headers: noStoreHeaders }
      );
    }
    logServerError('alert_rule_update_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if (!isFeatureEnabled('FEATURE_ALERT_RULES')) return featureNotFoundResponse('FEATURE_ALERT_RULES');
  const check = await authorize(request, { requiredRole: 'admin', allowGuest: false });
  if (!check.ok) return check.response;
  if (check.auth.role === 'guest') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const actor = check.auth.principal;

  const id = parseId((await params).id);
  if (id === null) return notFound();

  try {
    const removed = await deleteAlertRule(id);
    if (!removed) return notFound();
    await recordAdminAudit({
      request,
      actor,
      action: 'alert_rule.delete',
      targetType: 'alert_rule',
      targetId: String(id),
    });
    return NextResponse.json({ ok: true }, { status: 200, headers: noStoreHeaders });
  } catch (error) {
    logServerError('alert_rule_delete_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}
