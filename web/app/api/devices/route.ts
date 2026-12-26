// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// GET /api/devices — sin `fields` es solo admin. Con `fields=id,name` es
// lectura para operator y admin (máximo 20 devices activos, ordenados por nombre).

import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth/resolve';
import { listDevices } from '@/lib/query/devices';
import { logServerError } from '@/lib/logging/error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

export async function GET(request: NextRequest) {
  const fields = request.nextUrl.searchParams.get('fields');
  const requiredRole = fields === null ? 'admin' : 'operator';
  const check = await authorize(request, { requiredRole, allowGuest: false });
  if (!check.ok) return check.response;

  if (fields === null) {
    try {
      const devices = await listDevices();
      return NextResponse.json({ devices }, { status: 200, headers: noStoreHeaders });
    } catch (error) {
      logServerError('devices_list_failed', error);
      return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
    }
  }

  if (fields !== 'id,name') {
    return NextResponse.json(
      { error: 'bad_request', message: 'fields solo admite id,name.' },
      { status: 400, headers: noStoreHeaders }
    );
  }

  try {
    const devices = await listDevices();
    const active = devices
      .filter((device) => device.status !== 'revoked')
      .map(({ id, name }) => ({ id, name }))
      .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
    if (active.length > 20) {
      return NextResponse.json(
        { error: 'bad_request', message: 'fields=id,name admite como máximo 20 devices.' },
        { status: 400, headers: noStoreHeaders }
      );
    }
    return NextResponse.json({ devices: active }, { status: 200, headers: noStoreHeaders });
  } catch (error) {
    logServerError('devices_list_failed', error);
    return NextResponse.json({ error: 'internal_error' }, { status: 500, headers: noStoreHeaders });
  }
}
