// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Selector multi-dispositivo (Fase 5, ADR-0034): muestra id y nombre, nunca IP/MAC.
// Se oculta con FEATURE_MULTIDEVICE apagada, para guest o si la ruta no responde.

'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import useSWR from 'swr';
import { Server } from 'lucide-react';
import { fetcher } from '@/lib/swr';
import { useDashboardRole } from './DashboardRoleContext';

interface DeviceOption {
  id: string;
  name: string | null;
}

/**
 * Devuelve `device_id` solo con FEATURE_MULTIDEVICE activa y fuera de guest.
 * Con la bandera apagada las vistas conservan su scope de un solo device.
 */
export function useSelectedDeviceId(): string | null {
  const { role, multideviceEnabled } = useDashboardRole();
  const searchParams = useSearchParams();
  if (!multideviceEnabled || role === 'guest') return null;
  const deviceId = searchParams.get('device_id');
  return deviceId ? deviceId : null;
}

/** Agrega `device_id` a una URL interna cuando hay un device seleccionado. */
export function withDeviceParam(url: string, deviceId: string | null): string {
  if (!deviceId) return url;
  return `${url}${url.includes('?') ? '&' : '?'}device_id=${encodeURIComponent(deviceId)}`;
}

export function DeviceSelector() {
  const { role, multideviceEnabled } = useDashboardRole();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const enabled = Boolean(multideviceEnabled) && role !== 'guest';

  const { data, error } = useSWR<{ devices: DeviceOption[] }>(
    enabled ? '/api/devices?fields=id,name' : null,
    fetcher,
    { revalidateOnFocus: false, dedupingInterval: 60000 }
  );

  if (!enabled || error || !data || data.devices.length === 0) return null;

  const selected = searchParams.get('device_id') ?? '';
  const devices = data.devices;
  const hasSelectedOption = selected === '' || devices.some((device) => device.id === selected);

  function handleChange(next: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (next) params.set('device_id', next);
    else params.delete('device_id');
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }

  return (
    <label className="flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 font-mono text-[11px] text-slate-300">
      <Server className="size-3.5 text-slate-400" strokeWidth={1.75} aria-hidden="true" />
      <span className="sr-only">Dispositivo</span>
      <select
        aria-label="Dispositivo"
        value={selected}
        onChange={(event) => handleChange(event.target.value)}
        className="max-w-[10rem] bg-transparent text-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
      >
        <option value="" className="bg-slate-950 text-slate-100">
          Todos (agregado)
        </option>
        {!hasSelectedOption ? (
          <option value={selected} className="bg-slate-950 text-slate-100">
            {selected}
          </option>
        ) : null}
        {devices.map((device) => (
          <option key={device.id} value={device.id} className="bg-slate-950 text-slate-100">
            {device.name ? `${device.name} (${device.id})` : device.id}
          </option>
        ))}
      </select>
    </label>
  );
}
