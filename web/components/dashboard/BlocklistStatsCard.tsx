// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
'use client';

import useSWR from 'swr';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  LineChart,
  Line,
} from 'recharts';
import { Shield, Globe, Database } from 'lucide-react';
import { fetcher } from '@/lib/swr';
import { formatNum } from '@/lib/format';
import {
  formatBlocklistUpdated,
  topSources,
  formatHistoryDate,
} from './blocklist-stats-view';

interface BlocklistSide {
  rawTotal: number;
  uniquePreCollapse: number;
  optimized: number;
  singleIps: number;
  networks: number;
  ipv6: number;
  ipv4Covered: number;
  cidrDistribution: Record<string, number>;
  sources: number;
  topSources: { url: string; count: number }[];
}

interface BlocklistStatsResponse {
  status?: 'ok' | 'unavailable';
  reason?: string;
  timestamp: string | null;
  inbound: BlocklistSide | null;
  outbound: BlocklistSide | null;
}

interface HistoryEntry {
  date: string;
  total: number;
}

interface HistoryResponse {
  status?: 'ok' | 'unavailable';
  entries: HistoryEntry[] | null;
}

export function BlocklistStatsCard() {
  const { data, error } = useSWR<BlocklistStatsResponse>('/api/blocklist-stats', fetcher, {
    refreshInterval: 300000,
  });
  const { data: historyData } = useSWR<HistoryResponse>('/api/blocklist-history', fetcher, {
    refreshInterval: 3600000,
  });

  if (error) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-sm text-slate-400">
        No se pudieron cargar las estadísticas del blocklist.
      </div>
    );
  }
  if (!data) {
    return (
      <div className="h-32 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60" />
    );
  }

  const inbound = data.inbound;
  const outbound = data.outbound;
  if (data.status === 'unavailable' || !inbound || !outbound) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-sm text-slate-400">
        Fuente no disponible. No se muestran ceros porque el feed no respondió con la forma esperada.
      </div>
    );
  }

  const updated = formatBlocklistUpdated(data.timestamp);

  const cidrPrefixes = Array.from(
    new Set([...Object.keys(inbound.cidrDistribution), ...Object.keys(outbound.cidrDistribution)])
  )
    .map(Number)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);

  const cidrData = cidrPrefixes.map((prefix) => ({
    prefix: `/${prefix}`,
    inbound: inbound.cidrDistribution[String(prefix)] ?? 0,
    outbound: outbound.cidrDistribution[String(prefix)] ?? 0,
  }));

  const historyEntries =
    historyData?.status === 'ok' && Array.isArray(historyData.entries)
      ? historyData.entries
      : [];
  const historyChartData = historyEntries.map((entry) => ({
    date: entry.date,
    total: entry.total,
  }));

  const topInbound = topSources(inbound.topSources, 5);
  const topOutbound = topSources(outbound.topSources, 5);

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Shield className="size-4 text-sky-400" aria-hidden="true" />
          <h3 className="font-display text-sm font-semibold text-slate-100">
            Blocklist en vivo (bitwire-it/ipblocklist)
          </h3>
        </div>
        <span className="font-mono text-[10px] text-slate-500">Actualizado: {updated}</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-wider text-slate-400">Inbound</p>
          <p className="mt-1 font-display text-lg font-bold text-sky-400">
            {formatNum(inbound.optimized)}
          </p>
          <p className="font-mono text-[10px] text-slate-500">
            {formatNum(inbound.sources)} fuentes · {formatNum(inbound.networks)} redes
          </p>
        </div>
        <div>
          <p className="font-mono text-[10px] uppercase tracking-wider text-slate-400">Outbound</p>
          <p className="mt-1 font-display text-lg font-bold text-purple-400">
            {formatNum(outbound.optimized)}
          </p>
          <p className="font-mono text-[10px] text-slate-500">
            {formatNum(outbound.sources)} fuentes · {formatNum(outbound.networks)} redes
          </p>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-2 font-mono text-[10px] text-slate-500">
        <Database className="size-3" aria-hidden="true" />
        <span>
          IPv4 cubiertas: {formatNum(inbound.ipv4Covered)} · IPv6: {formatNum(inbound.ipv6)}
        </span>
        <Globe className="size-3" aria-hidden="true" />
      </div>

      {cidrData.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-slate-400">
            Distribución CIDR
          </p>
          <div className="h-48 w-full" role="img" aria-label="Distribución CIDR de la blocklist">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={cidrData} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="prefix"
                  tickLine={false}
                  axisLine={{ stroke: '#334155' }}
                  tick={{ fill: '#94a3b8', fontSize: 9, fontFamily: 'var(--font-plex-mono)' }}
                />
                <YAxis
                  width={48}
                  tickLine={false}
                  axisLine={{ stroke: '#334155' }}
                  tick={{ fill: '#94a3b8', fontSize: 9, fontFamily: 'var(--font-plex-mono)' }}
                  tickFormatter={(value: number) => formatNum(value)}
                />
                <Tooltip
                  contentStyle={{
                    background: '#020617',
                    border: '1px solid #1e293b',
                    fontSize: 11,
                  }}
                />
                <Bar dataKey="inbound" name="Inbound" fill="#38bdf8" />
                <Bar dataKey="outbound" name="Outbound" fill="#c084fc" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {(topInbound.length > 0 || topOutbound.length > 0) && (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <p className="mb-1 font-mono text-[10px] uppercase tracking-wider text-slate-400">
              Top fuentes inbound
            </p>
            <ul className="space-y-1">
              {topInbound.map((source) => (
                <li
                  key={source.url}
                  className="flex items-center justify-between gap-2 font-mono text-[10px] text-slate-400"
                >
                  <span className="truncate" title={source.url}>
                    {source.url.replace(/^https?:\/\//, '')}
                  </span>
                  <span className="shrink-0 text-slate-200">{formatNum(source.count)}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="mb-1 font-mono text-[10px] uppercase tracking-wider text-slate-400">
              Top fuentes outbound
            </p>
            <ul className="space-y-1">
              {topOutbound.map((source) => (
                <li
                  key={source.url}
                  className="flex items-center justify-between gap-2 font-mono text-[10px] text-slate-400"
                >
                  <span className="truncate" title={source.url}>
                    {source.url.replace(/^https?:\/\//, '')}
                  </span>
                  <span className="shrink-0 text-slate-200">{formatNum(source.count)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {historyChartData.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-slate-400">
            Histórico IPv4 cubiertas
          </p>
          <div className="h-40 w-full" role="img" aria-label="Histórico de IPv4 cubiertas">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={historyChartData} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="date"
                  tickLine={false}
                  axisLine={{ stroke: '#334155' }}
                  minTickGap={40}
                  tick={{ fill: '#94a3b8', fontSize: 9, fontFamily: 'var(--font-plex-mono)' }}
                  tickFormatter={(value: string) => formatHistoryDate(value)}
                />
                <YAxis
                  width={56}
                  tickLine={false}
                  axisLine={{ stroke: '#334155' }}
                  tick={{ fill: '#94a3b8', fontSize: 9, fontFamily: 'var(--font-plex-mono)' }}
                  tickFormatter={(value: number) => formatNum(value)}
                />
                <Tooltip
                  contentStyle={{
                    background: '#020617',
                    border: '1px solid #1e293b',
                    fontSize: 11,
                  }}
                  labelFormatter={(value: unknown) => formatHistoryDate(String(value ?? ''))}
                />
                <Line
                  type="monotone"
                  dataKey="total"
                  name="IPv4 cubiertas"
                  stroke="#38bdf8"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}