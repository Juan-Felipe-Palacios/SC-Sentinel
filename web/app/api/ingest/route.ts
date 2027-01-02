// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Normative ingest endpoint: docs/contracts/ingest-api.v1.md + ADR-0008 + ADR-0009 + ADR-0011
// Ingest por lotes (SYNC-30): acepta un envelope único (compat) o { windows: [...] }.

import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'crypto';
import { neon, type NeonQueryFunction } from '@neondatabase/serverless';
import { authenticateDeviceToken } from '@/lib/auth/device';
import { clientIp } from '@/lib/http/client-ip';
import { checkRateLimit } from '@/lib/rate-limit/ingest';
import { readIngestBody } from '@/lib/ingest/read-body';
import { logServerError } from '@/lib/logging/error';
import { enqueueSiemEvent } from '@/lib/siem/outbox';
import { evaluateAlertRules } from '@/lib/alerts/engine';
import { registerAnomalyCandidate } from '@/lib/query/anomalies';
import { scheduleAnomalyInterpretation } from '@/lib/ai/anomaly-interpretation';

async function enqueueIngestRejected(deviceId: string, reason: string): Promise<void> {
  try {
    await enqueueSiemEvent({
      eventType: 'ingest.rejected',
      data: { reason, status: 400, occurred_at: new Date().toISOString() },
      deviceId,
    });
  } catch {
    // best-effort: no bloquear la respuesta
  }
}
import {
  DeviceBlockSchema,
  IngestEnvelopeSchema,
  OtBlockSchema,
  sanitizeClassCValue,
  sanitizeEvidenceMap,
  sanitizeSnapshotForPersistence,
  type DeviceBlock,
  type IngestEnvelope,
  type OtBlock,
} from '@/lib/schemas/ingest';
import { devicesFromBlock } from '@/lib/discovery/upsert';
import {
  alertsFromOtBlock,
  applyConfidenceCeiling,
  assetsFromOtBlock,
} from '@/lib/ot/from-snapshot';
import { buildPersistStatements, type SqlTag } from '@/lib/ingest/persist';
import { scheduleAiAfterIngest } from '@/lib/ai/after-ingest';
import { scheduleSecurityAlert, scheduleSecurityRecovery } from '@/lib/alerts/after-security';
import {
  AUTH_FAILURE_THRESHOLD,
  AUTH_FAILURE_WINDOW_MS,
  SPOOL_MAX_BYTES,
  SPOOL_OVERFLOW_BYTES,
  countAuthFailuresSince,
  recordAuthFailure,
} from '@/lib/alerts/security-webhook';
import { db, flowWindows, alerts } from '@/lib/db';
import { eq, and, gte } from 'drizzle-orm';
import {
  CLOUD_HEURISTIC_RULE_ID,
  HEURISTIC_ALERT_DEDUP_MS,
  evaluateCloudRisk,
  resolveHostRiskScore,
} from '@/lib/risk/heuristic';

/** Máximo de ventanas por lote (SYNC-30 §2.3b; default 10). */
const MAX_BATCH_WINDOWS = 10;

/** Cliente SQL del driver HTTP de Neon (uno por request). */
type NeonSql = NeonQueryFunction<false, false>;

interface WindowOutcome {
  status: 'processed' | 'duplicate';
  /** `true` si esta ventana insertó la alerta heurística de dedup. */
  heuristicAdded: boolean;
}

/**
 * Error tipado para que el caller (single vs batch) decida el código HTTP.
 */
class DeviceMismatchError extends Error {
  constructor() {
    super('device_mismatch');
    this.name = 'DeviceMismatchError';
  }
}

/**
 * Alertas de seguridad tras el sync (roadmap §3, D10): se disparan desde la
 * nube, nunca desde el agente. Best-effort: un fallo del conteo no cambia el
 * código HTTP de la respuesta.
 */
async function trackAuthFailure(reason: string | undefined): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  await recordAuthFailure(reason);
  try {
    const total = await countAuthFailuresSince(Date.now() - AUTH_FAILURE_WINDOW_MS);
    if (total >= AUTH_FAILURE_THRESHOLD) {
      scheduleSecurityAlert('auth_failure_burst', { failures_10m: total }, 'global');
    }
  } catch {
    // best-effort
  }
}

