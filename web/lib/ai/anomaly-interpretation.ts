// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Interpretación acotada de candidatos de anomalía (Fase 10, ADR-0038).
// Reutiliza el proveedor OpenRouter ya configurado; sin key no interpreta.
// Límites: timeout 10 s, un reintento, 50/día y 10 por lote.

import { z } from 'zod';
import { after } from 'next/server';
import { defaultQueryDb, type QueryDb } from '@/lib/query/db-rows';
import {
  countInterpretationsToday,
  listUninterpretedAnomalies,
  saveAnomalyInterpretation,
  type AnomalyCandidateRecord,
  type AnomalyInterpretation,
} from '@/lib/query/anomalies';
import { logServerError } from '@/lib/logging/error';

export const ANOMALY_INTERPRETATION_TIMEOUT_MS = 10_000;
export const ANOMALY_INTERPRETATION_DAILY_LIMIT = 50;
export const ANOMALY_INTERPRETATION_BATCH_LIMIT = 10;
const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

export const AnomalyInterpretationSchema = z
  .object({
    summary: z.string().trim().min(1).max(1000),
    severity: z.enum(['low', 'medium', 'high', 'critical']),
    confidence: z.number().min(0).max(1),
  })
  .strict();

export interface InterpretOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  now?: Date;
}

function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function callModel(
  candidate: AnomalyCandidateRecord,
  options: InterpretOptions
): Promise<AnomalyInterpretation | null> {
  const env = options.env ?? process.env;
  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return null;
  const model = env.AI_MODELS?.split(',')[0]?.trim() || 'openrouter/free';
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const body = JSON.stringify({
    model,
    temperature: 0.2,
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'system',
        content:
          'Sos un analista SOC. Interpretá el candidato de anomalía usando solo los agregados dados, sin inventar datos ni tasas. Respondé JSON con summary (texto breve), severity (low|medium|high|critical) y confidence (0..1).',
      },
      {
        role: 'user',
        content: JSON.stringify({
          score: candidate.score,
          window_start: candidate.window_start,
          signals: candidate.signals,
        }),
      },
    ],
  });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetchImpl(OPENROUTER_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(ANOMALY_INTERPRETATION_TIMEOUT_MS),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
      };
      const content = json.choices?.[0]?.message?.content;
      if (typeof content !== 'string') continue;
      const parsed = AnomalyInterpretationSchema.safeParse(extractJson(content));
      if (parsed.success) return parsed.data;
    } catch {
      // Un reintento más; luego se devuelve null sin afectar la alerta local.
    }
  }
  return null;
}

/** Interpreta hasta 10 candidatos pendientes respetando el presupuesto diario. */
export async function interpretPendingAnomalies(
  database: QueryDb = defaultQueryDb,
  options: InterpretOptions = {}
): Promise<{ interpreted: number; deferred: number; skippedBudget: boolean }> {
  const now = options.now ?? new Date();
  const used = await countInterpretationsToday(database, now);
  if (used >= ANOMALY_INTERPRETATION_DAILY_LIMIT) {
    return { interpreted: 0, deferred: 0, skippedBudget: true };
  }
  const remaining = ANOMALY_INTERPRETATION_DAILY_LIMIT - used;
  const batchLimit = Math.min(ANOMALY_INTERPRETATION_BATCH_LIMIT, remaining);
  const pending = await listUninterpretedAnomalies(batchLimit, database);
  let interpreted = 0;
  for (const candidate of pending) {
    const result = await callModel(candidate, options);
    if (!result) continue;
    await saveAnomalyInterpretation(candidate.id, result, database);
    interpreted += 1;
  }
  return { interpreted, deferred: Math.max(0, pending.length - interpreted), skippedBudget: false };
}

/** Agenda la interpretación tras el ingest sin bloquear la respuesta. */
export function scheduleAnomalyInterpretation(): void {
  try {
    after(async () => {
      try {
        await interpretPendingAnomalies();
      } catch (error) {
        logServerError('anomaly_interpretation_failed', error, { includeMessage: true });
      }
    });
  } catch {
    // Sin contexto de petición (tests/scripts): no hay nada que agendar.
  }
}
