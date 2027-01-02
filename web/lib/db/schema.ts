import { pgTable, text, timestamp, bigint, bigserial, boolean, jsonb, uniqueIndex, index, integer, smallint, numeric, primaryKey, date, serial } from 'drizzle-orm/pg-core';

export const devices = pgTable('devices', {
  id: text('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  name: text('name'),
  enrolledAt: timestamp('enrolled_at', { withTimezone: true }).defaultNow().notNull(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  status: text('status').default('active').notNull(),
});

export const ingestBatches = pgTable('ingest_batches', {
  id: text('id').primaryKey(),
  deviceId: text('device_id').notNull().references(() => devices.id),
  windowId: text('window_id').notNull(),
  payloadHash: text('payload_hash').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  status: text('status').notNull(),
}, (table) => ({
  deviceWindowIdx: uniqueIndex('ingest_batches_device_window_idx').on(table.deviceId, table.windowId),
}));

export const flowWindows = pgTable('flow_windows', {
  id: text('id').primaryKey(),
  batchId: text('batch_id').references(() => ingestBatches.id),
  deviceId: text('device_id').notNull().references(() => devices.id),
  windowId: text('window_id').notNull(),
  startAt: timestamp('start_at', { withTimezone: true }).notNull(),
  endAt: timestamp('end_at', { withTimezone: true }).notNull(),
  sequence: bigint('sequence', { mode: 'number' }).notNull(),
  snapshotJson: jsonb('snapshot_json').notNull(),
}, (table) => ({
  deviceWindowIdx: uniqueIndex('flow_windows_device_window_idx').on(table.deviceId, table.windowId),
  // Un solo intervalo de 30 s por device: un segundo agente con otra base de secuencia
  // genera otro window_id para el mismo start_at y duplicaba los totales del dashboard.
  deviceStartIdx: uniqueIndex('flow_windows_device_start_idx').on(table.deviceId, table.startAt),
  startAtIdx: index('flow_windows_start_at_idx').on(table.startAt),
  // Necesario para la FK de `host_stats`/`asn_stats` (0020): la FK exige una
  // clave única sobre `window_id` sola, no sobre el par device+window.
  windowIdIdx: uniqueIndex('flow_windows_window_id_idx').on(table.windowId),
}));

export const hostStats = pgTable('host_stats', {
  id: text('id').primaryKey(),
  // La ventana manda: al borrarla (retención o baja de device) sus filas se van.
  windowId: text('window_id')
    .notNull()
    .references(() => flowWindows.windowId, { onDelete: 'cascade' }),
  hostKey: text('host_key').notNull(),
  // IP legible del host cuando el agente envía anonymize_hosts=false (null si está anonimizado).
  ipDisplay: text('ip_display'),
  bytesIn: bigint('bytes_in', { mode: 'number' }).default(0).notNull(),
  bytesOut: bigint('bytes_out', { mode: 'number' }).default(0).notNull(),
  packets: bigint('packets', { mode: 'number' }).default(0).notNull(),
  country: text('country'),
  riskScore: text('risk_score'),
}, (table) => ({
  windowIdx: index('host_stats_window_idx').on(table.windowId),
}));

export const asnStats = pgTable('asn_stats', {
  id: text('id').primaryKey(),
  // Misma vida que la ventana (deriva del mismo snapshot).
  windowId: text('window_id')
    .notNull()
    .references(() => flowWindows.windowId, { onDelete: 'cascade' }),
  // Número de sistema autónomo (0 = "sin ASN" cuando GeoLite2-ASN no está cargada).
  asn: bigint('asn', { mode: 'number' }).notNull(),
  // Organización del ASN según GeoLite2-ASN (null si la base no está cargada).
  asnOrg: text('asn_org'),
  bytes: bigint('bytes', { mode: 'number' }).default(0).notNull(),
  hosts: integer('hosts').default(0).notNull(),
}, (table) => ({
  windowIdx: index('asn_stats_window_idx').on(table.windowId),
  windowAsnIdx: index('asn_stats_window_asn_idx').on(table.windowId, table.asn),
}));

export const operators = pgTable('operators', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  status: text('status').default('active').notNull(),
  role: text('role').default('operator').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
}, (table) => ({
  statusIdx: index('operators_status_idx').on(table.status),
}));

export const alerts = pgTable('alerts', {
  id: text('id').primaryKey(),
  windowId: text('window_id').notNull(),
  /** Device dueño de la ventana; identifica el ámbito de la alerta (ADR-0030). */
  deviceId: text('device_id').default('global').notNull(),
  ruleId: text('rule_id').notNull(),
  severity: text('severity').notNull(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  evidence: jsonb('evidence'),
  // Ciclo de vida operativo: open → acknowledged → resolved → reopen/expired.
  status: text('status').default('open').notNull(),
  // Responsable textual (snapshot legible) y referencia estable a la cuenta.
  assignee: text('assignee'),
  assigneeOperatorId: text('assignee_operator_id').references(() => operators.id, {
    onDelete: 'set null',
  }),
  acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  // SLA y vencimiento se calculan al crear la alerta desde la ventana de origen.
  slaDueAt: timestamp('sla_due_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  windowIdx: index('alerts_window_idx').on(table.windowId),
  deviceWindowIdx: index('alerts_device_window_idx').on(table.deviceId, table.windowId),
  statusIdx: index('alerts_status_idx').on(table.status),
  assigneeOperatorIdx: index('alerts_assignee_operator_idx').on(table.assigneeOperatorId),
  expiresAtIdx: index('alerts_expires_at_idx').on(table.expiresAt),
}));

export const alertNotes = pgTable('alert_notes', {
  id: text('id').primaryKey(),
  alertId: text('alert_id')
    .notNull()
    .references(() => alerts.id, { onDelete: 'cascade' }),
  author: text('author').default('admin').notNull(),
  authorOperatorId: text('author_operator_id').references(() => operators.id, {
    onDelete: 'set null',
  }),
  body: text('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  alertCreatedIdx: index('alert_notes_alert_created_idx').on(table.alertId, table.createdAt),
}));

// Sin FK a alerts: la auditoría sobrevive al borrado por retención.
export const alertAuditLog = pgTable('alert_audit_log', {
  id: text('id').primaryKey(),
  alertId: text('alert_id').notNull(),
  action: text('action').notNull(),
  actor: text('actor').notNull(),
  // Sin FK: la auditoría sobrevive al borrado de la cuenta y conserva el ID estable.
  actorOperatorId: text('actor_operator_id'),
  details: jsonb('details'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  alertCreatedIdx: index('alert_audit_alert_created_idx').on(table.alertId, table.createdAt),
}));

// Auditoría de mutaciones administrativas (L4, auditoría 2026-11-09).
// Sin FK a operators: la auditoría sobrevive al borrado de la cuenta.
export const adminAuditLog = pgTable('admin_audit_log', {
  id: text('id').primaryKey(),
  actor: text('actor').notNull(),
  actorOperatorId: text('actor_operator_id'),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: text('target_id').notNull(),
  route: text('route').notNull(),
  method: text('method').notNull(),
  ipAnonymized: text('ip_anonymized').notNull(),
  outcome: text('outcome').default('success').notNull(),
  details: jsonb('details'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  createdIdx: index('admin_audit_created_at_idx').on(table.createdAt),
}));

export const agentHealth = pgTable('agent_health', {
  id: text('id').primaryKey(),
  deviceId: text('device_id').notNull().references(() => devices.id),
  captureStatus: text('capture_status').notNull(),
  packetsSeen: bigint('packets_seen', { mode: 'number' }).default(0).notNull(),
  packetsDropped: bigint('packets_dropped', { mode: 'number' }).default(0).notNull(),
  parseErrors: bigint('parse_errors', { mode: 'number' }).default(0).notNull(),
  queueDepth: bigint('queue_depth', { mode: 'number' }),
  spoolBytes: bigint('spool_bytes', { mode: 'number' }),
  // T4.1 (M4): métricas del colector NetFlow/IPFIX; null si el colector está apagado.
  collectorPacketsReceived: bigint('collector_packets_received', { mode: 'number' }),
  collectorPacketsDropped: bigint('collector_packets_dropped', { mode: 'number' }),
  collectorParseErrors: bigint('collector_parse_errors', { mode: 'number' }),
  collectorTemplatesCached: bigint('collector_templates_cached', { mode: 'number' }),
  collectorFlowsNormalized: bigint('collector_flows_normalized', { mode: 'number' }),
  // Señales OT derivadas del bloque `ot` (M6): null si no hay bloque ot.
  otAssetsCount: bigint('ot_assets_count', { mode: 'number' }),
  otProtocols: jsonb('ot_protocols'),
  otEventsCount: bigint('ot_events_count', { mode: 'number' }),
  // Fase 1 (blacklist-bitwire): conteo de entradas de la blacklist aplicada en el nodo.
  blacklistEntries: bigint('blacklist_entries', { mode: 'number' }),
  // F1.5: descarte del bloque `ot` de esta ventana (único por snapshot).
  otBlockDiscarded: boolean('ot_block_discarded').default(false).notNull(),
  otBlockBytes: integer('ot_block_bytes'),
  otDiscardReason: text('ot_discard_reason'),
  lastError: text('last_error'),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  deviceIdx: index('agent_health_device_idx').on(table.deviceId),
  recordedAtIdx: index('agent_health_recorded_at_idx').on(table.recordedAt),
}));

// Blacklist gestionada desde el dashboard (Fase 3 del plan blacklist-bitwire).
// Solo entradas manuales del operador: no lleva datos derivados del feed
// (ADR-0027, opción A+B). Retención por edad: 90 días por created_at
// (decisión del propietario 2026-12-11); también muere con el device (FK CASCADE).
export const blacklistManagedEntries = pgTable('blacklist_managed_entries', {
  id: text('id').primaryKey(),
  deviceId: text('device_id')
    .notNull()
    .references(() => devices.id, { onDelete: 'cascade' }),
  ipOrCidr: text('ip_or_cidr').notNull(),
  source: text('source').default('manual').notNull(),
  note: text('note'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  deviceRangeIdx: uniqueIndex('blacklist_managed_entries_device_range_idx').on(
    table.deviceId,
    table.ipOrCidr
  ),
  deviceIdx: index('blacklist_managed_entries_device_idx').on(table.deviceId),
}));

export const chatConversations = pgTable('chat_conversations', {
  id: text('id').primaryKey(),
  deviceId: text('device_id').notNull().references(() => devices.id, { onDelete: 'cascade' }),
  title: text('title'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  deviceUpdatedIdx: index('chat_conversations_device_updated_idx').on(table.deviceId, table.updatedAt),
}));

export const chatMessages = pgTable('chat_messages', {
  id: text('id').primaryKey(),
  conversationId: text('conversation_id')
    .notNull()
    .references(() => chatConversations.id, { onDelete: 'cascade' }),
  role: text('role').notNull(),
  content: text('content').notNull(),
  tokensUsed: bigint('tokens_used', { mode: 'number' }).default(0).notNull(),
  metadataJson: jsonb('metadata_json'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  conversationCreatedIdx: index('chat_messages_conversation_created_idx').on(
    table.conversationId,
    table.createdAt
  ),
}));

export const aiInsights = pgTable('ai_insights', {
  id: text('id').primaryKey(),
  deviceId: text('device_id').notNull().references(() => devices.id),
  periodStart: timestamp('period_start', { withTimezone: true }).notNull(),
  periodEnd: timestamp('period_end', { withTimezone: true }).notNull(),
  model: text('model').notNull(),
  status: text('status').notNull(),
  // Idioma del texto generado: 'es' (por defecto) o 'en'.
  language: text('language').default('es').notNull(),
  // §11.2: riesgo del análisis. Nullable: filas anteriores a 0002 no lo almacenan.
  riskLevel: text('risk_level'),
  summary: text('summary').notNull(),
  recommendationsJson: jsonb('recommendations_json').notNull(),
  factsHash: text('facts_hash').notNull(),
  inputTokens: integer('input_tokens'),
  outputTokens: integer('output_tokens'),
  costUsd: numeric('cost_usd', { precision: 12, scale: 6 }).default('0').notNull(),
  latencyMs: integer('latency_ms'),
  statusCode: smallint('status_code'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  deviceTimeIdx: index('ai_insights_device_time').on(table.deviceId, table.createdAt),
}));

export const exportLogs = pgTable('export_logs', {
  id: text('id').primaryKey(),
  role: text('role').notNull(),
  deviceId: text('device_id'),
  metric: text('metric').notNull(),
  range: text('range').notNull(),
  format: text('format').notNull(),
  rowCount: bigint('row_count', { mode: 'number' }).default(0).notNull(),
  bytes: bigint('bytes', { mode: 'number' }).default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  createdIdx: index('export_logs_created_idx').on(table.createdAt),
  roleIdx: index('export_logs_role_idx').on(table.role),
}));