function scheduleSpoolAlert(spoolBytes: number | null, deviceId: string): void {
  if (spoolBytes === null) return;
  if (spoolBytes >= SPOOL_OVERFLOW_BYTES) {
    scheduleSecurityAlert(
      'spool_overflow',
      {
        spool_bytes: spoolBytes,
        spool_mb: Math.round(spoolBytes / (1024 * 1024)),
        spool_percent: Math.round((spoolBytes / SPOOL_MAX_BYTES) * 100),
      },
      deviceId
    );
    return;
  }
  // Por debajo del 25 % el incidente se considera resuelto: una recaída llega
  // con la marca `reopened` (roadmap §3.3).
  if (spoolBytes < SPOOL_MAX_BYTES * 0.25) scheduleSecurityRecovery('spool_overflow', deviceId);
}

/**
 * Dedup de la alerta heurística: si el device ya tiene un cloud_heuristic en
 * la última hora no se inserta otra (evita spamear el feed con ventanas de 30 s).
 */
async function hasRecentHeuristicAlert(deviceId: string): Promise<boolean> {
  const since = new Date(Date.now() - HEURISTIC_ALERT_DEDUP_MS);
  const rows = await db
    .select({ id: alerts.id })
    .from(alerts)
    .innerJoin(flowWindows, eq(flowWindows.windowId, alerts.windowId))
    .where(
      and(
        eq(flowWindows.deviceId, deviceId),
        eq(alerts.ruleId, CLOUD_HEURISTIC_RULE_ID),
        gte(flowWindows.startAt, since)
      )
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * Procesa una única ventana ya validada. Recibe el cliente SQL y el permiso de
 * alerta heurística del request: así el lote comparte un solo cliente y una
 * sola consulta de dedup (SYNC-30).
 * Lanza DeviceMismatchError si el device del payload no coincide con el token.
 * Lanza otros errores (p. ej. DB) para que el caller decida el código.
 */
async function processOneWindow(
  envelope: IngestEnvelope,
  authenticatedDeviceId: string,
  deviceStatus: string,
  sql: NeonSql | null,
  addHeuristicAlert: boolean,
  payloadHash: string
): Promise<WindowOutcome> {
  if (
    authenticatedDeviceId !== 'dev_local_development' &&
    envelope.device.id !== authenticatedDeviceId
  ) {
    throw new DeviceMismatchError();
  }

  let otBlock: OtBlock | null = null;
  let otDiscard: { bytes: number; reason: 'oversize' | 'invalid' } | null = null;
  if (envelope.snapshot.ot !== undefined) {
    const parsedOt = OtBlockSchema.safeParse(envelope.snapshot.ot);
    if (parsedOt.success) {
      const ceiling = applyConfidenceCeiling(parsedOt.data);
      otBlock = ceiling.block;
      if (ceiling.downgraded > 0) {
        console.info(
          JSON.stringify({
            event: 'ot_confidence_downgraded',
            device_id: envelope.device.id,
            window_id: envelope.window.id,
            count: ceiling.downgraded,
            capture_mode: parsedOt.data.capture_mode,
          })
        );
      }
    } else {
      const firstIssue = parsedOt.error.issues[0];
      const params = (firstIssue as unknown as { params?: { reason?: string; bytes?: number } } | undefined)
        ?.params;
      const reason: 'oversize' | 'invalid' = params?.reason === 'oversize' ? 'oversize' : 'invalid';
      const bytes =
        reason === 'oversize' && typeof params?.bytes === 'number'
          ? params.bytes
          : Buffer.byteLength(JSON.stringify(envelope.snapshot.ot), 'utf-8');
      otDiscard = { bytes, reason };
      logServerError(
        'ot_block_discarded',
        new Error(`${firstIssue?.path.join('.') || 'ot'}: ${firstIssue?.message ?? 'invalid'}`),
        { code: 'ot_validation_failed', includeMessage: true }
      );
    }
  }

  // Bloque aditivo `devices` (tarea 2.5): segunda pasada; nunca 4xx por él.
  let devicesBlock: DeviceBlock | null = null;
  if (envelope.snapshot.devices !== undefined && envelope.snapshot.devices !== null) {
    const parsedDevices = DeviceBlockSchema.safeParse(envelope.snapshot.devices);
    if (parsedDevices.success) {
      devicesBlock = parsedDevices.data;
    } else {
      const firstIssue = parsedDevices.error.issues[0];
      const params = (firstIssue as unknown as { params?: { reason?: string; bytes?: number } } | undefined)
        ?.params;
      logServerError(
        'devices_block_discarded',
        new Error(`${firstIssue?.path.join('.') || 'devices'}: ${firstIssue?.message ?? 'invalid'}`),
        {
          code: params?.reason === 'oversize' ? 'devices_block_oversize' : 'devices_validation_failed',
          includeMessage: true,
        }
      );
    }
  }

  if (sql) {
    const cloudRisk = evaluateCloudRisk(envelope.snapshot);
    const alertRows = [...envelope.snapshot.alerts];
    let heuristicAdded = false;
    if (addHeuristicAlert && cloudRisk.alert) {
      alertRows.push(cloudRisk.alert);
      heuristicAdded = true;
    }
    const otAlerts = (otBlock ? alertsFromOtBlock(otBlock) : []).map((a) => ({
      ...a,
      title: sanitizeClassCValue(a.title),
      description: sanitizeClassCValue(a.description),
      evidence: sanitizeEvidenceMap(a.evidence) ?? {},
    }));

    const health = envelope.snapshot.health;
    // El bloque `devices` se extrae a `device_inventory` y NO se guarda en
    // `snapshot_json` (costo Neon y contrato device-inventory.v1 §2).
    const snapshotForStorage: Record<string, unknown> = { ...envelope.snapshot };
    delete snapshotForStorage.devices;
    const statements = buildPersistStatements(sql as unknown as SqlTag, {
      deviceId: envelope.device.id,
      windowId: envelope.window.id,
      payloadHash,
      start: new Date(envelope.window.start),
      end: new Date(envelope.window.end),
      sequence: envelope.window.sequence,
      snapshot: sanitizeSnapshotForPersistence(snapshotForStorage),
      hostStats: envelope.snapshot.top_hosts.map((h) => ({
        hostKey: sanitizeClassCValue(h.host_key),
        ipDisplay: h.ip_display ? sanitizeClassCValue(h.ip_display) : null,
        bytesIn: h.bytes_in,
        bytesOut: h.bytes_out,
        packets: h.packets,
        country: h.country ?? null,
        riskScore: resolveHostRiskScore(h.risk_score, cloudRisk.score),
      })),
      asnStats: (envelope.snapshot.top_asns ?? []).map((a) => ({
        asn: a.asn,
        asnOrg: a.asn_org ? sanitizeClassCValue(a.asn_org) : null,
        bytes: a.bytes,
        hosts: a.hosts,
      })),
      alerts: [
        ...alertRows.map((a) => ({
          ruleId: a.rule_id,
          severity: a.severity,
          title: a.title,
          description: a.description ?? '',
          evidence: sanitizeEvidenceMap(a.evidence) ?? null,
        })),
        ...otAlerts.map((a) => ({
          ruleId: a.rule_id,
          severity: a.severity,
          title: a.title,
          description: a.description,
          evidence: a.evidence,
        })),
      ],
      otAssets: otBlock ? sanitizeSnapshotForPersistence(assetsFromOtBlock(otBlock)) : [],
      inventoryDevices: devicesBlock ? devicesFromBlock(devicesBlock) : [],
      health: {
        captureStatus: health.capture_status,
        packetsSeen: health.packets_seen,
        packetsDropped: health.packets_dropped,
        parseErrors: health.parse_errors,
        queueDepth: health.queue_depth ?? null,
        spoolBytes: health.spool_bytes ?? null,
        collectorPacketsReceived: health.collector_packets_received ?? null,
        collectorPacketsDropped: health.collector_packets_dropped ?? null,
        collectorParseErrors: health.collector_parse_errors ?? null,
        collectorTemplatesCached: health.collector_templates_cached ?? null,
        collectorFlowsNormalized: health.collector_flows_normalized ?? null,
        otAssetsCount: health.ot_assets_count ?? null,
        otProtocols: health.ot_protocols
          ? health.ot_protocols.map((protocol) => sanitizeClassCValue(protocol))
          : null,
        otEventsCount: health.ot_events_count ?? null,
        blacklistEntries: health.blacklist_entries ?? null,
        otBlockDiscarded: otDiscard !== null,
        otBlockBytes: otDiscard?.bytes ?? null,
        otDiscardReason: otDiscard?.reason ?? null,
        lastError: health.last_error ? sanitizeClassCValue(health.last_error) : null,
      },
      promoteToActive: deviceStatus === 'enrolled_pending',
    });

    const runTransaction = sql.transaction as unknown as (
      queries: unknown[]
    ) => Promise<unknown[][]>;
    const results = await runTransaction(statements);
    // La sentencia 1 es el INSERT de flow_windows con RETURNING id: si insertó,
    // la ventana es nueva; si no, ya existía para ese device+intervalo.
    const windowInserted = Array.isArray(results?.[1]) && results[1].length > 0;
    if (windowInserted) {
      try {
        await evaluateAlertRules({
          deviceId: envelope.device.id,
          windowId: envelope.window.id,
          windowStart: new Date(envelope.window.start),
        });
      } catch (error) {
        logServerError('alert_rules_evaluate_failed', error, { includeMessage: true });
      }
    }
    if (windowInserted && envelope.snapshot.anomaly_candidate) {
      try {
        const registered = await registerAnomalyCandidate({
          deviceId: envelope.device.id,
          windowId: envelope.window.id,
          windowStart: new Date(envelope.window.start),
          candidate: envelope.snapshot.anomaly_candidate,
        });
        if (registered?.inserted) scheduleAnomalyInterpretation();
      } catch (error) {
        logServerError('anomaly_candidate_register_failed', error, { includeMessage: true });
      }
    }
    return { status: windowInserted ? 'processed' : 'duplicate', heuristicAdded };
  }

  // Development environment without DATABASE_URL
  return { status: 'processed', heuristicAdded: false };
}

export async function POST(request: NextRequest) {
  // 1. Authentication
  const authHeader = request.headers.get('authorization');
  const auth = await authenticateDeviceToken(authHeader);
  if (!auth.valid) {
    const ipLimit = checkRateLimit(`ip_${clientIp(request)}`, 20, 20);
    if (!ipLimit.allowed) {
      return NextResponse.json(
        { error: 'rate_limited', message: 'Too many requests from this IP' },
        { status: 429, headers: { 'Retry-After': String(ipLimit.retryAfterSeconds ?? 60) } }
      );
    }
    if (auth.error === 'forbidden') {
      scheduleSecurityAlert('device_reenrollment_required', {}, 'global');
      return NextResponse.json(
        { error: 'forbidden', message: 'Device is inactive or token revoked' },
        { status: 403 }
      );
    }
    await trackAuthFailure(auth.reason);
    return NextResponse.json(
      { error: 'unauthorized', message: 'Invalid or missing bearer token' },
      { status: 401 }
    );
  }

  const authenticatedDeviceId = auth.deviceId!;
  const deviceStatus = auth.deviceStatus!;

  // 2. Device rate limit (1 lote = 1 petición)
  const deviceLimit = checkRateLimit(`dev_${authenticatedDeviceId}`, 60, 30);
  if (!deviceLimit.allowed) {
    return NextResponse.json(
      { error: 'rate_limited', message: 'Device rate limit exceeded' },
      { status: 429, headers: { 'Retry-After': String(deviceLimit.retryAfterSeconds ?? 30) } }
    );
  }

  // Un solo cliente Neon por request (lote o envelope único).
  const sql = process.env.DATABASE_URL ? neon(process.env.DATABASE_URL) : null;

  // 3. Read body
  const parsedBody = await readIngestBody(request);
  if (!parsedBody.ok) {
    return NextResponse.json(
      { error: parsedBody.error, message: parsedBody.message },
      { status: parsedBody.status }
    );
  }
  const rawBody = parsedBody.body;

  // 4. Parse JSON
  let json: unknown;
  try {
    json = JSON.parse(rawBody.toString('utf-8'));
  } catch {
    return NextResponse.json(
      { error: 'bad_request', message: 'Invalid JSON payload' },
      { status: 400 }
    );
  }

  // 5. Detectar lote vs envelope único
  let isBatch = false;
  let windows: unknown[] = [];
  if (Array.isArray(json)) {
    isBatch = true;
    windows = json;
  } else if (json && typeof json === 'object' && Array.isArray((json as { windows?: unknown }).windows)) {
    isBatch = true;
    windows = (json as { windows: unknown[] }).windows;
  }

  if (isBatch) {
    if (windows.length === 0) {
      return NextResponse.json(
        { error: 'bad_request', message: 'Batch must contain at least one window' },
        { status: 400 }
      );
    }
    if (windows.length > MAX_BATCH_WINDOWS) {
      return NextResponse.json(
        { error: 'batch_too_large', message: `Batch exceeds ${MAX_BATCH_WINDOWS} windows` },
        { status: 400 }
      );
    }

    const results: { window_id: string; status: string; reason?: string }[] = [];
    // Una sola consulta de dedup por request; se hace al primer window válido.
    let heuristicAllowed: boolean | null = null;
    let processedAny = false;
    let maxSpoolBytes: number | null = null;
    for (const w of windows) {
      const parsed = IngestEnvelopeSchema.safeParse(w);
      if (!parsed.success) {
        const firstIssue = parsed.error.issues[0];
        const pathStr = firstIssue.path.length > 0 ? firstIssue.path.join('.') : 'root';
        const windowId =
          w && typeof w === 'object' && (w as { window?: { id?: unknown } }).window?.id
            ? String((w as { window: { id: unknown } }).window.id)
            : 'unknown';
        results.push({
          window_id: windowId,
          status: 'rejected',
          reason: `${pathStr}: ${firstIssue.message}`,
        });
        if (sql) await enqueueIngestRejected(authenticatedDeviceId, 'schema_validation');
        continue;
      }
      const envelope = parsed.data;
      const spoolBytes = envelope.snapshot.health.spool_bytes ?? null;
      if (spoolBytes !== null) maxSpoolBytes = Math.max(maxSpoolBytes ?? 0, spoolBytes);
      // Hash sobre la ventana cruda (antes de las transformaciones de Zod).
      const payloadHash = createHash('sha256').update(JSON.stringify(w)).digest('hex');
      if (heuristicAllowed === null) {
        heuristicAllowed = sql ? !(await hasRecentHeuristicAlert(authenticatedDeviceId)) : false;
      }
      try {
        const outcome = await processOneWindow(
          envelope,
          authenticatedDeviceId,
          deviceStatus,
          sql,
          heuristicAllowed === true,
          payloadHash
        );
        if (outcome.heuristicAdded) heuristicAllowed = false;
        if (outcome.status === 'processed') processedAny = true;
        results.push({ window_id: envelope.window.id, status: outcome.status });
      } catch (err) {
        if (err instanceof DeviceMismatchError) {
          results.push({ window_id: envelope.window.id, status: 'rejected', reason: 'device_mismatch' });
          if (sql) await enqueueIngestRejected(authenticatedDeviceId, 'device_mismatch');
          continue;
        }
        logServerError('ingest_db_failed', err, { includeMessage: true });
        // Error de base de datos transitorio: debe ser reintentable (500), no
        // `rejected` (el agente lo manda a dead-letter). Los resultados de las
        // ventanas ya persistidas viajan en el cuerpo para trazabilidad y el
        // reintento es idempotente (constraints + ids estables ⇒ `duplicate`).
        return NextResponse.json(
          { error: 'server_error', message: 'Failed to persist ingest batch', results },
          { status: 500 }
        );
      }
    }
    // Disparo principal del análisis IA; el cron externo queda de respaldo.
    if (processedAny && sql) {
      scheduleAiAfterIngest(authenticatedDeviceId);
      scheduleSpoolAlert(maxSpoolBytes, authenticatedDeviceId);
    }
    return NextResponse.json({ results }, { status: 200 });
  }

  // 5b. Envelope único (compatibilidad)
  const parsed = IngestEnvelopeSchema.safeParse(json);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const pathStr = firstIssue.path.length > 0 ? firstIssue.path.join('.') : 'root';
    return NextResponse.json(
      {
        error: 'validation_failed',
        path: pathStr,
        message: firstIssue.message,
      },
      {
        status: 400,
        headers: { 'Content-Type': 'application/problem+json' },
      }
    );
  }

  const envelope = parsed.data;
  const heuristicAllowed = sql ? !(await hasRecentHeuristicAlert(authenticatedDeviceId)) : false;
  // Igual que antes del lote: hash del cuerpo crudo recibido.
  const payloadHash = createHash('sha256').update(rawBody).digest('hex');
  try {
    const outcome = await processOneWindow(
      envelope,
      authenticatedDeviceId,
      deviceStatus,
      sql,
      heuristicAllowed,
      payloadHash
    );
    if (outcome.status === 'processed' && sql) {
      scheduleAiAfterIngest(authenticatedDeviceId);
      scheduleSpoolAlert(envelope.snapshot.health.spool_bytes ?? null, authenticatedDeviceId);
    }
    return NextResponse.json({ status: outcome.status }, { status: 200 });
  } catch (err) {
    if (err instanceof DeviceMismatchError) {
      return NextResponse.json(
        { error: 'forbidden', message: 'Device ID in payload does not match authenticated token' },
        { status: 403 }
      );
    }
    logServerError('ingest_db_failed', err, { includeMessage: true });
    return NextResponse.json(
      { error: 'server_error', message: 'Failed to persist ingest batch' },
      { status: 500 }
    );
  }
}
