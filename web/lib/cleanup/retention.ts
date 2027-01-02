// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.

import { sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { readRetentionConfig } from '@/lib/config/retention';

/**
 * Política de retención (spec §12.1 / runbook docs/runbooks/database-cleanup.md).
 *
 * - flow_windows: 7 días
 * - host_stats:   7 días
 * - asn_stats:    7 días (misma vida que host_stats: deriva del mismo snapshot de ventana)
 * - alerts:       30 días (se atan a flow_windows.start_at — alerts no tiene timestamp propio)
 * - alert_audit_log: 90 días (sobrevive al borrado de la alerta y se poda aparte)
 * - admin_audit_log: 90 días (auditoría de mutaciones administrativas, L4)
 * - agent_health: 7 días
 * - ai_insights:  15 días
 * - ingest_batches: 2 días (solo idempotencia) — se borra solo si NO tiene flow_windows vivo
 * - blacklist_managed: 90 días por created_at (entradas gestionadas del operador;
 *   la poda por edad complementa el tope de 10 000 por device). Las entradas del
 *   device se conservan mientras el device exista (FK ON DELETE CASCADE).
 *   Decisión del propietario 2026-12-11 (cambio de ADR-0027: añade poda por edad).
 * - security_auth_failures: 7 días (conteo para `auth_failure_burst`; solo razón
 *   e instante, sin IP ni token — clase B).
 * - export_logs:  90 días (auditoría de exportaciones admin/guest).
 * - chat_messages: 30 días; chat_conversations: 30 días por updated_at
 *   (el borrado de la conversación arrastra sus mensajes por FK).
 * - trust_page_access_logs: 90 días (accesos a páginas de confianza).
 * - security_alert_state: 90 días sin actualizar (estado de episodio del webhook;
 *   una fila por tipo de evento, no crece con el tráfico).
 * - daily_trends: 90 días por `day` (serie diaria agregada de clase A/B, ADR-0032).
 * - device_inventory: 30 días por `last_seen` (inventario LAN, ADR-0043 y
 *   decisión DESC-3 del propietario 2027-01-02; sin excepción).
 *
 * `devices` y `settings` NUNCA se tocan (runbook: prohibido TRUNCATE sobre ellos).
 * `ot_assets` está FUERA de RETENTION_DAYS: poda propia según ADR-0021.
 * `ingest_watch_state` también queda fuera: una fila por device (estado del
 * episodio de silencio), y la FK `ON DELETE cascade` la borra con el device.
 * Las ventanas referenciadas por alertas vivas se conservan aunque superen los 7 días.
 */

export const RETENTION_DAYS = {
  flowWindows: 7,
  hostStats: 7,
  asnStats: 7,
  alerts: 30,
  alertAudit: 90,
  adminAudit: 90,
  agentHealth: 7,
  aiInsights: 15,
  ingestBatches: 2,
  blacklistManaged: 90,
  securityAuthFailures: 7,
  exportLogs: 90,
  chatMessages: 30,
  chatConversations: 30,
  trustAccessLogs: 90,
  securityAlertState: 90,
  dailyTrends: 90,
  siemOutbox: 7,
  alertRuleState: 90,
  anomalyCandidates: 30,
  baselineCommands: 30,
  deviceInventory: 30,
} as const;

export type RetentionTable = keyof typeof RETENTION_DAYS;

export function retentionCutoff(days: number, now: Date = new Date()): Date {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

export interface CleanupReport {
  ok: true;
  deleted: Record<RetentionTable, number>;
  keptWindowsDueToAlerts: number;
  durationMs: number;
  cutoffs: Record<RetentionTable, string>;
  /** Tamaño total de la DB (pg_database_size); superar 400 MB dispara alerta (spec §12.4). */
  databaseBytes: number | null;
}

/**
 * Borrado secuencial e idempotente. No usa transacción interactiva (el driver
 * neon-http no la soporta en una ronda); si una sentencia falla, reintentar es seguro.
 * Orden: tablas hoja primero (alerts, host_stats) → flow_windows → agent_health → ingest_batches → blacklist_managed_entries.
 */
export async function runRetentionCleanup(now: Date = new Date()): Promise<CleanupReport> {
  const started = Date.now();
  const config = readRetentionConfig();
  const effectiveDays: Record<RetentionTable, number> = {
    ...RETENTION_DAYS,
    flowWindows: config.retentionFlowWindowsDays,
    dailyTrends: config.retentionDailyTrendsDays,
    siemOutbox: config.retentionSiemOutboxDays,
    alertRuleState: config.retentionAlertRuleStateDays,
  };

  const cutoffs = {
    flowWindows: retentionCutoff(effectiveDays.flowWindows, now),
    hostStats: retentionCutoff(effectiveDays.hostStats, now),
    asnStats: retentionCutoff(effectiveDays.asnStats, now),
    alerts: retentionCutoff(effectiveDays.alerts, now),
    alertAudit: retentionCutoff(effectiveDays.alertAudit, now),
    adminAudit: retentionCutoff(effectiveDays.adminAudit, now),
    agentHealth: retentionCutoff(effectiveDays.agentHealth, now),
    aiInsights: retentionCutoff(effectiveDays.aiInsights, now),
    ingestBatches: retentionCutoff(effectiveDays.ingestBatches, now),
    blacklistManaged: retentionCutoff(effectiveDays.blacklistManaged, now),
    securityAuthFailures: retentionCutoff(effectiveDays.securityAuthFailures, now),
    exportLogs: retentionCutoff(effectiveDays.exportLogs, now),
    chatMessages: retentionCutoff(effectiveDays.chatMessages, now),
    chatConversations: retentionCutoff(effectiveDays.chatConversations, now),
    trustAccessLogs: retentionCutoff(effectiveDays.trustAccessLogs, now),
    securityAlertState: retentionCutoff(effectiveDays.securityAlertState, now),
    dailyTrends: retentionCutoff(effectiveDays.dailyTrends, now),
    siemOutbox: retentionCutoff(effectiveDays.siemOutbox, now),
    alertRuleState: retentionCutoff(effectiveDays.alertRuleState, now),
    anomalyCandidates: retentionCutoff(effectiveDays.anomalyCandidates, now),
    baselineCommands: retentionCutoff(effectiveDays.baselineCommands, now),
    deviceInventory: retentionCutoff(effectiveDays.deviceInventory, now),
  };

  // 1. Alertas colgadas de ventanas más viejas que 30 días.
  const alertsResult = await db.execute(sql`
    DELETE FROM alerts
    USING flow_windows
    WHERE alerts.window_id = flow_windows.window_id
      AND flow_windows.start_at < ${cutoffs.alerts}
    RETURNING alerts.id
  `);

  // 2. Auditoría de alertas más vieja que 90 días (sin FK: no depende del alert vivo).
  const alertAuditResult = await db.execute(sql`
    DELETE FROM alert_audit_log
    WHERE created_at < ${cutoffs.alertAudit}
    RETURNING id
  `);

  // 2b. Auditoría administrativa más vieja que 90 días (L4).
  const adminAuditResult = await db.execute(sql`
    DELETE FROM admin_audit_log
    WHERE created_at < ${cutoffs.adminAudit}
    RETURNING id
  `);

  // 3. Host stats de ventanas más viejas que 7 días.
  const hostStatsResult = await db.execute(sql`
    DELETE FROM host_stats
    USING flow_windows
    WHERE host_stats.window_id = flow_windows.window_id
      AND flow_windows.start_at < ${cutoffs.hostStats}
    RETURNING host_stats.id
  `);

  // 3b. Estadísticas de ASN: misma vida que host_stats (derivada del mismo snapshot).
  const asnStatsResult = await db.execute(sql`
    DELETE FROM asn_stats
    USING flow_windows
    WHERE asn_stats.window_id = flow_windows.window_id
      AND flow_windows.start_at < ${cutoffs.asnStats}
    RETURNING asn_stats.id
  `);

  // 4. Ventanas viejas sin alertas vivas. Las que aún tengan alertas se conservan.
  const flowResult = await db.execute(sql`
    DELETE FROM flow_windows AS fw
    WHERE fw.start_at < ${cutoffs.flowWindows}
      AND NOT EXISTS (
        SELECT 1 FROM alerts AS a WHERE a.window_id = fw.window_id
      )
    RETURNING fw.id
  `);

  const keptResult = await db.execute<{ kept: number | string }>(sql`
    SELECT count(*) AS kept FROM flow_windows AS fw
    WHERE fw.start_at < ${cutoffs.flowWindows}
      AND EXISTS (
        SELECT 1 FROM alerts AS a WHERE a.window_id = fw.window_id
      )
  `);

  // 5. Health snapshots más viejos que 7 días.
  const healthResult = await db.execute(sql`
    DELETE FROM agent_health
    WHERE recorded_at < ${cutoffs.agentHealth}
    RETURNING id
  `);

  // 6. Insights de IA más viejos que 15 días.
  const aiInsightsResult = await db.execute(sql`
    DELETE FROM ai_insights
    WHERE created_at < ${cutoffs.aiInsights}
    RETURNING id
  `);

  // 7. Batches viejos sin ventanas referenciándolos (FK flow_windows.batch_id).
  const batchesResult = await db.execute(sql`
    DELETE FROM ingest_batches AS ib
    WHERE ib.received_at < ${cutoffs.ingestBatches}
      AND NOT EXISTS (
        SELECT 1 FROM flow_windows AS fw WHERE fw.batch_id = ib.id
      )
    RETURNING ib.id
  `);

  // 8. Entradas de blacklist gestionada más viejas que 90 días.
  const blacklistManagedResult = await db.execute(sql`
    DELETE FROM blacklist_managed_entries
    WHERE created_at < ${cutoffs.blacklistManaged}
    RETURNING id
  `);

  // 8b. Fallos de autenticación usados por `auth_failure_burst` (7 días).
  const authFailuresResult = await db.execute(sql`
    DELETE FROM security_auth_failures
    WHERE created_at < ${cutoffs.securityAuthFailures}
    RETURNING id
  `);

  // 8c. Auditoría de exportaciones (90 días).
  const exportLogsResult = await db.execute(sql`
    DELETE FROM export_logs
    WHERE created_at < ${cutoffs.exportLogs}
    RETURNING id
  `);

  // 8d. Conversaciones de chat (30 días): primero mensajes sueltos viejos y
  // luego conversaciones inactivas (la FK ON DELETE CASCADE limpia el resto).
  const chatMessagesResult = await db.execute(sql`
    DELETE FROM chat_messages
    WHERE created_at < ${cutoffs.chatMessages}
    RETURNING id
  `);
  const chatConversationsResult = await db.execute(sql`
    DELETE FROM chat_conversations
    WHERE updated_at < ${cutoffs.chatConversations}
    RETURNING id
  `);

  // 8e. Accesos a páginas de confianza (90 días).
  const trustAccessResult = await db.execute(sql`
    DELETE FROM trust_page_access_logs
    WHERE created_at < ${cutoffs.trustAccessLogs}
    RETURNING id
  `);

  // 8f. Estado de alertas de seguridad sin actualizar (90 días).
  const securityAlertStateResult = await db.execute(sql`
    DELETE FROM security_alert_state
    WHERE updated_at < ${cutoffs.securityAlertState}
    RETURNING event_type
  `);

  // 8g. Tendencias diarias más viejas que 90 días (por día UTC).
  const dailyTrendsCutoffDay = cutoffs.dailyTrends.toISOString().slice(0, 10);
  const dailyTrendsResult = await db.execute(sql`
    DELETE FROM daily_trends
    WHERE day < ${dailyTrendsCutoffDay}::date
    RETURNING device_id
  `);

  // 8h. Eventos SIEM más viejos que 7 días.
  const siemOutboxResult = await db.execute(sql`
    DELETE FROM siem_outbox
    WHERE created_at < ${cutoffs.siemOutbox}
    RETURNING id
  `);

  // 8i. Estado de reglas de alertas sin disparar hace más de 90 días.
  const alertRuleStateResult = await db.execute(sql`
    DELETE FROM alert_rule_state
    WHERE last_fired_at IS NOT NULL AND last_fired_at < ${cutoffs.alertRuleState}
    RETURNING rule_id
  `);

  // 8j. Candidatos de anomalía y comandos de línea base (30 días).
  const anomalyCandidatesResult = await db.execute(sql`
    DELETE FROM anomaly_candidates
    WHERE created_at < ${cutoffs.anomalyCandidates}
    RETURNING id
  `);
  const baselineCommandsResult = await db.execute(sql`
    DELETE FROM baseline_commands
    WHERE created_at < ${cutoffs.baselineCommands}
    RETURNING id
  `);

  // 8k. Inventario de dispositivos sin avistamiento en 30 días (ADR-0043, DESC-3).
  const deviceInventoryResult = await db.execute(sql`
    DELETE FROM device_inventory
    WHERE last_seen < ${cutoffs.deviceInventory}
    RETURNING id
  `);

  // 9. Tamaño total de la DB para el umbral de 400 MB (spec §12.4). No crítico si falla.
  let databaseBytes: number | null = null;
  try {
    const sizeResult = await db.execute<{ bytes: number | string }>(sql`
      SELECT pg_database_size(current_database()) AS bytes
    `);
    databaseBytes = Number(sizeResult.rows[0]?.bytes ?? 0);
  } catch {
    databaseBytes = null;
  }

  return {
    ok: true,
    deleted: {
      flowWindows: flowResult.rows.length,
      hostStats: hostStatsResult.rows.length,
      asnStats: asnStatsResult.rows.length,
      alerts: alertsResult.rows.length,
      alertAudit: alertAuditResult.rows.length,
      adminAudit: adminAuditResult.rows.length,
      agentHealth: healthResult.rows.length,
      aiInsights: aiInsightsResult.rows.length,
      ingestBatches: batchesResult.rows.length,
      blacklistManaged: blacklistManagedResult.rows.length,
      securityAuthFailures: authFailuresResult.rows.length,
      exportLogs: exportLogsResult.rows.length,
      chatMessages: chatMessagesResult.rows.length,
      chatConversations: chatConversationsResult.rows.length,
      trustAccessLogs: trustAccessResult.rows.length,
      securityAlertState: securityAlertStateResult.rows.length,
      dailyTrends: dailyTrendsResult.rows.length,
      siemOutbox: siemOutboxResult.rows.length,
      alertRuleState: alertRuleStateResult.rows.length,
      anomalyCandidates: anomalyCandidatesResult.rows.length,
      baselineCommands: baselineCommandsResult.rows.length,
      deviceInventory: deviceInventoryResult.rows.length,
    },
    keptWindowsDueToAlerts: Number(keptResult.rows[0]?.kept ?? 0),
    durationMs: Date.now() - started,
    cutoffs: Object.fromEntries(
      Object.entries(cutoffs).map(([key, date]) => [key, date.toISOString()])
    ) as Record<RetentionTable, string>,
    databaseBytes,
  };
}