export const trustPages = pgTable('trust_pages', {
  id: text('id').primaryKey(),
  deviceId: text('device_id').notNull().references(() => devices.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  label: text('label'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  lastRotatedAt: timestamp('last_rotated_at', { withTimezone: true }),
}, (table) => ({
  deviceIdx: index('trust_pages_device_idx').on(table.deviceId),
}));

export const trustPageAccessLogs = pgTable('trust_page_access_logs', {
  id: text('id').primaryKey(),
  tokenHash: text('token_hash').notNull(),
  ipAnon: text('ip_anon').notNull(),
  userAgentHash: text('user_agent_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  tokenIdx: index('trust_access_token_idx').on(table.tokenHash),
  createdIdx: index('trust_access_created_idx').on(table.createdAt),
}));

export const securityAuthFailures = pgTable('security_auth_failures', {
  id: text('id').primaryKey(),
  reason: text('reason').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  createdIdx: index('security_auth_failures_created_idx').on(table.createdAt),
}));

export const securityAlertState = pgTable('security_alert_state', {
  eventType: text('event_type').notNull(),
  deviceId: text('device_id').default('global').notNull(),
  lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
  incidentOpen: boolean('incident_open').default(false).notNull(),
  /** Estado por canal: { slack: { status, attempts, last_error, last_sent_at }, ... }. */
  channels: jsonb('channels').default({}).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  pk: primaryKey({ columns: [table.eventType, table.deviceId], name: 'security_alert_state_pkey' }),
}));

