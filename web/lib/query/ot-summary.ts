// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Read model `ot_summary` (M6 OT): resumen para la vista OT bajo demanda.

import { sql } from 'drizzle-orm';
import { getRangeBounds, type RangeBounds } from './range';
import { defaultQueryDb, bigintToNumber, queryRows, type QueryDb } from './db-rows';
import type { QueryRange } from '@/lib/schemas/query';
import type { OtSummaryResponse, OtSummaryProtocol } from '@/lib/api-types';
import { deriveOtEdges, parseJsonObject, OT_TOPOLOGY_NODE_CAP, OT_TOPOLOGY_EDGE_CAP, OT_TOPOLOGY_ACTIVE_DAYS } from './ot-topology';
import { sanitizeClassCValue } from '@/lib/schemas/ingest';

interface RoleRow { role: string; cnt: number | string | null; }
interface ProtocolRow { proto: string; cnt: number | string | null; }
interface SeverityRow { severity: string; cnt: number | string | null; }
interface ActiveAssetRow { host_key: string; }
interface AlertEvidenceRow { rule_id: string; evidence: Record<string, unknown> | string | null; }

function emptySummary(range: QueryRange, bounds: RangeBounds): OtSummaryResponse {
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
): Promise<OtSummaryResponse> {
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
    byRole[sanitizeClassCValue(r.role)] = c;
    totalAssets += c;
  }

  const protocols: OtSummaryProtocol[] = protocolRows.map((r) => ({
    name: sanitizeClassCValue(r.proto),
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
  const nodeKeys = new Set(nodes.map((n) => sanitizeClassCValue(n.host_key)));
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