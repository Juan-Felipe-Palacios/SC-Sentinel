// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Consultas de anomalías y comandos de línea base (Fase 10, ADR-0038).

import { sql } from 'drizzle-orm';
import { alertDeadlines } from '@/lib/alerts/policy';
import { isFeatureEnabled } from '@/lib/config/flags';
import { stableId } from '@/lib/ingest/persist';
import { enqueueSiemEvent } from '@/lib/siem/outbox';
import { defaultQueryDb, isoOrNull, queryRows, type QueryDb } from '@/lib/query/db-rows';
import type { AnomalyCandidate as CandidatePayload } from '@/lib/schemas/ingest';

export const ANOMALY_CANDIDATE_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type AnomalyCandidateStatus = (typeof ANOMALY_CANDIDATE_STATUSES)[number];

export interface AnomalyInterpretation {
  summary: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  confidence: number;
}

export interface AnomalyCandidateRecord {
  id: number;
  device_id: string;
  window_start: string | null;
  signals: CandidatePayload['signals'];
  score: number;
  status: AnomalyCandidateStatus;
  interpretation: AnomalyInterpretation | null;
  created_at: string | null;
}

export interface BaselineCommandRecord {
  id: number;
  action: 'approve' | 'reset';
}

interface CandidateRow {
  id: number | string;
  device_id: string;
  window_start: Date | string | null;
  signals: CandidatePayload['signals'] | string;
  score: number | string;
  status: string;
  interpretation: AnomalyInterpretation | string | null;
  created_at: Date | string | null;
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return (value ?? fallback) as T;
}

function mapRow(row: CandidateRow): AnomalyCandidateRecord {
  const status: AnomalyCandidateStatus =
    row.status === 'approved' || row.status === 'rejected' ? row.status : 'pending';
  return {
    id: Number(row.id),
    device_id: row.device_id,
    window_start: isoOrNull(row.window_start),
    signals: parseJson<CandidatePayload['signals']>(row.signals, []),
    score: Number(row.score),
    status,
    interpretation: row.interpretation
      ? parseJson<AnomalyInterpretation | null>(row.interpretation, null)
      : null,
    created_at: isoOrNull(row.created_at),
  };
}

const COLUMNS = sql`id, device_id, window_start, signals, score, status, interpretation, created_at`;

export async function listAnomalies(
  database: QueryDb = defaultQueryDb,
  limit = 100
): Promise<AnomalyCandidateRecord[]> {
  const safeLimit = Math.min(Math.max(1, limit), 200);
  const rows = await queryRows<CandidateRow>(
    database,
    sql`SELECT ${COLUMNS} FROM anomaly_candidates ORDER BY created_at DESC, id DESC LIMIT ${safeLimit}`
  );
  return rows.map(mapRow);
}

export async function getAnomalyCandidate(
  id: number,
  database: QueryDb = defaultQueryDb
): Promise<AnomalyCandidateRecord | null> {
  const rows = await queryRows<CandidateRow>(
    database,
    sql`SELECT ${COLUMNS} FROM anomaly_candidates WHERE id = ${id} LIMIT 1`
  );
  return rows[0] ? mapRow(rows[0]) : null;
}

function severityForScore(score: number): 'medium' | 'high' | 'critical' {
  const abs = Math.abs(score);
  if (abs >= 5) return 'critical';
  if (abs >= 4.5) return 'high';
  return 'medium';
}

/**
 * Registra un candidato recibido en el ingest y emite la alerta determinista.
 * Sin FEATURE_ML no persiste nada. Devuelve `{ inserted: false }` si ya existía.
 */
export async function registerAnomalyCandidate(
  input: {
    deviceId: string;
    windowId: string;
    windowStart: Date;
    candidate: CandidatePayload;
  },
  database: QueryDb = defaultQueryDb
): Promise<{ id: number | null; inserted: boolean } | null> {
  if (!isFeatureEnabled('FEATURE_ML')) return null;

  const rows = await queryRows<{ id: number | string }>(
    database,
    sql`INSERT INTO anomaly_candidates (device_id, window_start, signals, score)
        VALUES (${input.deviceId}, ${input.windowStart.toISOString()}::timestamptz,
                ${JSON.stringify(input.candidate.signals)}::jsonb, ${input.candidate.score})
        ON CONFLICT (device_id, window_start) DO NOTHING
        RETURNING id`
  );
  const insertedId = rows[0] ? Number(rows[0].id) : null;
  if (insertedId === null) return { id: null, inserted: false };

  const severity = severityForScore(input.candidate.score);
  const deadlines = alertDeadlines(severity, input.windowStart);
  const topSignal = [...input.candidate.signals].sort(
    (a, b) => Math.abs(b.score) - Math.abs(a.score)
  )[0];
  const alertId = stableId('alt', input.windowId, 'anomaly_candidate', String(insertedId));
  try {
    await queryRows(
      database,
      sql`INSERT INTO alerts (id, window_id, device_id, rule_id, severity, title, description, evidence, sla_due_at, expires_at)
          VALUES (${alertId}, ${input.windowId}, ${input.deviceId}, 'anomaly_candidate', ${severity},
                  'Anomalía estadística detectada',
                  ${`La señal ${topSignal?.field ?? 'agregada'} supera la línea base (score ${input.candidate.score.toFixed(2)}).`},
                  ${JSON.stringify({ anomaly_candidate_id: insertedId, signals: input.candidate.signals })}::jsonb,
                  ${deadlines.slaDueAt.toISOString()}::timestamptz,
                  ${deadlines.expiresAt.toISOString()}::timestamptz)
          ON CONFLICT DO NOTHING`
    );
    await enqueueSiemEvent(
      {
        eventType: 'alert.created',
        data: {
          severity,
          event_type: 'anomaly_candidate',
          count: 1,
          window_start: input.windowStart.toISOString(),
        },
        deviceId: input.deviceId,
      },
      database
    );
  } catch {
    // La alerta determinista es best-effort tras persistir el candidato.
  }
  return { id: insertedId, inserted: true };
}