// Cola de eventos SIEM (Fase 6, ADR-0036). Payload clase B, sin identificadores.
export const siemOutbox = pgTable('siem_outbox', {
  id: serial('id').primaryKey(),
  eventType: text('event_type').notNull(),
  payload: jsonb('payload').notNull(),
  deviceId: text('device_id'),
  transport: text('transport').notNull(),
  status: text('status').default('pending').notNull(),
  attempts: integer('attempts').default(0).notNull(),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).defaultNow().notNull(),
  lastError: text('last_error'),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  statusNextIdx: index('siem_outbox_status_next_idx').on(table.status, table.nextAttemptAt),
  deviceStatusNextIdx: index('siem_outbox_device_status_next_idx').on(
    table.deviceId,
    table.status,
    table.nextAttemptAt
  ),
}));

// Reglas de alertas configurables (Fase 8, ADR-0037). Condición JSON validada por Zod.
export const alertRules = pgTable('alert_rules', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  enabled: boolean('enabled').default(true).notNull(),
  severity: text('severity').notNull(),
  condition: jsonb('condition').notNull(),
  cooldownSeconds: integer('cooldown_seconds').default(300).notNull(),
  deviceId: text('device_id').references(() => devices.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const alertRuleState = pgTable('alert_rule_state', {
  ruleId: bigint('rule_id', { mode: 'number' })
    .notNull()
    .references(() => alertRules.id, { onDelete: 'cascade' }),
  deviceId: text('device_id').default('global').notNull(),
  lastFiredAt: timestamp('last_fired_at', { withTimezone: true }),
  lastWindowStart: timestamp('last_window_start', { withTimezone: true }),
  incidentOpen: boolean('incident_open').default(false).notNull(),
}, (table) => ({
  pk: primaryKey({ columns: [table.ruleId, table.deviceId] }),
}));

// Candidatos de anomalía (Fase 10, ADR-0038). Retención 30 días.
export const anomalyCandidates = pgTable('anomaly_candidates', {
  id: serial('id').primaryKey(),
  deviceId: text('device_id')
    .notNull()
    .references(() => devices.id, { onDelete: 'cascade' }),
  windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
  signals: jsonb('signals').notNull(),
  score: numeric('score').notNull(),
  status: text('status').default('pending').notNull(),
  interpretation: jsonb('interpretation'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  deviceWindowIdx: uniqueIndex('anomaly_candidates_device_window_idx').on(
    table.deviceId,
    table.windowStart
  ),
  statusCreatedIdx: index('anomaly_candidates_status_created_idx').on(table.status, table.createdAt),
}));

// Comandos de línea base para el agente (Fase 10). Retención 30 días.
export const baselineCommands = pgTable('baseline_commands', {
  id: serial('id').primaryKey(),
  deviceId: text('device_id')
    .notNull()
    .references(() => devices.id, { onDelete: 'cascade' }),
  action: text('action').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  ackedAt: timestamp('acked_at', { withTimezone: true }),
}, (table) => ({
  pendingIdx: index('baseline_commands_pending_idx').on(table.deviceId, table.createdAt),
}));

// Inventario LAN pasivo (tarea 2.5, ADR-0043). Retención 30 días.
// La fuente de verdad del DDL es 0032_device_inventory.sql; esta definición
// existe para las consultas tipadas del dashboard (patrón de ot_assets).
export const deviceInventory = pgTable('device_inventory', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  deviceId: text('device_id')
    .notNull()
    .references(() => devices.id, { onDelete: 'cascade' }),
  deviceKey: text('device_key').notNull(),
  ipDisplay: text('ip_display'),
  mac: text('mac'),
  hostname: text('hostname'),
  ouiVendor: text('oui_vendor'),
  model: text('model'),
  deviceType: text('device_type').notNull(),
  osFamily: text('os_family'),
  osConfidence: text('os_confidence').notNull(),
  typeConfidence: text('type_confidence').notNull(),
  sources: text('sources').notNull(),
  firstSeen: timestamp('first_seen', { withTimezone: true }).notNull(),
  lastSeen: timestamp('last_seen', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  deviceKeyIdx: uniqueIndex('device_inventory_device_id_device_key_key').on(
    table.deviceId,
    table.deviceKey
  ),
  deviceLastSeenIdx: index('device_inventory_device_last_seen_idx').on(
    table.deviceId,
    table.lastSeen
  ),
  lastSeenIdx: index('device_inventory_last_seen_idx').on(table.lastSeen),
}));

// Serie diaria agregada por device (Fase 4, ADR-0032). Solo clase A/B.
export const dailyTrends = pgTable('daily_trends', {
  deviceId: text('device_id')
    .notNull()
    .references(() => devices.id, { onDelete: 'restrict' }),
  day: date('day').notNull(),
  bytesIn: bigint('bytes_in', { mode: 'number' }).default(0).notNull(),
  bytesOut: bigint('bytes_out', { mode: 'number' }).default(0).notNull(),
  packets: bigint('packets', { mode: 'number' }).default(0).notNull(),
  hostsObserved: integer('hosts_observed').default(0).notNull(),
  windowsCount: integer('windows_count').default(0).notNull(),
  alertsCritical: integer('alerts_critical').default(0).notNull(),
  alertsHigh: integer('alerts_high').default(0).notNull(),
  alertsMedium: integer('alerts_medium').default(0).notNull(),
  alertsLow: integer('alerts_low').default(0).notNull(),
  totalsComplete: boolean('totals_complete').default(false).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  pk: primaryKey({ columns: [table.deviceId, table.day] }),
}));
