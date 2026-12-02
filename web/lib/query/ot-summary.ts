// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Read model `ot_summary` (M6 OT): resumen para la vista OT bajo demanda.

import { sql } from 'drizzle-orm';
import { getRangeBounds, type RangeBounds } from './range';
import { defaultQueryDb, bigintToNumber, isoOrNull, queryRows, type QueryDb } from './db-rows';
import type { QueryRange } from '@/lib/schemas/query';
import type { OtTopologyEdge } from '@/lib/api-types';
import { deriveOtEdges, OT_TOPOLOGY_NODE_CAP, OT_TOPOLOGY_EDGE_CAP, OT_TOPOLOGY_ACTIVE_DAYS } from './ot-topology';

export interface OtSummaryAssets {
  total: number;
  by_role: Record<string, number>;
}

export interface OtSummaryProtocol {
  name: string;
  count: number;
}

export interface OtSummaryAlerts {
  total: number;
  by_severity: Record<string, number>;
}

export interface OtSummaryTopology {
  nodes: number;
  edges: number;
  truncated: { nodes: boolean; edges: boolean };
}

export interface OtSummaryResult {
  range: QueryRange;
  period: { start: string; end: string };
  assets: OtSummaryAssets;
  protocols: OtSummaryProtocol[];
  alerts: OtSummaryAlerts;
  topology: OtSummaryTopology;
  edges: OtTopologyEdge[];
}

interface RoleRow { role: string; cnt: number | string | null; }
interface ProtocolRow { proto: string; cnt: number | string | null; }
interface SeverityRow { severity: string; cnt: number | string | null; }
interface ActiveAssetRow { host_key: string; }
interface AlertEvidenceRow { rule_id: string; evidence: Record<string, unknown> | string | null; }

function parseJsonObject(value: unknown): Record<string, unknown> | null {
  if (!value) return null;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function emptySummary(range: QueryRange, bounds: RangeBounds): OtSummaryResult {
  return {
    range,
    period: { start: bounds.start.toISOString(), end: bounds.end.toISOString() },
    assets: { total: 0, by_role: {} },
    protocols: [],
    alerts: { total: 0, by_severity: {} },
    topology: { nodes: 0, edges: 0, truncated: { nodes: false, edges: false } },
    edges: [],
  };
}

export async function queryOtSummary(
  range: QueryRange = '24h',
  deviceId?: string | null,
  database: QueryDb = defaultQueryDb,
  now: Date = new Date(),
  bounds?: RangeBounds
): Promise<OtSummaryResult> {
  if (!deviceId) {
    const b = bounds ?? getRangeBounds(range, now);
    return emptySummary(range, b);
  }

  const { start, end } = bounds ?? getRangeBounds(range, now);
  const startIso = start.toISOString();
  const endIso = end.toISOString();
  const cutoff = new Date(now.getTime() - OT_TOPOLOGY_ACTIVE_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const [roleRows, protocolRows, severityRows, activeRows, alertRows] = await Promise.all([
    queryRows<RoleRow>(
      database,
      sql`SELECT role, COUNT(*)::bigint AS cnt
          FROM ot_assets
          WHERE device_id = ${deviceId}
          GROUP BY role`
    ),
    queryRows<ProtocolRow>(
      database,
      sql`SELECT p.proto AS proto, COUNT(*)::bigint AS cnt
          FROM ot_assets a,
               LATERAL jsonb_array_elements_text(a.protocols) AS p(proto)
          WHERE a.device_id = ${deviceId}
          GROUP BY p.proto
          ORDER BY cnt DESC, p.proto ASC
          LIMIT 8`
    ),
    queryRows<SeverityRow>(
      database,
      sql`SELECT a.severity, COUNT(*)::bigint AS cnt
          FROM alerts a
          INNER JOIN flow_windows fw ON fw.window_id = a.window_id
          WHERE fw.device_id = ${deviceId}
            AND fw.start_at >= ${startIso}::timestamptz
            AND fw.start_at < ${endIso}::timestamptz
            AND a.rule_id LIKE 'ot_%'
            AND a.status = 'open'
          GROUP BY a.severity`
    ),
    queryRows<ActiveAssetRow>(
      database,
      sql`SELECT host_key
          FROM ot_assets
          WHERE device_id = ${deviceId}
            AND last_seen >= ${cutoff}::timestamptz
          ORDER BY last_seen DESC, host_key ASC
          LIMIT ${OT_TOPOLOGY_NODE_CAP + 1}`
    ),
    queryRows<AlertEvidenceRow>(
      database,
      sql`SELECT a.rule_id, a.evidence
          FROM alerts a
          INNER JOIN flow_windows fw ON fw.window_id = a.window_id
          WHERE fw.device_id = ${deviceId}
            AND fw.start_at >= ${startIso}::timestamptz
            AND fw.start_at < ${endIso}::timestamptz
            AND a.rule_id LIKE 'ot_%'`
    ),
  ]);

  let totalAssets = 0;
  const byRole: Record<string, number> = {};
  for (const r of roleRows) {
    const c = bigintToNumber(r.cnt);
    byRole[r.role] = c;
    totalAssets += c;
  }

  const protocols: OtSummaryProtocol[] = protocolRows.map((r) => ({
    name: r.proto,
    count: bigintToNumber(r.cnt),
  }));

  const bySeverity: Record<string, number> = {};
  let openTotal = 0;
  for (const r of severityRows) {
    const c = bigintToNumber(r.cnt);
    bySeverity[r.severity] = c;
    openTotal += c;
  }

  const truncatedNodes = activeRows.length > OT_TOPOLOGY_NODE_CAP;
  const nodes = activeRows.slice(0, OT_TOPOLOGY_NODE_CAP);
  const nodeKeys = new Set(nodes.map((n) => n.host_key));
  const evidences = alertRows.map((r) => {
    const ev = parseJsonObject(r.evidence);
    return { rule_id: r.rule_id, client: ev?.client, server: ev?.server };
  });
  const edges = deriveOtEdges(nodeKeys, evidences);
  const truncatedEdges = edges.length > OT_TOPOLOGY_EDGE_CAP;

  return {
    range,
    period: { start: startIso, end: endIso },
    assets: { total: totalAssets, by_role: byRole },
    protocols,
    alerts: { total: openTotal, by_severity: bySeverity },
    topology: {
      nodes: nodes.length,
      edges: Math.min(edges.length, OT_TOPOLOGY_EDGE_CAP),
      truncated: { nodes: truncatedNodes, edges: truncatedEdges },
    },
    edges: edges.slice(0, OT_TOPOLOGY_EDGE_CAP),
  };
}