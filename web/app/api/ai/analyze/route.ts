// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// POST /api/ai/analyze — desencadena procesamiento bajo Admin (§5.3):
// <5 min sin facts nuevos ⇒ 200 {cached:true}; cadena agotada ⇒ 200 {status:"degraded"}.

import { NextRequest, NextResponse } from 'next/server';
import { authorize } from '@/lib/auth/resolve';
import { resolveDeviceId } from '@/lib/query/device';
import { parseAiLanguage, runAiPipeline } from '@/lib/ai';
import { logServerError } from '@/lib/logging/error';
import { checkRateLimit } from '@/lib/rate-limit/ingest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// La cadena puede intentar varios modelos/proveedores antes del fallback determinista.
export const maxDuration = 60;

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };
const AI_ANALYZE_PER_MINUTE = 6;
const AI_ANALYZE_BURST = 3;

export async function POST(request: NextRequest) {
  const check = await authorize(request, { requiredRole: 'operator', allowGuest: false });
  if (!check.ok) return check.response;

  // Mitigación por sesión en memoria (sin DB): evita ráfagas sobre los créditos
  // de IA. En serverless es por instancia, no una cuota global (ADR-0011/M4).
  const actorKey =
    check.auth.role === 'guest'
      ? `guest:${check.auth.guest.tokenId}`
      : `${check.auth.role}:${check.auth.principal.operatorId ?? 'admin'}`;
  const limit = checkRateLimit(`ai:analyze:${actorKey}`, AI_ANALYZE_PER_MINUTE, AI_ANALYZE_BURST);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'rate_limited', message: 'Demasiados análisis seguidos. Reintentá en unos segundos.' },
      {
        status: 429,
        headers: {
          ...noStoreHeaders,
          'Retry-After': String(Math.max(1, limit.retryAfterSeconds ?? 1)),
        },
      }
    );
  }

  try {
    const deviceId = await resolveDeviceId(undefined);
    if (!deviceId) {
      return NextResponse.json(
        { status: 'no_data', insight: null },
        { status: 200, headers: noStoreHeaders }
      );
    }

    // El panel IA permite pedir el análisis en español (por defecto) o en inglés.
    const language = parseAiLanguage(new URL(request.url).searchParams.get('lang'));
    const result = await runAiPipeline(deviceId, undefined, language);

    if (result.status === 'cached') {
      return NextResponse.json(
        { cached: true, insight: result.insight },
        { status: 200, headers: noStoreHeaders }
      );
    }

    return NextResponse.json(
      { status: result.status, insight: result.insight },
      { status: 200, headers: noStoreHeaders }
    );
  } catch (error) {
    logServerError('ai_analyze_failed', error);
    return NextResponse.json(
      { error: 'internal_error' },
      { status: 500, headers: noStoreHeaders }
    );
  }
}
