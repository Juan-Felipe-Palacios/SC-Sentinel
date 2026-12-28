// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
'use client';

import { useState } from 'react';
import useSWR from 'swr';
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import type { TrendsRange, TrendsResponse } from '@/lib/schemas/trends';
import { fetcher, FetchError } from '@/lib/swr';
import { formatBytes } from '@/lib/format';
import { useSelectedDeviceId, withDeviceParam } from './device-selector';

const SWR_OPTS = {
  refreshInterval: 300000,
  dedupingInterval: 60000,
  revalidateOnFocus: true,
  revalidateOnReconnect: true,
};

const RANGES: TrendsRange[] = ['30d', '90d'];

export function TrendsView({ initialRange }: { initialRange: TrendsRange }) {
  const [range, setRange] = useState<TrendsRange>(initialRange);
  const selectedDeviceId = useSelectedDeviceId();
  const { data, error, isLoading } = useSWR<TrendsResponse>(
    withDeviceParam(`/api/trends?range=${range}`, selectedDeviceId),
    fetcher,
    SWR_OPTS
  );

  const series = (data?.days ?? []).map((day) => ({
    day: day.day,
    bytes_in: day.bytes_in,
    bytes_out: day.bytes_out,
    alerts: day.alerts.critical + day.alerts.high + day.alerts.medium + day.alerts.low,
  }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-sky-400">Tendencias</p>
          <h2 className="mt-1 font-display text-2xl font-semibold text-slate-100">Tendencias diarias</h2>
          <p className="mt-1 text-sm text-slate-400">
            Serie diaria agregada de tráfico y alertas, conservada 90 días.
          </p>
        </div>
        <div className="flex gap-2" role="group" aria-label="Período de tendencias">
          {RANGES.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setRange(option)}
              aria-pressed={range === option}
              className={`rounded-lg border px-3 py-1.5 font-mono text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50 ${
                range === option
                  ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                  : 'border-slate-800 bg-slate-900/50 text-slate-400 hover:text-slate-200'
              }`}
            >
              {option === '30d' ? '30 días' : '90 días'}
            </button>
          ))}
        </div>
      </div>

      {isLoading && !data ? (
        <div className="h-64 animate-pulse rounded-xl border border-slate-800 bg-slate-900/40" />
      ) : error ? (
        <p className="text-sm text-slate-400">
          {error instanceof FetchError && error.status === 503
            ? 'Servicio de datos no disponible.'
            : error instanceof FetchError && error.status === 404
              ? 'Las tendencias diarias no están activas.'
              : 'No se pudieron cargar las tendencias.'}
        </p>
      ) : !data || data.days.length === 0 ? (
        <div className="flex h-64 flex-col items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/40 text-center">
          <p className="font-display text-sm font-semibold text-slate-100">Sin datos</p>
          <p className="max-w-xs text-xs leading-5 text-slate-400">
            Cuando el rollup diario procese ventanas, la serie aparece acá.
          </p>
        </div>
      ) : (
        <>
          {!data.totals_complete ? (
            <p
              className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300"
              role="status"
            >
              Datos parciales: algunas ventanas no informan totales reales. Los bytes y paquetes pueden
              estar incompletos
              {data.metric_source === 'hosts_observed'
                ? '; se muestran solo hosts observados y alertas.'
                : '.'}
            </p>
          ) : null}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-slate-500">Bytes in</p>
              <p className="mt-1 font-display text-lg font-semibold text-slate-100">
                {formatBytes(data.totals.bytes_in)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-slate-500">Bytes out</p>
              <p className="mt-1 font-display text-lg font-semibold text-slate-100">
                {formatBytes(data.totals.bytes_out)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-slate-500">Paquetes</p>
              <p className="mt-1 font-display text-lg font-semibold text-slate-100">
                {data.totals.packets.toLocaleString('es-AR')}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
              <p className="font-mono text-[10px] uppercase tracking-wider text-slate-500">Alertas</p>
              <p className="mt-1 font-display text-lg font-semibold text-slate-100">
                {(
                  data.totals.alerts.critical +
                  data.totals.alerts.high +
                  data.totals.alerts.medium +
                  data.totals.alerts.low
                ).toLocaleString('es-AR')}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
            <p className="mb-3 font-mono text-[10px] uppercase tracking-[0.2em] text-sky-400">
              Tráfico diario
            </p>
            <div
              className="h-72 w-full"
              role="img"
              aria-label="Gráfico de tendencias diarias: bytes de entrada y salida y alertas por día"
            >
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={series} margin={{ top: 12, right: 6, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="day"
                    tickLine={false}
                    axisLine={{ stroke: '#334155' }}
                    minTickGap={48}
                    tick={{ fill: '#94a3b8', fontSize: 10 }}
                  />
                  <YAxis
                    width={60}
                    tickLine={false}
                    axisLine={{ stroke: '#334155' }}
                    tick={{ fill: '#94a3b8', fontSize: 10 }}
                    tickFormatter={(value: number) => formatBytes(value, 0)}
                  />
                  <Tooltip
                    contentStyle={{
                      background: '#020617',
                      border: '1px solid #1e293b',
                      borderRadius: 12,
                      fontSize: 12,
                    }}
                    labelStyle={{ color: '#94a3b8' }}
                  />
                  <Area
                    type="monotone"
                    dataKey="bytes_in"
                    name="Entrada"
                    stroke="#38bdf8"
                    strokeWidth={2}
                    fill="#38bdf8"
                    fillOpacity={0.15}
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="bytes_out"
                    name="Salida"
                    stroke="#c084fc"
                    strokeWidth={2}
                    fill="#c084fc"
                    fillOpacity={0.12}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="alerts"
                    name="Alertas"
                    fill="#f59e0b"
                    fillOpacity={0.5}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
