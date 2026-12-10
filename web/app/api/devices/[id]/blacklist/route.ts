// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// GET /api/devices/[id]/blacklist — lectura de la blacklist gestionada para el
// agente. Autenticación por Bearer del device (no cookie), solo del propio
// device, solo lectura y sin `note`: un token filtrado no puede leer qué
// direcciones vigila la organización ni envenenar el detector.
// El contrato vive en docs/contracts/device-blacklist.v1.md.

import { NextRequest, NextResponse } from 'next/server';
import { authenticateDeviceToken } from '@/lib/auth/device';
import {
  listManagedEntriesPage,
  managedBlacklistEtag,
  managedEntriesMeta,
} from '@/lib/query/blacklist-managed';
import { logServerError } from '@/lib/logging/error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const auth = await authenticateDeviceToken(request.headers.get('authorization'));
  if (!auth.valid) {
    return NextResponse.json(
      { error: auth.error ?? 'unauthorized' },
      { status: auth.error === 'forbidden' ? 403 : 401, headers: noStoreHeaders }
    );
  }

  // El token del device solo puede leer su propia lista.
  if (auth.deviceId !== id) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403, headers: noStoreHeaders });
  }

  try {
    const meta = await managedEntriesMeta(id);
    const etag = managedBlacklistEtag(meta);

    if (request.headers.get('if-none-match') === etag) {
      return new NextResponse(null, { status: 304, headers: { ETag: etag, ...noStoreHeaders } });
    }

    const page = await listManagedEntriesPage(id, {
      cursor: request.nextUrl.searchParams.get('cursor'),
    });
    const updatedAt = meta.updated_at;
    const version = updatedAt ? Math.floor(new Date(updatedAt).getTime() / 1000) : 0;

    return NextResponse.json(
      {
        version,
        etag,
        count: meta.count,
        entries: page.entries,
        updated_at: updatedAt,
        next_cursor: page.nextCursor,
      },
      { status: 200, headers: { ETag: etag, ...noStoreHeaders } }
    );
  } catch (error) {
    logServerError('device_blacklist_read_failed', error);
    return NextResponse.json(
      { error: 'internal_error' },
      { status: 500, headers: noStoreHeaders }
    );
  }
}
