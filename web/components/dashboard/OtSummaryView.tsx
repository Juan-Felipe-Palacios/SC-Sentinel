// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
'use client';

import { useMemo } from 'react';
import useSWR from 'swr';
import { Activity, AlertTriangle, Network, Server } from 'lucide-react';
import type { OtAssetRecord } from '@/lib/query/ot-assets';
import type { OtSummaryResponse } from '@/lib/api-types';
import type { QueryRange } from '@/lib/schemas/query';
import { fetcher, FetchError } from '@/lib/swr';
import { StatCard } from './StatCard';
import { OtNetworkMap } from './OtNetworkMap';
import { useSelectedDeviceId, withDeviceParam } from './device-selector';

const SWR_OPTS = {
  refreshInterval: 300000,
  dedupingInterval: 300000,
  revalidateIfStale: false,
  revalidateOnFocus: true,
  revalidateOnReconnect: true,
};

export function OtSummaryView({ range, deviceId }: { range: QueryRange; deviceId: string | null }) {
  const selectedDeviceId = useSelectedDeviceId();
  const summaryKey = withDeviceParam(`/api/query?metric=ot_summary&range=${range}`, selectedDeviceId);
  const { data: summary, error: summaryError, isLoading } = useSWR<OtSummaryResponse>(
    summaryKey,
    fetcher,
    SWR_OPTS
  );

  const effectiveDeviceId = selectedDeviceId ?? deviceId;
  const assetsKey = effectiveDeviceId
    ? `/api/devices/${encodeURIComponent(effectiveDeviceId)}/ot-assets?limit=50`
    : null;
  const { data: assetsData } = useSWR<{ device_id: string; count: number; assets: OtAssetRecord[] }>(
    assetsKey,
    fetcher,
    SWR_OPTS
  );

  const assets = useMemo(() => assetsData?.assets ?? [], [assetsData]);

  const nodes = useMemo(
    () =>
      assets.map((a) => ({
        host_key: a.host_key,
        label: a.label,
        role: a.role,
        protocols: a.protocols.filter((p): p is string => typeof p === 'string'),
        last_seen: a.last_seen,
      })),
    [assets]
  );

  return (
    <div className="space-y-5">
      <div>
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-sky-400">OT</p>
        <h2 className="mt-1 font-display text-2xl font-semibold text-slate-100">Vista OT</h2>
        <p className="mt-1 text-sm text-slate-400">
          Activos observados, protocolos y alertas OT del período seleccionado.
        </p>
      </div>

      {isLoading && !summary ? (
        <div className="h-24 animate-pulse rounded-xl border border-slate-800 bg-slate-900/40" />
      ) : summaryError ? (
        <p className="text-sm text-slate-400">
          {summaryError instanceof FetchError && summaryError.status === 503
            ? 'Servicio de datos no disponible.'
            : 'No se pudo cargar el resumen OT.'}
        </p>
      ) : !summary ? null : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard icon={Server} label="Activos OT" value={String(summary.assets.total)} accent="in" />
            <StatCard
              icon={Network}
              label="Protocolos OT"
              value={String(summary.protocols.length)}
              accent="out"
            />
            <StatCard
              icon={AlertTriangle}
              label="Alertas OT"
              value={String(summary.alerts.total)}
              accent="warn"
            />
            <StatCard
              icon={Activity}
              label="Nodos"
              value={String(summary.topology.nodes)}
              accent="neutral"
            />
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <p className="mb-3 font-mono text-[10px] uppercase tracking-[0.2em] text-sky-400">
              Mapa OT observado
            </p>
            {nodes.length === 0 ? (
              <p className="text-sm text-slate-400">Sin activos OT observados.</p>
            ) : (
              <>
                <OtNetworkMap nodes={nodes} edges={summary.edges} />
                {summary.topology.truncated.nodes || summary.topology.truncated.edges ? (
                  <p className="mt-2 text-xs text-amber-400">
                    Mapa truncado: se muestran los primeros {summary.topology.nodes} nodos y{' '}
                    {summary.topology.edges} aristas.
                  </p>
                ) : null}
              </>
            )}
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <p className="mb-3 font-mono text-[10px] uppercase tracking-[0.2em] text-sky-400">
              Activos observados
            </p>
            {assets.length === 0 ? (
              <p className="text-sm text-slate-400">Sin activos OT.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-slate-400">
                      <th className="pb-2">Host</th>
                      <th className="pb-2">Rol</th>
                      <th className="pb-2">Protocolos</th>
                      <th className="pb-2">Última vez</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assets.slice(0, 50).map((a) => (
                      <tr key={a.id} className="border-t border-slate-800">
                        <td className="py-2 text-slate-200">{a.label ?? a.host_key}</td>
                        <td className="py-2 text-slate-400">{a.role}</td>
                        <td className="py-2 text-slate-400">
                          {a.protocols.filter((p): p is string => typeof p === 'string').join(', ')}
                        </td>
                        <td className="py-2 text-slate-400">{a.last_seen}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}