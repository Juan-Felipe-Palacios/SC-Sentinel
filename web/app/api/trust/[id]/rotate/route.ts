// web/app/api/trust/[id]/rotate/route.ts
// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth/resolve';
import { recordAdminAudit } from '@/lib/auth/audit';
import { rotateTrustPage } from '@/lib/trust/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const check = await authorize(request, { requiredRole: 'admin', allowGuest: false });
  if (!check.ok) return check.response;
  if (check.auth.role === 'guest') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const actor = check.auth.principal;
  const { id } = await context.params;
  const rotated = await rotateTrustPage(id);
  if (!rotated) return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStoreHeaders });
  await recordAdminAudit({
    request,
    actor,
    action: 'trust.rotate',
    targetType: 'trust_page',
    targetId: id,
  });
  return NextResponse.json({ id, token: rotated.token, url: `/p/${rotated.token}` }, { headers: noStoreHeaders });
}