export async function saveAnomalyInterpretation(
  id: number,
  interpretation: AnomalyInterpretation,
  database: QueryDb = defaultQueryDb
): Promise<void> {
  await queryRows(
    database,
    sql`UPDATE anomaly_candidates
        SET interpretation = ${JSON.stringify(interpretation)}::jsonb
        WHERE id = ${id}`
  );
}

export async function countInterpretationsToday(
  database: QueryDb = defaultQueryDb,
  now: Date = new Date()
): Promise<number> {
  const todayUtc = `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
  const rows = await queryRows<{ total: number | string | null }>(
    database,
    sql`SELECT count(*)::int AS total FROM anomaly_candidates
        WHERE interpretation IS NOT NULL AND created_at >= ${todayUtc}::timestamptz`
  );
  return Number(rows[0]?.total ?? 0);
}

export async function listUninterpretedAnomalies(
  limit: number,
  database: QueryDb = defaultQueryDb
): Promise<AnomalyCandidateRecord[]> {
  const rows = await queryRows<CandidateRow>(
    database,
    sql`SELECT ${COLUMNS} FROM anomaly_candidates
        WHERE interpretation IS NULL
        ORDER BY created_at ASC
        LIMIT ${Math.min(Math.max(1, limit), 10)}`
  );
  return rows.map(mapRow);
}

export async function updateAnomalyDecision(
  id: number,
  decision: 'approved' | 'rejected',
  database: QueryDb = defaultQueryDb
): Promise<AnomalyCandidateRecord | null> {
  const rows = await queryRows<CandidateRow>(
    database,
    sql`UPDATE anomaly_candidates
        SET status = ${decision}
        WHERE id = ${id}
        RETURNING ${COLUMNS}`
  );
  const record = rows[0] ? mapRow(rows[0]) : null;
  if (record && decision === 'approved') {
    await queryRows(
      database,
      sql`INSERT INTO baseline_commands (device_id, action) VALUES (${record.device_id}, 'approve')`
    );
  }
  return record;
}

export async function requestBaselineReset(
  deviceId: string,
  database: QueryDb = defaultQueryDb
): Promise<{ id: number } | null> {
  const rows = await queryRows<{ id: number | string }>(
    database,
    sql`INSERT INTO baseline_commands (device_id, action) VALUES (${deviceId}, 'reset') RETURNING id`
  );
  return rows[0] ? { id: Number(rows[0].id) } : null;
}

export async function pollBaselineCommands(
  deviceId: string,
  database: QueryDb = defaultQueryDb
): Promise<BaselineCommandRecord[]> {
  const rows = await queryRows<{ id: number | string; action: string }>(
    database,
    sql`WITH next AS (
          SELECT id FROM baseline_commands
          WHERE device_id = ${deviceId} AND delivered_at IS NULL
          ORDER BY created_at ASC
          LIMIT 20
        )
        UPDATE baseline_commands b
        SET delivered_at = now()
        FROM next
        WHERE b.id = next.id
        RETURNING b.id, b.action`
  );
  return rows.map((row) => ({
    id: Number(row.id),
    action: row.action === 'approve' ? 'approve' : 'reset',
  }));
}

export async function ackBaselineCommands(
  deviceId: string,
  results: Array<{ id: number; outcome: 'applied' | 'failed'; error?: string }>,
  database: QueryDb = defaultQueryDb
): Promise<void> {
  for (const result of results) {
    await queryRows(
      database,
      sql`UPDATE baseline_commands
          SET acked_at = now()
          WHERE id = ${result.id} AND device_id = ${deviceId}`
    );
  }
}
