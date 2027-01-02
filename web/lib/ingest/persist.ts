// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Persistencia transaccional del ingest (ADR-0008 + ADR-0015).
//
// Motivo: el route hacía seis escrituras sueltas (batch, ventana, host_stats,
// alerts, agent_health, devices). Si una fallaba a mitad, el batch y la ventana
// quedaban guardados y el 500 mandaba al agente a reintentar; el reintento
// encontraba `existingBatch` y devolvía `duplicate` sin escribir los
// secundarios. Resultado: ventanas huérfanas de host_stats y agent_health vacío.
//
// Ahora todas las escrituras viajan en una única transacción no interactiva
// (`sql.transaction`, el driver HTTP de Neon) y cada fila tiene un id
// determinista derivado del contenido. Eso da dos garantías:
//   1. o se guarda todo o no se guarda nada (no quedan ventanas a medias);
//   2. reenviar la misma ventana es idempotente y repara lo que faltara, así
//      que un reintento del agente nunca vuelve a dejar huecos.

import { createHash } from 'crypto';
import { alertDeadlines } from '@/lib/alerts/policy';
import { buildOtAssetsUpsertStatement, type OtAssetSeed } from '@/lib/ot/upsert';
import {
  buildDeviceInventoryUpsertStatement,
  type DeviceInventorySeed,
} from '@/lib/discovery/upsert';
import { formatSiemEvent } from '@/lib/siem/format';
import { siemTransport } from '@/lib/siem/config';
import { SIEM_MAX_QUEUE_BYTES, SIEM_MAX_QUEUE_ROWS } from '@/lib/siem/outbox';
import { isFeatureEnabled } from '@/lib/config/flags';

/** Etiqueta `sql` del driver de Neon (o un doble en tests). */
export type SqlTag = (strings: TemplateStringsArray, ...values: unknown[]) => unknown;

export interface HostStatInput {
  hostKey: string;
  ipDisplay: string | null;
  bytesIn: number;
  bytesOut: number;
  packets: number;
  country: string | null;
  riskScore: number;
}

export interface AlertInput {
  ruleId: string;
  severity: string;
  title: string;
  description: string;
  evidence: unknown;
}

export interface AgentHealthInput {
  captureStatus: string;
  packetsSeen: number;
  packetsDropped: number;
  parseErrors: number;
  queueDepth: number | null;
  spoolBytes: number | null;
  collectorPacketsReceived: number | null;
  collectorPacketsDropped: number | null;
  collectorParseErrors: number | null;
  collectorTemplatesCached: number | null;
  collectorFlowsNormalized: number | null;
  // Señales OT derivadas del bloque `ot` (M6).
  otAssetsCount: number | null;
  otProtocols: string[] | null;
  otEventsCount: number | null;
  /** Fase 1 (blacklist-bitwire): conteo de entradas de la blacklist aplicada en el nodo. */
  blacklistEntries?: number | null;
  /** F1.5: la ventana traía bloque `ot` y se descartó (columnas de agent_health). */
  otBlockDiscarded?: boolean;
  otBlockBytes?: number | null;
  otDiscardReason?: 'oversize' | 'invalid' | null;
  lastError: string | null;
}

export interface AsnStatInput {
  asn: number;
  asnOrg: string | null;
  bytes: number;
  hosts: number;
}

export interface PersistInput {
  deviceId: string;
  windowId: string;
  payloadHash: string;
  start: Date;
  end: Date;
  sequence: number;
  snapshot: unknown;
  hostStats: HostStatInput[];
  /** Top ASNs de la ventana (opcional: agente sin GeoLite2-ASN lo omite). */
  asnStats?: AsnStatInput[];
  alerts: AlertInput[];
  /**
   * Activos OT de la ventana (M6 E7). Van en UN statement extra, con la guarda
   * de `seen_windows` para que el reintento de la misma ventana no incremente el
   * contador. Sin activos no se agrega ningún statement.
   */
  otAssets?: OtAssetSeed[];
  /** Inventario LAN de la ventana (tarea 2.5): un statement extra; nunca en snapshot_json. */
  inventoryDevices?: DeviceInventorySeed[];
  health: AgentHealthInput;
  /** Solo se envía cuando el device acaba de enrolarse (ADR-0010). */
  promoteToActive: boolean;
}

