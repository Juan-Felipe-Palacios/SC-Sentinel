// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// POST /api/devices/enroll — alta manual de device (ADR-0010, M3.1).
// El token en claro se devuelve una única vez; en la base solo queda su SHA-256.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorize } from '@/lib/auth/resolve';
import { recordAdminAudit } from '@/lib/auth/audit';
import { enrollDevice } from '@/lib/query/devices';
import { logServerError } from '@/lib/logging/error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

const EnrollSchema = z.object({
  name: z.string().trim().max(120).optional(),
});

export async function POST(request: NextRequest) {
  const check = await authorize(request, { requiredRole: 'admin', allowGuest: false });
  if (!check.ok) return check.response;
  if (check.auth.role === 'guest') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const actor = check.auth.principal;

  let body: unknown = {};
  try {
    const text = await request.text();
    body = text ? JSON.parse(text) : {};
  } catch {
    return NextResponse.json({ error: 'bad_request' }, { status: 400, headers: noStoreHeaders });
  }

  const parsed = EnrollSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'bad_request', message: parsed.error.issues[0]?.message ?? 'name inválido' },
      { status: 400, headers: noStoreHeaders }
    );
  }

  try {
    const enrollment = await enrollDevice({ name: parsed.data.name ?? null });
    await recordAdminAudit({
      request,
      actor,
      action: 'device.enroll',
      targetType: 'device',
      targetId: enrollment.device.id,
    });
    return NextResponse.json(
      {
        device_id: enrollment.device.id,
        token: enrollment.token,
        device: enrollment.device,
      },
      { status: 201, headers: noStoreHeaders }
    );
  } catch (error) {
    logServerError('device_enroll_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}
