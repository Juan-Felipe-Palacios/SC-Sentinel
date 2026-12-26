// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// DELETE /api/blacklist/[id] — elimina una entrada manual. Solo admin.
// No hay PUT/PATCH: editar equivale a borrar y crear.

import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth/resolve';
import { deleteManagedEntry } from '@/lib/query/blacklist-managed';
import { logServerError } from '@/lib/logging/error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const check = await authorize(request, { requiredRole: 'admin', allowGuest: false });
  if (!check.ok) return check.response;

  const { id } = await params;
  const deviceId = request.nextUrl.searchParams.get('device_id')?.trim() ?? '';
  if (!id || id.length > 128 || !deviceId || deviceId.length > 128) {
    return NextResponse.json({ error: 'bad_request' }, { status: 400, headers: noStoreHeaders });
  }

  try {
    const deleted = await deleteManagedEntry(id, deviceId);
    if (!deleted) {
      return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStoreHeaders });
    }
    return NextResponse.json({ deleted: true, id }, { status: 200, headers: noStoreHeaders });
  } catch (error) {
    logServerError('blacklist_managed_delete_failed', error);
    return NextResponse.json(
      { error: 'internal_error' },
      { status: 500, headers: noStoreHeaders }
    );
  }
}
