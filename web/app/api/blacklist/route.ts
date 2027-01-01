// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// GET /api/blacklist — lectura para operator y admin.
// POST /api/blacklist — alta de entrada gestionada (solo admin).
// La cookie de visitante recibe 403. El nodo la descarga por
// /api/devices/[id]/blacklist (Bearer del device, solo lectura, sin `note`).

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorize } from '@/lib/auth/resolve';
import { recordAdminAudit } from '@/lib/auth/audit';
import {
  createManagedEntry,
  listManagedEntries,
} from '@/lib/query/blacklist-managed';
import { normalizeIpOrCidr } from '@/lib/schemas/blacklist';
import { logServerError } from '@/lib/logging/error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

const CreateManagedEntrySchema = z
  .object({
    device_id: z.string().min(1).max(128),
    ip_or_cidr: z.string().min(1).max(64),
    source: z.literal('manual').optional(),
    note: z.string().max(240).optional(),
  })
  .strict();

export async function GET(request: NextRequest) {
  const check = await authorize(request, { requiredRole: 'operator', allowGuest: false });
  if (!check.ok) return check.response;

  const deviceId = request.nextUrl.searchParams.get('device_id');
  if (!deviceId || deviceId.length > 128) {
    return NextResponse.json(
      { error: 'bad_request', message: 'device_id es obligatorio.' },
      { status: 400, headers: noStoreHeaders }
    );
  }

  try {
    const entries = await listManagedEntries(deviceId);
    return NextResponse.json(
      { device_id: deviceId, count: entries.length, entries },
      { status: 200, headers: noStoreHeaders }
    );
  } catch (error) {
    logServerError('blacklist_managed_list_failed', error);
    return NextResponse.json(
      { error: 'internal_error' },
      { status: 500, headers: noStoreHeaders }
    );
  }
}

export async function POST(request: NextRequest) {
  const check = await authorize(request, { requiredRole: 'admin', allowGuest: false });
  if (!check.ok) return check.response;
  if (check.auth.role === 'guest') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const actor = check.auth.principal;

  const body = await request.json().catch(() => null);
  const parsed = CreateManagedEntrySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'bad_request', message: 'Cuerpo inválido: device_id, ip_or_cidr, note.' },
      { status: 400, headers: noStoreHeaders }
    );
  }

  const ipOrCidr = normalizeIpOrCidr(parsed.data.ip_or_cidr);
  if (!ipOrCidr) {
    return NextResponse.json(
      { error: 'bad_request', message: 'ip_or_cidr debe ser una IP o un CIDR válido.' },
      { status: 400, headers: noStoreHeaders }
    );
  }

  try {
    const outcome = await createManagedEntry({
      deviceId: parsed.data.device_id,
      ipOrCidr,
      note: parsed.data.note ?? null,
    });

    switch (outcome.status) {
      case 'created':
        await recordAdminAudit({
          request,
          actor,
          action: 'blacklist.create',
          targetType: 'blacklist_entry',
          targetId: outcome.entry.id,
          details: { device_id: parsed.data.device_id },
        });
        return NextResponse.json(
          { created: true, entry: outcome.entry },
          { status: 201, headers: noStoreHeaders }
        );
      case 'duplicate':
        return NextResponse.json(
          { created: false, duplicate: true },
          { status: 200, headers: noStoreHeaders }
        );
      case 'limit':
        return NextResponse.json(
          { error: 'blacklist_entry_limit' },
          { status: 409, headers: noStoreHeaders }
        );
      case 'device_not_found':
        return NextResponse.json(
          { error: 'not_found' },
          { status: 404, headers: noStoreHeaders }
        );
    }
  } catch (error) {
    logServerError('blacklist_managed_create_failed', error);
    return NextResponse.json(
      { error: 'internal_error' },
      { status: 500, headers: noStoreHeaders }
    );
  }
}
