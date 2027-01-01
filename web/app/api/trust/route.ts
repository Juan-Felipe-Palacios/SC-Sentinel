// web/app/api/trust/route.ts
// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Solo admin (guest 403). GET lista, POST crea, DELETE revoca.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorize } from '@/lib/auth/resolve';
import { recordAdminAudit } from '@/lib/auth/audit';
import type { SessionPrincipal } from '@/lib/auth/session';
import { createTrustPage, listTrustPages, revokeTrustPage } from '@/lib/trust/queries';
import { logServerError } from '@/lib/logging/error';
import { enqueueSiemEvent } from '@/lib/siem/outbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

const CreateTrustSchema = z.object({
  device_id: z.string().trim().min(1).max(120),
  label: z.string().trim().max(120).optional(),
  expires_at: z.string().datetime().optional(),
}).strict();

type TrustAdmin = { denied: NextResponse } | { principal: SessionPrincipal };

async function requireAdmin(request: NextRequest): Promise<TrustAdmin> {
  const check = await authorize(request, { requiredRole: 'admin', allowGuest: false });
  if (check.ok && check.auth.role !== 'guest') {
    return { principal: check.auth.principal };
  }
  const denied = check.ok
    ? NextResponse.json({ error: 'forbidden' }, { status: 403, headers: noStoreHeaders })
    : check.response;
  try {
    await enqueueSiemEvent({
      eventType: 'trust.denied',
      data: {
        reason: denied.status === 401 ? 'admin_unauthorized' : 'admin_forbidden',
        occurred_at: new Date().toISOString(),
      },
    });
  } catch {
    // best-effort: no bloquear la denegación
  }
  return { denied };
}

export async function GET(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ('denied' in auth) return auth.denied;
  return NextResponse.json({ pages: await listTrustPages() }, { headers: noStoreHeaders });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ('denied' in auth) return auth.denied;
  let body: unknown = {};
  try {
    const text = await request.text();
    body = text ? JSON.parse(text) : {};
  } catch {
    return NextResponse.json({ error: 'bad_request', message: 'El cuerpo debe ser JSON válido.' }, { status: 400, headers: noStoreHeaders });
  }
  const parsed = CreateTrustSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'bad_request', message: 'device_id inválido.' }, { status: 400, headers: noStoreHeaders });
  }
  try {
    const expiresAt = parsed.data.expires_at ? new Date(parsed.data.expires_at) : undefined;
    const created = await createTrustPage(parsed.data.device_id, parsed.data.label, expiresAt);
    await recordAdminAudit({
      request,
      actor: auth.principal,
      action: 'trust.create',
      targetType: 'trust_page',
      targetId: created.id,
    });
    return NextResponse.json({ id: created.id, token: created.token, url: `/p/${created.token}` }, { headers: noStoreHeaders });
  } catch (error) {
    logServerError('trust_page_create_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAdmin(request);
  if ('denied' in auth) return auth.denied;
  const id = new URL(request.url).searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'bad_request', message: 'Falta el parámetro id.' }, { status: 400, headers: noStoreHeaders });
  const revoked = await revokeTrustPage(id);
  if (!revoked) return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStoreHeaders });
  await recordAdminAudit({
    request,
    actor: auth.principal,
    action: 'trust.revoke',
    targetType: 'trust_page',
    targetId: id,
  });
  return NextResponse.json({ ok: true }, { headers: noStoreHeaders });
}
