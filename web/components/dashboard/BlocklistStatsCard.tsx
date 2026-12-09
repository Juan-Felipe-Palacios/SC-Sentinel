// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
'use client';

import useSWR from 'swr';
import { Shield, Globe, Database } from 'lucide-react';
import { fetcher } from '@/lib/swr';
import { formatNum } from '@/lib/format';
import { formatBlocklistUpdated } from './blocklist-stats-view';

interface BlocklistSide {
  rawTotal: number;
  uniquePreCollapse: number;
  optimized: number;
  singleIps: number;
  networks: number;
  ipv6: number;
  ipv4Covered: number;
  sources: number;
}

interface BlocklistStatsResponse {
  status?: 'ok' | 'unavailable';
  reason?: string;
  timestamp: string | null;
  inbound: BlocklistSide | null;
  outbound: BlocklistSide | null;
}

export function BlocklistStatsCard() {
  const { data, error } = useSWR<BlocklistStatsResponse>('/api/blocklist-stats', fetcher, {
    refreshInterval: 300000,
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
    </div>
  );
}
