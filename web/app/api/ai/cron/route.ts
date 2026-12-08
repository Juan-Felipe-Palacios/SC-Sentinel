// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// POST /api/ai/cron — análisis por lotes externo (§5.4): x-cron-secret (Plan B) o Bearer.
// GET devuelve 404 (Vercel Cron no debe golpear esta ruta).
// NO agregar a vercel.json (D1): corre vía cron externo (cron-job.org) cada ~30 min.

import { NextRequest, NextResponse } from 'next/server';
import { safeEqual } from '@/lib/auth/secrets';
import { resolveDeviceId } from '@/lib/query/device';
import { AI_CRON_MIN_INTERVAL_MS, checkDailyBudget, runAiPipeline } from '@/lib/ai';
import { runIngestWatch, type WatchResult } from '@/lib/health/ingest-watch';
import { errorCode, logServerError } from '@/lib/logging/error';
import { classifyOperationalError, isUnavailableCode } from '@/lib/errors/classify';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };

function checkSecret(request: NextRequest): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) return false;

  const header = request.headers.get('x-cron-secret');
  if (header && safeEqual(header, expected)) return true;

  const auth = request.headers.get('authorization')?.trim();
  if (auth?.startsWith('Bearer ')) {
    const token = auth.slice('Bearer '.length).trim();
    if (token && safeEqual(token, expected)) return true;
  }
  return false;
}

function notFound(): NextResponse {
  return NextResponse.json({ error: 'not_found' }, { status: 404, headers: noStoreHeaders });
}

export async function GET(): Promise<NextResponse> {
  return notFound();
}

export async function POST(request: NextRequest) {
  if (!checkSecret(request)) {
    return NextResponse.json(
      { error: 'unauthorized' },
      { status: 401, headers: noStoreHeaders }
    );
  }

  try {
    // 0) Frescura del ingest antes que nada: un silencio del agente no debe
    // quedar oculto por la cuota de IA agotada (402 de Neon), que es justo uno
    // de los casos en los que los datos dejan de llegar. Best-effort: si el
    // chequeo falla, el cron continúa con el análisis de IA.
    let ingest: WatchResult | null = null;
    let deviceId: string | null = null;
    try {
      deviceId = await resolveDeviceId(undefined);
      if (deviceId) ingest = await runIngestWatch(deviceId);
    } catch (watchError) {
      console.warn(
        JSON.stringify({
          event: 'ingest_watch_failed',
          code: classifyOperationalError(watchError),
        })
      );
    }

    // 1) Presupuesto antes de consultar ventanas: si no queda cuota, no se
    // hacen consultas de datos. Con presupuesto 0 no consulta.
    const budget = await checkDailyBudget();
    if (budget.exhausted) {
      console.warn(
        JSON.stringify({ event: 'ai_budget_exhausted', used: budget.used, budget: budget.budget })
      );
      return NextResponse.json(
        { ok: true, status: 'budget_exhausted', ingest },
        { status: 200, headers: noStoreHeaders }
      );
    }

    // 2) Análisis por lotes (el device ya se resolvió para el chequeo de frescura).
    if (!deviceId) {
      console.log(JSON.stringify({ event: 'ai_cron', status: 'no_data' }));
      return NextResponse.json(
        { ok: true, status: 'no_data', ingest },
        { status: 200, headers: noStoreHeaders }
      );
    }

    const started = Date.now();
    // Modo cron: dedup por intervalo (15 min) + salida temprana si no hay
    // datos nuevos desde el último insight (Estrategias A y B).
    const result = await runAiPipeline(deviceId, undefined, 'es', {
      minIntervalMs: AI_CRON_MIN_INTERVAL_MS,
      skipBudgetCheck: true,
    });

    console.log(
      JSON.stringify({
        event: 'ai_cron',
        status: result.status,
        device_id: deviceId,
        ingest_level: ingest?.level,
        ingest_webhook: ingest?.webhook,
        facts_hash: result.insight?.facts_hash,
        ai_insights_id: result.insight?.id,
        duration_ms: Date.now() - started,
      })
    );

    return NextResponse.json(
      { ok: true, status: result.status, insight: result.insight, ingest },
      { status: 200, headers: noStoreHeaders }
    );
  } catch (error) {
    // Solo el código operativo: nada de SQL, parámetros, URLs ni payloads.
    // El nombre del error (errorCode) se incluye en la respuesta para diagnóstico;
    // el mensaje completo va solo a los logs de Vercel (includeMessage).
    // `code` es el código clasificado (db_quota, db_unavailable, …): permite que
    // el disparador externo distinga la cuota agotada de una caída real sin
    // interpretar el mensaje.
    const code = classifyOperationalError(error);
    const name = errorCode(error);
    logServerError('ai_cron_failed', error, { code, includeMessage: true });
    return NextResponse.json(
      { error: 'internal_error', error_name: name, code },
      { status: isUnavailableCode(code) ? 503 : 500, headers: noStoreHeaders }
    );
  }
}
