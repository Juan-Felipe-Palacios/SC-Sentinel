// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import {
  ArrowDownUp,
  Package,
  ShieldAlert,
  Server,
  RefreshCw,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { QueryRange } from '@/lib/schemas/query';
import type { AlertsResponse, HealthMetric, OverviewResponse } from '@/lib/api-types';
import { fetcher, FetchError } from '@/lib/swr';
import { formatBytes, formatNum } from '@/lib/format';
import { AgentHealthCard } from './AgentHealthCard';
import { BlocklistStatsCard } from './BlocklistStatsCard';
import { AiInsightCard } from './AiInsightCard';
import { StatCard } from './StatCard';
import { TrafficPanel } from './TrafficPanel';
import { HostDrillDown } from './HostDrillDown';
import { formatZoomLabel, formatZoomSpan, zoomParams, type ZoomRange } from '@/lib/zoom';
import { TopHostsTable } from './TopHostsTable';
import { TopPortsTable } from './TopPortsTable';
import { AsnDistribution } from './AsnDistribution';
import { GeoDistribution } from './GeoDistribution';
import { RiskSummary } from './RiskSummary';
import { RecentAlerts } from './RecentAlerts';
import { SeverityChips } from './SeverityChips';
import { useDashboardRole } from './DashboardRoleContext';
import { useSelectedDeviceId, withDeviceParam } from './device-selector';
import { ExportBar } from './ExportBar';

const REFRESH_MS = 30000;

