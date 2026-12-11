// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Disparo del análisis IA al terminar un lote de ingest (SYNC-30).
//
// El disparador principal es el ingest: cuando una o más ventanas nuevas se
// persisten, se agenda el pipeline con `after()` para que corra después de la
// respuesta. El dedup real vive en `runAnalysisPipeline` (`minIntervalMs` y
// `facts_hash`): varias ventanas seguidas no generan más de un insight por
// intervalo. El cron externo (`ai-cron.yml`) queda como respaldo.

import { after } from 'next/server';
import { AI_CRON_MIN_INTERVAL_MS, runAiPipeline } from '@/lib/ai';
import { logServerError } from '@/lib/logging/error';

/**
 * Agenda el análisis IA tras una petición de ingest con datos nuevos.
 * Best-effort: nunca afecta la respuesta del ingest. Fuera de una petición
 * (tests, scripts) `after()` no tiene contexto y se omite.
 */
export function scheduleAiAfterIngest(deviceId: string): void {
  try {
    after(async () => {
      try {
        const result = await runAiPipeline(deviceId, undefined, 'es', {
          minIntervalMs: AI_CRON_MIN_INTERVAL_MS,
        });
        console.log(
          JSON.stringify({
            event: 'ai_after_ingest',
            device_id: deviceId,
            status: result.status,
            ai_insights_id: result.insight?.id,
          })
        );
      } catch (error) {
        logServerError('ai_after_ingest_failed', error, { includeMessage: true });
      }
    });
  } catch {
    // Sin contexto de petición no hay `after`; el cron externo lo cubre.
  }
}
