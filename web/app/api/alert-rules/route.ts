// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// /api/alert-rules — CRUD de reglas configurables (Fase 8, ADR-0037).
// GET: operator y admin (lectura). POST: solo admin.

import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth/resolve';
import { recordAdminAudit } from '@/lib/auth/audit';
import { featureNotFoundResponse, isFeatureEnabled } from '@/lib/config/flags';
import {
  AlertRuleInputSchema,
} from '@/lib/schemas/alert-rules';
import {
  AlertRuleLimitError,
  AlertRuleNameConflictError,
  createAlertRule,
  isForeignKeyViolation,
  listAlertRules,
} from '@/lib/alerts/rules';
import { logServerError } from '@/lib/logging/error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

export async function GET(request: NextRequest) {
  if (!isFeatureEnabled('FEATURE_ALERT_RULES')) return featureNotFoundResponse('FEATURE_ALERT_RULES');
  const check = await authorize(request, { requiredRole: 'operator', allowGuest: false });
  if (!check.ok) return check.response;

  try {
    const rules = await listAlertRules();
    return NextResponse.json({ rules }, { status: 200, headers: noStoreHeaders });
  } catch (error) {
    logServerError('alert_rules_list_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}

export async function POST(request: NextRequest) {
  if (!isFeatureEnabled('FEATURE_ALERT_RULES')) return featureNotFoundResponse('FEATURE_ALERT_RULES');
  const check = await authorize(request, { requiredRole: 'admin', allowGuest: false });
  if (!check.ok) return check.response;
  if (check.auth.role === 'guest') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const actor = check.auth.principal;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'bad_request', message: 'El cuerpo debe ser JSON válido.' },
      { status: 400, headers: noStoreHeaders }
    );
  }

  const parsed = AlertRuleInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'bad_request', message: parsed.error.issues[0]?.message ?? 'Regla inválida.' },
      { status: 400, headers: noStoreHeaders }
    );
  }

  try {
    const rule = await createAlertRule(parsed.data);
    await recordAdminAudit({
      request,
      actor,
      action: 'alert_rule.create',
      targetType: 'alert_rule',
      targetId: String(rule.id),
    });
    return NextResponse.json({ rule }, { status: 201, headers: noStoreHeaders });
  } catch (error) {
    if (error instanceof AlertRuleLimitError) {
      return NextResponse.json(
        { error: 'bad_request', message: 'Límite de 50 reglas alcanzado.' },
        { status: 400, headers: noStoreHeaders }
      );
    }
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
    logServerError('alert_rule_create_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}