function SkeletonBlock({ className }: { className: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-xl border border-slate-800 bg-slate-900/60 ${className}`} />;
}

export function OverviewView({ range }: { range: QueryRange }) {
  const { role } = useDashboardRole();
  const selectedDeviceId = useSelectedDeviceId();
  // Drill-down: período exacto elegido con el zoom; acota todas las consultas.
  const [zoom, setZoom] = useState<ZoomRange | null>(null);

  // Cambiar el rango global invalida la ventana recortada (puede quedar afuera).
  useEffect(() => {
    setZoom(null);
  }, [range]);

  const zoomSuffix = zoomParams(zoom);
  const overviewKey = withDeviceParam(`/api/query?metric=overview&range=${range}${zoomSuffix}`, selectedDeviceId);
  const alertsKey = withDeviceParam(`/api/query?metric=alerts&range=${range}${zoomSuffix}`, selectedDeviceId);
  const healthKey = withDeviceParam('/api/query?metric=health', selectedDeviceId);

  const overview = useSWR<OverviewResponse>(overviewKey, fetcher, { refreshInterval: REFRESH_MS });
  const alerts = useSWR<AlertsResponse>(alertsKey, fetcher, { refreshInterval: REFRESH_MS });
  const health = useSWR<HealthMetric>(healthKey, fetcher, { refreshInterval: REFRESH_MS });

  const anyError = overview.error ?? alerts.error ?? health.error;
  const sessionExpired = anyError instanceof FetchError && anyError.status === 401;

  if (sessionExpired) {
    return (
      <div className="mx-auto max-w-md rounded-xl border-slate-800/80 bg-slate-900/60 p-8 text-center">
        <TriangleAlert className="mx-auto size-6 text-amber-400" strokeWidth={1.5} aria-hidden="true" />
        <h2 className="mt-4 font-display text-lg font-semibold text-slate-100">Tu sesión expiró</h2>
        <p className="mt-2 text-sm leading-6 text-slate-400">
          {role === 'guest'
            ? 'La sesión de visitante dura 1 hora. Volvé a entrar para seguir viendo la demostración.'
            : 'Por seguridad, la sesión de administrador dura 8 horas. Volvé a entrar para seguir viendo el panel.'}
        </p>
        <Link
          href="/login"
          className="mt-6 inline-flex items-center justify-center rounded-lg border border-sky-400/40 bg-sky-400/10 px-5 py-2.5 font-display text-sm font-semibold text-sky-400 transition-colors hover:bg-sky-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
        >
          Volver a entrar
        </Link>
      </div>
    );
  }

  if (overview.error && !overview.data) {
    const unavailable = overview.error instanceof FetchError && overview.error.status === 503;
    return (
      <div className="mx-auto max-w-md rounded-xl border-slate-800/80 bg-slate-900/60 p-8 text-center">
        <TriangleAlert className="mx-auto size-6 text-orange-400" strokeWidth={1.5} aria-hidden="true" />
        <h2 className="mt-4 font-display text-lg font-semibold text-slate-100">
          {unavailable ? 'Servicio de datos no disponible' : 'No se pudo cargar el resumen'}
        </h2>
        <p className="mt-2 text-sm leading-6 text-slate-400">
          {unavailable
            ? 'El servicio de datos no está disponible en este momento. No es un período sin datos. Reintentá en unos minutos.'
            : `${overview.error instanceof FetchError ? `El servidor respondió ${overview.error.status}.` : 'Error de conexión.'} Revisá la conexión y reintentá.`}
        </p>
        <button
          type="button"
          onClick={() => void overview.mutate()}
          className="mt-6 inline-flex items-center gap-2 rounded-xl border-slate-800/80 px-5 py-2.5 font-display text-sm font-semibold text-slate-100 transition-colors hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
        >
          <RefreshCw className="size-4" aria-hidden="true" />
          Reintentar
        </button>
      </div>
    );
  }

  if (!overview.data) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Cargando resumen">
        <SkeletonBlock className="h-24" />
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => <SkeletonBlock key={i} className="h-28" />)}
        </div>
        <SkeletonBlock className="h-72" />
        <div className="grid gap-4 lg:grid-cols-5">
          <SkeletonBlock className="h-80 lg:col-span-3" />
          <SkeletonBlock className="h-80 lg:col-span-2" />
        </div>
        <div className="grid gap-4 lg:grid-cols-5">
          <SkeletonBlock className="h-64 lg:col-span-3" />
          <SkeletonBlock className="h-64 lg:col-span-2" />
        </div>
        <SkeletonBlock className="h-48" />
      </div>
    );
  }

  const {
    totals,
    series,
    top_hosts: topHosts,
    top_ports: topPorts,
    top_countries: topCountries,
    top_asns: topAsns,
    protocols,
    risk,
    period,
    last_data_at: lastDataAt,
    last_traffic_at: lastTrafficAt,
  } = overview.data;
  const hasTraffic = totals.bytes_in + totals.bytes_out > 0;
  const periodLabel = `${new Date(period.start).toLocaleString('es-AR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })} → ${new Date(period.end).toLocaleString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })}`;

  return (
    <div className="space-y-5">
      {/* Estado del agente */}
      <AgentHealthCard health={health.data} />
      <BlocklistStatsCard />
      <ExportBar range={range} zoom={zoom} />

      {!hasTraffic ? (
        <div
          role="status"
          className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm leading-6 text-amber-300"
        >
          <p className="font-display font-semibold">
            {totals.windows_count === 0
              ? 'Sin datos en el período seleccionado'
              : 'Ventanas recibidas, sin tráfico observado'}
          </p>
          <p className="mt-1 text-xs leading-5 text-amber-200/80">
            {totals.windows_count === 0
              ? lastDataAt
                ? `Última ventana recibida: ${new Date(lastDataAt).toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short' })}.`
                : 'El dispositivo todavía no reportó ninguna ventana.'
              : lastTrafficAt
                ? `Último tráfico observado: ${new Date(lastTrafficAt).toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short' })}. Las ventanas recientes existen pero no contienen bytes ni paquetes.`
                : 'El dispositivo nunca registró tráfico; solo ventanas vacías.'}{' '}
            Si el servicio estuviera caído, verías un error de disponibilidad en lugar de este aviso.
          </p>
        </div>
      ) : null}

      {zoom ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sc-viz-in/30 bg-sc-viz-in/5 px-4 py-2.5">
          <p className="font-mono text-[11px] text-sc-text">
            <span className="text-sc-viz-in">Vista filtrada</span> · {formatZoomLabel(zoom)}{' '}
            <span className="text-sc-text-muted">({formatZoomSpan(zoom)})</span>{' '}
            <span className="text-sc-text-muted">— KPIs, gráficos y tablas usan este período</span>
          </p>
          <button
            type="button"
            onClick={() => setZoom(null)}
            className="inline-flex items-center gap-1 rounded-md border sc-hairline px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.12em] text-sc-text-muted transition-colors hover:text-sc-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sc-viz-in/50"
          >
            <X className="size-3" strokeWidth={2} aria-hidden="true" />
            Quitar filtro
          </button>
        </div>
      ) : null}

      {/* KPIs consolidados */}
      <div className="grid auto-rows-fr grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard
          icon={ArrowDownUp}
          label="Bytes totales"
          value={formatBytes(totals.bytes_in + totals.bytes_out)}
          sub={`↑ ${formatBytes(totals.bytes_in)} · ↓ ${formatBytes(totals.bytes_out)}`}
          accent="in"
        />
        <StatCard
          icon={Package}
          label="Paquetes totales"
          value={formatNum(totals.packets_in)}
          sub={`${formatNum(totals.windows_count)} ventanas agregadas`}
          accent="out"
        />
        <StatCard
          icon={ShieldAlert}
          label="Alertas"
          value={formatNum(totals.alerts_count)}
          sub={`Ventana ${range}`}
          accent="warn"
        >
          <SeverityChips counts={totals.alerts_by_severity} />
        </StatCard>
        <StatCard
          icon={Server}
          label="Hosts únicos"
          value={formatNum(totals.hosts_count)}
          sub={`${formatNum(totals.countries_count)} países observados`}
          accent="neutral"
        />
      </div>

      {/* Análisis IA (lote, refresh 30 s — D8) */}
      <AiInsightCard />

      {/* Dinámica de tráfico multiformato */}
      <TrafficPanel
        range={range}
        series={series}
        hosts={topHosts}
        ports={topPorts}
        protocols={protocols}
        countries={topCountries}
        periodLabel={periodLabel}
        zoom={zoom}
        onApplyZoom={setZoom}
      />

      {/* Drill-down nivel 2/3: hosts del período y actividad ventana por ventana */}
      <HostDrillDown range={range} zoom={zoom} />

      {/* Destinos y puertos */}
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <TopHostsTable hosts={topHosts} />
        </div>
        <div className="lg:col-span-2">
          <TopPortsTable ports={topPorts} protocols={protocols} />
        </div>
      </div>

      {/* Geografía y riesgo determinista */}
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="lg:col-span-3">
          <GeoDistribution countries={topCountries} />
        </div>
        <div className="lg:col-span-2">
          <RiskSummary risk={risk} hostsCount={totals.hosts_count} />
        </div>
      </div>

      {/* Sistemas autónomos (ASN): agregado por ventana, sin desglose por host */}
      <AsnDistribution asns={topAsns} />

      {/* Alertas recientes */}
      <RecentAlerts alerts={alerts.data?.alerts ?? []} />
    </div>
  );
}
