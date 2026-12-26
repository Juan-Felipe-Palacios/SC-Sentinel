// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorize, clientIp } from '@/lib/auth/resolve';
import { checkGuestRequestLimit, guestRateLimitResponse } from '@/lib/rate-limit/guest';
import { logServerError } from '@/lib/logging/error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_SOURCE_URL =
  'https://raw.githubusercontent.com/bitwire-it/ipblocklist/main/stats/latest.json';

const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' };
// El fetch de upstream ya se cachea 300 s; la respuesta puede reutilizarse en el
// navegador el mismo tiempo. `private` porque la ruta exige sesión.
const successHeaders = { 'Cache-Control': 'private, max-age=300' };

const BlocklistSideSchema = z.object({
  raw_total: z.number(),
  unique_pre_collapse: z.number(),
  stats: z.object({
    ipv6_count: z.number(),
    networks_count: z.number(),
    single_ips_count: z.number(),
    total_optimized_count: z.number(),
    top_metrics: z.object({
      total_ipv4_addresses_covered: z.number(),
      cidr_distribution: z.record(z.string(), z.number()),
    }),
  }),
  sources: z.record(z.string(), z.number()),
});

const BlocklistLatestSchema = z.object({
  timestamp: z.string(),
  inbound: BlocklistSideSchema,
  outbound: BlocklistSideSchema,
});

type BlocklistSide = z.infer<typeof BlocklistSideSchema>;

function simplify(side: BlocklistSide) {
  const topSources = Object.entries(side.sources)
    .map(([url, count]) => ({ url, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  return {
    rawTotal: side.raw_total,
    uniquePreCollapse: side.unique_pre_collapse,
    optimized: side.stats.total_optimized_count,
    singleIps: side.stats.single_ips_count,
    networks: side.stats.networks_count,
    ipv6: side.stats.ipv6_count,
    ipv4Covered: side.stats.top_metrics.total_ipv4_addresses_covered,
    cidrDistribution: side.stats.top_metrics.cidr_distribution,
    sources: Object.keys(side.sources).length,
    topSources,
  };
}

function upstreamUnavailable() {
  return NextResponse.json(
    { status: 'unavailable', reason: 'upstream_error', inbound: null, outbound: null },
    { status: 502, headers: noStoreHeaders }
  );
}

export async function GET(request: NextRequest) {
  const check = await authorize(request, { requiredRole: 'operator', allowGuest: true });
  if (!check.ok) return check.response;

  // `/demo` es público: el límite se ata a la IP para no quemar egress.
  if (check.auth.role === 'guest') {
    const limit = checkGuestRequestLimit(clientIp(request));
    if (!limit.allowed) return guestRateLimitResponse(limit.retryAfterSeconds);
    // La demo pública no consulta el feed upstream: sin egress, sin depender
    // de un tercero y sin gastar cuota del plan gratuito (auditoría 0.1.16, L3).
    return NextResponse.json(
      { status: 'unavailable', reason: 'demo_mode', inbound: null, outbound: null },
      { status: 200, headers: noStoreHeaders }
    );
  }

  const sourceUrl = process.env.BLOCKLIST_STATS_URL ?? DEFAULT_SOURCE_URL;

  let res: Response;
  try {
    res = await fetch(sourceUrl, {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(5000),
    });
  } catch (error) {
    logServerError('blocklist_stats_failed', error, { includeMessage: true });
    return upstreamUnavailable();
  }

  if (!res.ok) {
    logServerError('blocklist_stats_failed', new Error(`upstream HTTP ${res.status}`), {
      code: 'upstream_http',
    });
    return upstreamUnavailable();
  }

  let payload: unknown;
  try {
    payload = await res.json();
  } catch (error) {
    logServerError('blocklist_stats_failed', error);
    return upstreamUnavailable();
  }

  const parsed = BlocklistLatestSchema.safeParse(payload);
  if (!parsed.success) {
    // Nunca devolver ceros como si fueran datos reales.
    logServerError('blocklist_stats_invalid_shape', parsed.error, { code: 'invalid_shape' });
    return NextResponse.json(
      {
        status: 'unavailable',
        reason: 'invalid_shape',
        timestamp: null,
        inbound: null,
        outbound: null,
      },
      { status: 200, headers: noStoreHeaders }
    );
  }

  const data = parsed.data;
  return NextResponse.json(
    {
      status: 'ok',
      timestamp: data.timestamp,
      inbound: simplify(data.inbound),
      outbound: simplify(data.outbound),
    },
    { status: 200, headers: successHeaders }
  );
}
