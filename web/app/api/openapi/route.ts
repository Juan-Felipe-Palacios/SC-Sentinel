// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// GET /api/openapi — sirve el contrato YAML (solo admin, Fase 11).

import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth/resolve';
import { featureNotFoundResponse, isFeatureEnabled } from '@/lib/config/flags';
import {
  OPENAPI_CACHE_CONTROL,
  OPENAPI_CONTENT_TYPE,
  readOpenApiYaml,
} from '@/lib/api/openapi';
import { logServerError } from '@/lib/logging/error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  if (!isFeatureEnabled('FEATURE_OPENAPI')) return featureNotFoundResponse('FEATURE_OPENAPI');
  const check = await authorize(request, { requiredRole: 'admin', allowGuest: false });
  if (!check.ok) return check.response;

  try {
    return new NextResponse(readOpenApiYaml(), {
      status: 200,
      headers: {
        'Content-Type': OPENAPI_CONTENT_TYPE,
        'Cache-Control': OPENAPI_CACHE_CONTROL,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    logServerError('openapi_read_failed', error);
    return NextResponse.json(
      { error: 'internal_error' },
      { status: 500, headers: { 'Cache-Control': 'no-store, max-age=0' } }
    );
  }
}