/**
 * Id estable a partir del contenido: mismo (ventana, host) → mismo id, así el
 * `ON CONFLICT DO NOTHING` convierte un reintento en un no-op en lugar de un
 * duplicado. 24 hex = 96 bits, holgado para colisiones dentro de una ventana.
 */
export function stableId(prefix: string, ...parts: (string | number)[]): string {
  const digest = createHash('sha256').update(parts.join('\u0000')).digest('hex');
  return `${prefix}_${digest.slice(0, 24)}`;
}

/**
 * Construye la lista de sentencias que se ejecutarán como una sola transacción.
 * La primera devuelve la fila insertada del batch: si viene vacía es que la
 * ventana ya estaba registrada (reintento) y la respuesta es `duplicate`.
 */
export function buildPersistStatements(sql: SqlTag, input: PersistInput): unknown[] {
  const batchId = stableId('bat', input.deviceId, input.windowId);
  const windowDbId = stableId('win', input.deviceId, input.windowId);
  const statements: unknown[] = [];

  statements.push(sql`
    INSERT INTO ingest_batches (id, device_id, window_id, payload_hash, status)
    VALUES (${batchId}, ${input.deviceId}, ${input.windowId}, ${input.payloadHash}, 'processed')
    ON CONFLICT DO NOTHING
    RETURNING id`);

  // UNIQUE(device_id, start_at): otro window_id para el mismo intervalo no
  // crea una ventana nueva, igual que antes del cambio. `RETURNING id` indica
  // si esta petición insertó la ventana o si ya existía.
  statements.push(sql`
    INSERT INTO flow_windows (id, batch_id, device_id, window_id, start_at, end_at, sequence, snapshot_json)
    VALUES (${windowDbId}, ${batchId}, ${input.deviceId}, ${input.windowId},
            ${input.start.toISOString()}::timestamptz, ${input.end.toISOString()}::timestamptz,
            ${input.sequence}, ${JSON.stringify(input.snapshot)}::jsonb)
    ON CONFLICT DO NOTHING
    RETURNING id`);

  // Las FK de host_stats, asn_stats y alerts apuntan al `window_id` canónico
  // de flow_windows: si el intervalo ya estaba registrado con otro window_id,
  // el insert de arriba no entra y hay que referenciar el existente. Sin esto
  // la FK falla y el lote se pierde entero.
  const canonicalWindowId = sql`(
    SELECT fw.window_id FROM flow_windows AS fw
    WHERE fw.device_id = ${input.deviceId}
      AND fw.start_at = ${input.start.toISOString()}::timestamptz
  )`;

  for (const host of input.hostStats) {
    statements.push(sql`
      INSERT INTO host_stats (id, window_id, host_key, ip_display, bytes_in, bytes_out, packets, country, risk_score)
      VALUES (${stableId('hst', input.windowId, host.hostKey, host.ipDisplay ?? '')},
              ${canonicalWindowId}, ${host.hostKey}, ${host.ipDisplay}, ${host.bytesIn}, ${host.bytesOut},
              ${host.packets}, ${host.country}, ${String(host.riskScore)})
      ON CONFLICT DO NOTHING`);
  }

  // Top ASNs de la ventana: mismas garantías de idempotencia que host_stats
  // (id estable por ventana+ASN; el campo es opcional, p. ej. agente sin
  // GeoLite2-ASN cargada).
  for (const asn of input.asnStats ?? []) {
    statements.push(sql`
      INSERT INTO asn_stats (id, window_id, asn, asn_org, bytes, hosts)
      VALUES (${stableId('asn', input.windowId, asn.asn)},
              ${canonicalWindowId}, ${asn.asn}, ${asn.asnOrg}, ${asn.bytes}, ${asn.hosts})
      ON CONFLICT DO NOTHING`);
  }

  for (const alert of input.alerts) {
    const deadlines = alertDeadlines(alert.severity, input.start);
    statements.push(sql`
      INSERT INTO alerts (id, window_id, device_id, rule_id, severity, title, description, evidence, sla_due_at, expires_at)
      VALUES (${stableId('alt', input.windowId, alert.ruleId, alert.title)},
              ${canonicalWindowId}, ${input.deviceId}, ${alert.ruleId}, ${alert.severity}, ${alert.title}, ${alert.description},
              ${JSON.stringify(alert.evidence ?? null)}::jsonb, ${deadlines.slaDueAt.toISOString()}::timestamptz,
              ${deadlines.expiresAt.toISOString()}::timestamptz)
      ON CONFLICT DO NOTHING`);
  }

  // Productor SIEM: encolar alert.created por cada alerta de la ventana.
  if (isFeatureEnabled('FEATURE_SIEM')) {
    const transport = siemTransport();
    for (const alert of input.alerts) {
      const payload = formatSiemEvent('alert.created', {
        severity: alert.severity,
        event_type: alert.ruleId,
        count: 1,
        window_start: input.start.toISOString(),
      });
      statements.push(sql`
        INSERT INTO siem_outbox (event_type, payload, device_id, transport)
        SELECT 'alert.created', ${JSON.stringify(payload)}::jsonb, ${input.deviceId}, ${transport}
        WHERE (SELECT count(*) FROM siem_outbox) < ${SIEM_MAX_QUEUE_ROWS}
          AND (SELECT COALESCE(SUM(octet_length(payload::text) + octet_length(event_type) + 128), 0)
               FROM siem_outbox) < ${SIEM_MAX_QUEUE_BYTES}`);
    }
  }

  const otUpsert = buildOtAssetsUpsertStatement(sql, {
    deviceId: input.deviceId,
    windowEnd: input.end,
    assets: input.otAssets ?? [],
  });
  if (otUpsert) statements.push(otUpsert);

  const inventoryUpsert = buildDeviceInventoryUpsertStatement(sql, {
    deviceId: input.deviceId,
    devices: input.inventoryDevices ?? [],
  });
  if (inventoryUpsert) statements.push(inventoryUpsert);

  const h = input.health;
  statements.push(sql`
    INSERT INTO agent_health (id, device_id, capture_status, packets_seen, packets_dropped, parse_errors,
                              queue_depth, spool_bytes, collector_packets_received, collector_packets_dropped,
                              collector_parse_errors, collector_templates_cached, collector_flows_normalized,
                              ot_assets_count, ot_protocols, ot_events_count, blacklist_entries,
                              ot_block_discarded, ot_block_bytes, ot_discard_reason, last_error)
    VALUES (${stableId('hlt', input.windowId)}, ${input.deviceId}, ${h.captureStatus}, ${h.packetsSeen},
            ${h.packetsDropped}, ${h.parseErrors}, ${h.queueDepth}, ${h.spoolBytes},
            ${h.collectorPacketsReceived}, ${h.collectorPacketsDropped}, ${h.collectorParseErrors},
            ${h.collectorTemplatesCached}, ${h.collectorFlowsNormalized},
            ${h.otAssetsCount ?? null}, ${JSON.stringify(h.otProtocols ?? null)}::jsonb,
            ${h.otEventsCount ?? null}, ${h.blacklistEntries ?? null},
            ${h.otBlockDiscarded ?? false}, ${h.otBlockBytes ?? null}, ${h.otDiscardReason ?? null},
            ${h.lastError})
    ON CONFLICT DO NOTHING`);

  statements.push(
    input.promoteToActive
      ? sql`UPDATE devices SET last_seen_at = now(), status = 'active' WHERE id = ${input.deviceId}`
      : sql`UPDATE devices SET last_seen_at = now() WHERE id = ${input.deviceId}`
  );

  // El batch se registra como `processed` o `duplicate` según si la ventana
  // quedó asociada a él. Se decide al final, con la fila de flow_windows ya
  // resuelta dentro de la misma transacción.
  statements.push(sql`
    UPDATE ingest_batches
    SET status = CASE
      WHEN EXISTS (SELECT 1 FROM flow_windows WHERE batch_id = ${batchId}) THEN 'processed'
      ELSE 'duplicate'
    END
    WHERE id = ${batchId}`);

  return statements;
}
