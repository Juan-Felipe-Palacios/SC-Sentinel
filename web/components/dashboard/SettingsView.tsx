// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
// Configuración → Dispositivos (ADR-0010): alta manual y eliminación permanente.
// El token solo se muestra una vez; no se puede volver a leer desde la base.
'use client';

import { useEffect, useState } from 'react';
import useSWR from 'swr';
import { Ban, Check, Copy, KeyRound, Loader2, Moon, Plus, RefreshCw, Trash2, TriangleAlert } from 'lucide-react';
import type { Device, DevicesResponse, EnrollResponse } from '@/lib/api-types';
import { fetcher, FetchError } from '@/lib/swr';
import { timeAgo } from '@/lib/format';
import {
  blacklistAddFeedback,
  blacklistListUrl,
  blacklistNoteLabel,
} from './blacklist-managed-view';

const REFRESH_MS = 30_000;

const STATUS_STYLES: Record<string, string> = {
  active: 'text-emerald-400 border-emerald-400/40 bg-emerald-400/10',
  enrolled_pending: 'text-amber-400 border-amber-400/40 bg-amber-400/10',
  revoked: 'text-red-400 border-red-400/40 bg-red-400/10',
};

const STATUS_LABELS: Record<string, string> = {
  active: 'Activo',
  enrolled_pending: 'Pendiente de primer envío',
  revoked: 'Revocado',
};

function StatusChip({ status }: { status: string }) {
  const style = STATUS_STYLES[status] ?? 'text-slate-400 border-white/10 bg-slate-800/60';
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[8px] uppercase tracking-[0.2em] ${style}`}
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}

interface IssuedToken {
  device_id: string;
  token: string;
}

interface ManagedBlacklistEntry {
  id: string;
  ip_or_cidr: string;
  note: string | null;
  created_at: string;
}

interface ManagedBlacklistResponse {
  device_id: string;
  count: number;
  entries: ManagedBlacklistEntry[];
}

interface TrustPageItem {
  id: string;
  device_id: string;
  label: string | null;
  created_at: string | null;
  revoked_at: string | null;
  expires_at: string | null;
  last_rotated_at: string | null;
}

export function SettingsView() {
  const { data, error, isLoading, mutate } = useSWR<DevicesResponse>('/api/devices', fetcher, {
    refreshInterval: REFRESH_MS,
  });

  const [name, setName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [issued, setIssued] = useState<IssuedToken | null>(null);
  const [copied, setCopied] = useState(false);

  const devices: Device[] = data?.devices ?? [];

  // Blacklist gestionada (Fase 3): solo admin. Se descarga en el nodo, no en la nube.
  const [blacklistDeviceId, setBlacklistDeviceId] = useState('');
  const [blacklistIp, setBlacklistIp] = useState('');
  const [blacklistNote, setBlacklistNote] = useState('');
  const [blacklistMessage, setBlacklistMessage] = useState<string | null>(null);
  const [blacklistOk, setBlacklistOk] = useState(false);

  useEffect(() => {
    if (!blacklistDeviceId && devices.length > 0) setBlacklistDeviceId(devices[0].id);
  }, [blacklistDeviceId, devices]);

  const blacklistUrl = blacklistDeviceId ? blacklistListUrl(blacklistDeviceId) : null;
  const {
    data: blacklistData,
    error: blacklistError,
    mutate: mutateBlacklist,
  } = useSWR<ManagedBlacklistResponse>(blacklistUrl, fetcher, { refreshInterval: REFRESH_MS });
  const blacklistEntries: ManagedBlacklistEntry[] = blacklistData?.entries ?? [];

  // Trust Pages (admin): crear / rotar / revocar
  const { data: trustData, mutate: mutateTrust } = useSWR<{ pages: TrustPageItem[] }>('/api/trust', fetcher, {
    refreshInterval: REFRESH_MS,
  });
  const [trustDeviceId, setTrustDeviceId] = useState('');
  const [trustLabel, setTrustLabel] = useState('');
  const [trustToken, setTrustToken] = useState<string | null>(null);
  const pages: TrustPageItem[] = trustData?.pages ?? [];

  // Modo nocturno: apagar el agente en un horario (Windows Task Scheduler).
  const [nightMode, setNightMode] = useState(false);
  const [nightStart, setNightStart] = useState('23:00');
  const [nightEnd, setNightEnd] = useState('07:00');
  const [copiedCmd, setCopiedCmd] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem('sc-night-mode');
      if (raw) {
        const parsed = JSON.parse(raw) as { enabled: boolean; start: string; end: string };
        setNightMode(Boolean(parsed.enabled));
        if (parsed.start) setNightStart(parsed.start);
        if (parsed.end) setNightEnd(parsed.end);
      }
    } catch {
      /* ignorar */
    }
  }, []);

  function persistNightMode(next: { enabled: boolean; start: string; end: string }) {
    setNightMode(next.enabled);
    setNightStart(next.start);
    setNightEnd(next.end);
    try {
      localStorage.setItem('sc-night-mode', JSON.stringify(next));
    } catch {
      /* ignorar */
    }
  }

  function nightCommand(): string {
    return [
      '# Ejecutar en PowerShell como Administrador:',
      `$start = "${nightStart}"; $end = "${nightEnd}";`,
      'schtasks /Create /TN "SC-Sentinel Stop" /TR "sc stop SC-Sentinel" /SC DAILY /ST $start /F | Out-Null;',
      'schtasks /Create /TN "SC-Sentinel Start" /TR "sc start SC-Sentinel" /SC DAILY /ST $end /F | Out-Null;',
      'Write-Host "Programado: detener a $start, iniciar a $end."',
    ].join('\n');
  }

  async function handleCopyNightCmd() {
    try {
      await navigator.clipboard.writeText(nightCommand());
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      setCopiedCmd(false);
    }
  }

  async function handleEnroll(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy('enroll');
    setActionError(null);
    setCopied(false);

    try {
      const response = await fetch('/api/devices/enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() || undefined }),
      });
      if (!response.ok) {
        setActionError(
          response.status === 401
            ? 'Sesión expirada: volvé a entrar para enrolar un dispositivo.'
            : `No se pudo enrolar el dispositivo (${response.status}).`
        );
        return;
      }
      const payload = (await response.json()) as EnrollResponse;
      setIssued({ device_id: payload.device_id, token: payload.token });
      setName('');
      await mutate();
    } catch {
      setActionError('Error de conexión al enrolar el dispositivo.');
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete(device: Device) {
    if (busy) return;
    const label = device.name ?? device.id;
    const confirmed = window.confirm(
      `¿Eliminar permanentemente «${label}»? Se borrarán sus ventanas, alertas, insights y health. Esta acción no se puede deshacer.`
    );
    if (!confirmed) return;

    setBusy(`delete:${device.id}`);
    setActionError(null);
    setCopied(false);

    try {
      const response = await fetch(`/api/devices/${encodeURIComponent(device.id)}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        setActionError(
          response.status === 401
            ? 'Sesión expirada: volvé a entrar para eliminar el dispositivo.'
            : `No se pudo eliminar el dispositivo (${response.status}).`
        );
        return;
      }
      if (issued?.device_id === device.id) setIssued(null);
      await mutate();
    } catch {
      setActionError('Error de conexión al eliminar el dispositivo.');
    } finally {
      setBusy(null);
    }
  }

  async function handleRotateDevice(device: Device) {
    if (busy) return;
    const label = device.name ?? device.id;
    const confirmed = window.confirm(
      `¿Rotar el token de «${label}»? El token actual dejará de autenticar de inmediato y el agente deberá actualizarse.`
    );
    if (!confirmed) return;

    setBusy(`rotate:${device.id}`);
    setActionError(null);
    setCopied(false);

    try {
      const response = await fetch(`/api/devices/${encodeURIComponent(device.id)}/rotate`, {
        method: 'POST',
      });
      if (!response.ok) {
        setActionError(
          response.status === 401
            ? 'Sesión expirada: volvé a entrar para rotar el token.'
            : `No se pudo rotar el token (${response.status}).`
        );
        return;
      }
      const payload = (await response.json()) as { token: string };
      setIssued({ device_id: device.id, token: payload.token });
      await mutate();
    } catch {
      setActionError('Error de conexión al rotar el token.');
    } finally {
      setBusy(null);
    }
  }

  async function copyToken() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.token);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  async function handleCreateTrust(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy('trust-create');
    setActionError(null);
    try {
      const res = await fetch('/api/trust', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_id: trustDeviceId, label: trustLabel.trim() || undefined }),
      });
      if (!res.ok) {
        setActionError(`No se pudo crear la Trust Page (${res.status}).`);
        return;
      }
      const payload = (await res.json()) as { token: string };
      setTrustToken(payload.token);
      setTrustDeviceId('');
      setTrustLabel('');
      await mutateTrust();
    } catch {
      setActionError('Error de conexión al crear la Trust Page.');
    } finally {
      setBusy(null);
    }
  }

  async function handleRotateTrust(id: string) {
    if (busy) return;
    setBusy(`trust-rotate:${id}`);
    setActionError(null);
    try {
      const res = await fetch(`/api/trust/${encodeURIComponent(id)}/rotate`, { method: 'POST' });
      if (!res.ok) {
        setActionError(`No se pudo rotar la Trust Page (${res.status}).`);
        return;
      }
      const payload = (await res.json()) as { token: string };
      setTrustToken(payload.token);
      await mutateTrust();
    } catch {
      setActionError('Error de conexión al rotar la Trust Page.');
    } finally {
      setBusy(null);
    }
  }

  async function handleRevokeTrust(id: string) {
    if (busy) return;
    if (!window.confirm('¿Revocar esta Trust Page? La URL pública dejará de funcionar.')) return;
    setBusy(`trust-revoke:${id}`);
    setActionError(null);
    try {
      const res = await fetch(`/api/trust?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) {
        setActionError(`No se pudo revocar la Trust Page (${res.status}).`);
        return;
      }
      await mutateTrust();
    } catch {
      setActionError('Error de conexión al revocar la Trust Page.');
    } finally {
      setBusy(null);
    }
  }

  async function handleAddBlacklistEntry(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !blacklistDeviceId) return;
    const value = blacklistIp.trim();
    if (!value) return;

    setBusy('blacklist-add');
    setBlacklistMessage(null);
    try {
      const response = await fetch('/api/blacklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          device_id: blacklistDeviceId,
          ip_or_cidr: value,
          note: blacklistNote.trim() || undefined,
        }),
      });
      const body = await response.json().catch(() => null);
      const feedback = blacklistAddFeedback(response.status, body);
      setBlacklistMessage(feedback.message);
      setBlacklistOk(feedback.ok);
      if (feedback.ok) {
        setBlacklistIp('');
        setBlacklistNote('');
        await mutateBlacklist();
      }
    } catch {
      setBlacklistMessage('Error de conexión al guardar la entrada.');
      setBlacklistOk(false);
    } finally {
      setBusy(null);
    }
  }

  async function handleDeleteBlacklistEntry(entry: ManagedBlacklistEntry) {
    if (busy) return;
    const confirmed = window.confirm(
      `¿Quitar «${entry.ip_or_cidr}» de la blacklist? El agente dejará de bloquearla en el próximo sync.`
    );
    if (!confirmed) return;

    setBusy(`blacklist-delete:${entry.id}`);
    setBlacklistMessage(null);
    try {
      const response = await fetch(`/api/blacklist/${encodeURIComponent(entry.id)}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        setBlacklistOk(false);
        setBlacklistMessage(`No se pudo borrar la entrada (${response.status}).`);
        return;
      }
      setBlacklistOk(true);
      setBlacklistMessage('Entrada borrada. El agente la deja de aplicar en el próximo sync.');
      await mutateBlacklist();
    } catch {
      setBlacklistOk(false);
      setBlacklistMessage('Error de conexión al borrar la entrada.');
    } finally {
      setBusy(null);
    }
  }

  if (error instanceof FetchError && error.status === 401) {
    return (
      <div className="mx-auto max-w-md rounded-xl border-slate-800/80 bg-slate-900/60 p-8 text-center">
        <TriangleAlert className="mx-auto size-6 text-amber-400" strokeWidth={1.5} aria-hidden="true" />
        <h2 className="mt-4 font-display text-lg font-semibold text-slate-100">Tu sesión expiró</h2>
        <p className="mt-2 text-sm leading-6 text-slate-400">
          Por seguridad, la sesión de administrador dura 8 horas. Volvé a entrar para gestionar los
          dispositivos.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {actionError ? (
        <p className="flex items-start gap-2 rounded-lg border border-orange-400/30 bg-orange-400/10 px-3 py-2 text-xs leading-5 text-orange-400">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          {actionError}
        </p>
      ) : null}

      <section aria-label="Enrolar dispositivo" className="rounded-xl border-slate-800/80 bg-slate-900/60">
        <header className="border-b border-slate-800/80 px-5 py-4">
          <h2 className="font-mono text-[10px] uppercase tracking-[0.24em] text-slate-400">
            Enrolar dispositivo
          </h2>
          <p className="mt-1.5 text-xs leading-5 text-slate-400">
            Genera un token rotable. Se muestra una sola vez: copialo como
            <code className="mx-1 rounded bg-slate-800 px-1 py-0.5 font-mono text-[10px]">SC_INGEST_TOKEN</code>
            en la máquina del agente, con el id del device en
            <code className="mx-1 rounded bg-slate-800 px-1 py-0.5 font-mono text-[10px]">SC_SENTINEL_DEVICE_ID</code>
            (si no coinciden, el ingest responde 403).
          </p>
        </header>

        <form onSubmit={handleEnroll} className="flex flex-wrap items-end gap-3 px-5 py-4">
          <label className="flex min-w-56 flex-1 flex-col gap-1.5">
            <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-slate-400">
              Nombre del nodo (opcional)
            </span>
            <input
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
              placeholder="Equipo de casa"
              className="rounded-xl border-slate-800/80 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-400/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
            />
          </label>
          <button
            type="submit"
            disabled={busy !== null}
            className="inline-flex items-center gap-2 rounded-lg border border-sky-400/40 bg-sky-400/10 px-4 py-2 font-display text-sm font-semibold text-sky-400 transition-colors hover:bg-sky-400/20 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
          >
            {busy === 'enroll' ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="size-4" aria-hidden="true" />
            )}
            Enrolar nuevo dispositivo
          </button>
        </form>

        {issued ? (
          <div className="mx-5 mb-5 rounded-lg border border-amber-400/40 bg-amber-400/10 p-3">
            <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-amber-400">
              Token de {issued.device_id} · visible solo ahora
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 overflow-x-auto rounded bg-slate-950/60 px-2 py-1.5 font-mono text-[11px] text-slate-100">
                {issued.token}
              </code>
              <button
                type="button"
                onClick={() => void copyToken()}
                className="rounded-xl border-slate-800/80 px-3 py-1.5 font-display text-xs font-semibold text-slate-100 transition-colors hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
              >
                {copied ? 'Copiado' : 'Copiar'}
              </button>
            </div>
            <p className="mt-2 text-[11px] leading-5 text-slate-400">
              El token no se puede volver a consultar: guardalo en un lugar seguro. Si lo perdés o
              se filtró, rotalo desde la lista de dispositivos; el anterior deja de funcionar al instante.
            </p>
          </div>
        ) : null}
      </section>

      <section aria-label="Dispositivos enrolados" className="rounded-xl border-slate-800/80 bg-slate-900/60">
        <header className="flex items-center justify-between gap-3 border-b border-slate-800/80 px-5 py-4">
          <h2 className="font-mono text-[10px] uppercase tracking-[0.24em] text-slate-400">
            Dispositivos enrolados
          </h2>
          <button
            type="button"
            onClick={() => void mutate()}
            className="inline-flex items-center gap-2 rounded-xl border-slate-800/80 px-3 py-1.5 font-display text-xs font-semibold text-slate-100 transition-colors hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            Actualizar
          </button>
        </header>

        <div className="px-5 py-4">
          {isLoading && !data ? (
            <div aria-busy="true" aria-label="Cargando dispositivos" className="space-y-2">
              <div className="h-10 animate-pulse rounded bg-slate-800/70" aria-hidden="true" />
              <div className="h-10 animate-pulse rounded bg-slate-800/70" aria-hidden="true" />
            </div>
          ) : error ? (
            <p className="flex items-start gap-2 text-xs leading-5 text-slate-400">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-400" aria-hidden="true" />
              No se pudo cargar la lista de dispositivos.
            </p>
          ) : devices.length === 0 ? (
            <div className="flex items-start gap-3">
              <KeyRound className="mt-0.5 size-4 shrink-0 text-slate-400" strokeWidth={1.5} aria-hidden="true" />
              <div>
                <p className="font-display text-sm font-semibold text-slate-100">Todavía no hay dispositivos.</p>
                <p className="mt-1 text-xs leading-5 text-slate-400">
                  Enrolá el primero arriba y usá el token en el agente. Sin un dispositivo enrolado no
                  llega ninguna ventana de tráfico y el panel queda vacío.
                </p>
              </div>
            </div>
          ) : (
            <ul className="divide-y divide-slate-800/60 rounded-xl border-slate-800/80">
              {devices.map((device) => (
                <li key={device.id} className="flex flex-wrap items-center gap-3 px-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-100">{device.name ?? 'Sin nombre'}</p>
                    <p className="truncate font-mono text-[10px] uppercase tracking-[0.14em] text-slate-400/70">
                      {device.id}
                    </p>
                    <p className="mt-1 text-[11px] leading-5 text-slate-400">
                      Enrolado {timeAgo(device.enrolled_at)} ·{' '}
                      {device.last_seen_at ? `último envío ${timeAgo(device.last_seen_at)}` : 'sin envíos aún'}
                    </p>
                  </div>
                  <StatusChip status={device.status} />
                  <button
                    type="button"
                    onClick={() => void handleRotateDevice(device)}
                    disabled={busy !== null || device.status === 'revoked'}
                    className="inline-flex items-center gap-2 rounded-lg border border-sky-400/40 px-3 py-1.5 font-display text-xs font-semibold text-sky-400 transition-colors hover:bg-sky-400/10 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
                  >
                    {busy === `rotate:${device.id}` ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="size-3.5" aria-hidden="true" />
                    )}
                    Rotar token
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(device)}
                    disabled={busy !== null}
                    className="inline-flex items-center gap-2 rounded-lg border border-orange-400/30 px-3 py-1.5 font-display text-xs font-semibold text-orange-400 transition-colors hover:bg-orange-400/10 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400/50"
                  >
                    {busy === `delete:${device.id}` ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    )}
                    Eliminar
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section aria-label="Blacklist gestionada" className="rounded-xl border-slate-800/80 bg-slate-900/60">
        <header className="border-b border-slate-800/80 px-5 py-4">
          <h2 className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.24em] text-slate-400">
            <Ban className="size-3.5" aria-hidden="true" />
            Blacklist gestionada
          </h2>
          <p className="mt-1.5 text-xs leading-5 text-slate-400">
            Direcciones que el nodo bloquea con las reglas <code className="rounded bg-slate-800 px-1 py-0.5 font-mono text-[10px]">blacklist_hit</code> y <code className="rounded bg-slate-800 px-1 py-0.5 font-mono text-[10px]">managed_blacklist_hit</code>.
            La lista se aplica <strong className="text-slate-100">en el nodo, no en la nube</strong>: el agente
            la descarga en el próximo sync (cada 15 min) y la fusiona como prioridad sobre la lista de bitwire.
            Solo el administrador puede cambiarla.
          </p>
        </header>

        <div className="flex flex-wrap items-end gap-3 px-5 py-4">
          <label className="flex min-w-56 flex-1 flex-col gap-1.5">
            <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-slate-400">Device</span>
            <select
              value={blacklistDeviceId}
              onChange={(event) => setBlacklistDeviceId(event.target.value)}
              className="rounded-xl border-slate-800/80 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
            >
              <option value="">Seleccionar…</option>
              {devices.map((d) => (
                <option key={d.id} value={d.id}>{d.name ?? d.id}</option>
              ))}
            </select>
          </label>
        </div>

        <form onSubmit={handleAddBlacklistEntry} className="flex flex-wrap items-end gap-3 px-5 pb-4">
          <label className="flex min-w-52 flex-1 flex-col gap-1.5">
            <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-slate-400">IP o CIDR</span>
            <input
              type="text"
              value={blacklistIp}
              onChange={(event) => setBlacklistIp(event.target.value)}
              maxLength={64}
              placeholder="203.0.113.7 o 198.51.100.0/24"
              className="rounded-xl border-slate-800/80 bg-slate-950/60 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-400/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
            />
          </label>
          <label className="flex min-w-52 flex-1 flex-col gap-1.5">
            <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-slate-400">Nota (opcional)</span>
            <input
              type="text"
              value={blacklistNote}
              onChange={(event) => setBlacklistNote(event.target.value)}
              maxLength={240}
              placeholder="Motivo o ticket"
              className="rounded-xl border-slate-800/80 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-400/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
            />
          </label>
          <button
            type="submit"
            disabled={busy !== null || !blacklistDeviceId || !blacklistIp.trim()}
            className="inline-flex items-center gap-2 rounded-lg border border-sky-400/40 bg-sky-400/10 px-4 py-2 font-display text-sm font-semibold text-sky-400 transition-colors hover:bg-sky-400/20 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
          >
            {busy === 'blacklist-add' ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="size-4" aria-hidden="true" />
            )}
            Agregar a la blacklist
          </button>
        </form>

        {blacklistMessage ? (
          <p
            className={`mx-5 mb-4 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-5 ${
              blacklistOk
                ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-400'
                : 'border-orange-400/30 bg-orange-400/10 text-orange-400'
            }`}
          >
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            {blacklistMessage}
          </p>
        ) : null}

        <div className="px-5 py-4">
          {!blacklistDeviceId ? (
            <p className="text-xs leading-5 text-slate-400">Elegí un dispositivo para ver su blacklist.</p>
          ) : blacklistError instanceof FetchError && blacklistError.status === 403 ? (
            <p className="flex items-start gap-2 text-xs leading-5 text-slate-400">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-400" aria-hidden="true" />
              Solo el administrador puede ver y cambiar la blacklist.
            </p>
          ) : blacklistError ? (
            <p className="flex items-start gap-2 text-xs leading-5 text-slate-400">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-400" aria-hidden="true" />
              No se pudo cargar la blacklist.
            </p>
          ) : !blacklistData ? (
            <div aria-busy="true" aria-label="Cargando blacklist" className="space-y-2">
              <div className="h-10 animate-pulse rounded bg-slate-800/70" aria-hidden="true" />
              <div className="h-10 animate-pulse rounded bg-slate-800/70" aria-hidden="true" />
            </div>
          ) : blacklistEntries.length === 0 ? (
            <p className="text-xs leading-5 text-slate-400">
              Todavía no hay entradas manuales para este dispositivo.
            </p>
          ) : (
            <ul className="divide-y divide-slate-800/60 rounded-xl border-slate-800/80">
              {blacklistEntries.map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-center gap-3 px-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-sm text-slate-100">{entry.ip_or_cidr}</p>
                    <p className="mt-1 text-[11px] leading-5 text-slate-400">
                      {blacklistNoteLabel(entry.note)} · agregada {timeAgo(entry.created_at)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteBlacklistEntry(entry)}
                    disabled={busy !== null}
                    className="inline-flex items-center gap-2 rounded-lg border border-orange-400/30 px-3 py-1.5 font-display text-xs font-semibold text-orange-400 transition-colors hover:bg-orange-400/10 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400/50"
                  >
                    {busy === `blacklist-delete:${entry.id}` ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    )}
                    Borrar
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section aria-label="Trust Pages" className="rounded-xl border-slate-800/80 bg-slate-900/60">
        <header className="border-b border-slate-800/80 px-5 py-4">
          <h2 className="font-mono text-[10px] uppercase tracking-[0.24em] text-slate-400">
            Trust Pages públicas
          </h2>
          <p className="mt-1.5 text-xs leading-5 text-slate-400">
            URLs de solo lectura para clientes. El token solo se muestra una vez (crear/rotar).
            Rotar invalida el token anterior de inmediato; revocar lo deshabilita (404).
          </p>
        </header>

        <form onSubmit={handleCreateTrust} className="flex flex-wrap items-end gap-3 px-5 py-4">
          <label className="flex min-w-56 flex-1 flex-col gap-1.5">
            <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-slate-400">Device</span>
            <select
              value={trustDeviceId}
              onChange={(event) => setTrustDeviceId(event.target.value)}
              required
              className="rounded-xl border-slate-800/80 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
            >
              <option value="">Seleccionar…</option>
              {devices.map((d) => (
                <option key={d.id} value={d.id}>{d.name ?? d.id}</option>
              ))}
            </select>
          </label>
          <label className="flex min-w-40 flex-1 flex-col gap-1.5">
            <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-slate-400">Etiqueta (opcional)</span>
            <input
              type="text"
              value={trustLabel}
              onChange={(event) => setTrustLabel(event.target.value)}
              maxLength={120}
              placeholder="Cliente XYZ"
              className="rounded-xl border-slate-800/80 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-400/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
            />
          </label>
          <button
            type="submit"
            disabled={busy !== null || !trustDeviceId}
            className="inline-flex items-center gap-2 rounded-lg border border-sky-400/40 bg-sky-400/10 px-4 py-2 font-display text-sm font-semibold text-sky-400 transition-colors hover:bg-sky-400/20 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
          >
            <Plus className="size-4" aria-hidden="true" />
            Crear Trust Page
          </button>
        </form>

        {trustToken ? (
          <div className="mx-5 mb-5 rounded-lg border border-amber-400/40 bg-amber-400/10 p-3">
            <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-amber-400">Nuevo token · visible solo ahora</p>
            <code className="mt-2 block overflow-x-auto rounded bg-slate-950/60 px-2 py-1.5 font-mono text-[11px] text-slate-100">
              /p/{trustToken}
            </code>
            <p className="mt-2 text-[11px] leading-5 text-slate-400">Copialo ahora: no podrás volver a verlo.</p>
          </div>
        ) : null}

        <div className="px-5 py-4">
          {pages.length === 0 ? (
            <p className="text-xs leading-5 text-slate-400">Todavía no hay Trust Pages.</p>
          ) : (
            <ul className="divide-y divide-slate-800/60 rounded-xl border-slate-800/80">
              {pages.map((page) => (
                <li key={page.id} className="flex flex-wrap items-center gap-3 px-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-100">{page.label ?? 'Sin etiqueta'}</p>
                    <p className="truncate font-mono text-[10px] uppercase tracking-[0.14em] text-slate-400/70">{page.device_id}</p>
                    <p className="mt-1 text-[11px] leading-5 text-slate-400">
                      {page.revoked_at ? `Revocada ${timeAgo(page.revoked_at)}` : page.expires_at ? `Expira ${timeAgo(page.expires_at)}` : 'Activa'}
                      {page.last_rotated_at ? ` · rotada ${timeAgo(page.last_rotated_at)}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRotateTrust(page.id)}
                    disabled={busy !== null || page.revoked_at !== null}
                    className="inline-flex items-center gap-2 rounded-lg border border-sky-400/40 px-3 py-1.5 font-display text-xs font-semibold text-sky-400 transition-colors hover:bg-sky-400/10 disabled:opacity-50"
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    Rotar
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRevokeTrust(page.id)}
                    disabled={busy !== null || page.revoked_at !== null}
                    className="inline-flex items-center gap-2 rounded-lg border border-orange-400/30 px-3 py-1.5 font-display text-xs font-semibold text-orange-400 transition-colors hover:bg-orange-400/10 disabled:opacity-50"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    Revocar
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      <section aria-label="Modo nocturno" className="rounded-xl border-slate-800/80 bg-slate-900/60">
        <header className="border-b border-slate-800/80 px-5 py-4">
          <h2 className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.24em] text-slate-400">
            <Moon className="size-3.5" aria-hidden="true" />
            Modo nocturno (ahorro de CU-horas)
          </h2>
          <p className="mt-1.5 text-xs leading-5 text-slate-400">
            Programa el servicio del agente para que se detenga e inicie en un horario, reduciendo el
            tiempo despierto de la base de Neon. Requiere que el agente esté instalado como servicio
            de Windows y ejecutar el comando como Administrador.
          </p>
        </header>
        <div className="flex flex-wrap items-end gap-3 px-5 py-4">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={nightMode}
              onChange={(event) =>
                persistNightMode({ enabled: event.target.checked, start: nightStart, end: nightEnd })
              }
              className="size-4 rounded border-slate-800/80 bg-slate-950/60"
            />
            <span className="text-sm text-slate-100">Activar modo nocturno</span>
          </label>
          <label className="flex min-w-32 flex-col gap-1.5">
            <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-slate-400">Apagar a las</span>
            <input
              type="time"
              value={nightStart}
              disabled={!nightMode}
              onChange={(event) =>
                persistNightMode({ enabled: nightMode, start: event.target.value, end: nightEnd })
              }
              className="rounded-xl border-slate-800/80 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
            />
          </label>
          <label className="flex min-w-32 flex-col gap-1.5">
            <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-slate-400">Encender a las</span>
            <input
              type="time"
              value={nightEnd}
              disabled={!nightMode}
              onChange={(event) =>
                persistNightMode({ enabled: nightMode, start: nightStart, end: event.target.value })
              }
              className="rounded-xl border-slate-800/80 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
            />
          </label>
          <button
            type="button"
            disabled={!nightMode}
            onClick={() => void handleCopyNightCmd()}
            className="inline-flex items-center gap-2 rounded-lg border border-sky-400/40 bg-sky-400/10 px-4 py-2 font-display text-sm font-semibold text-sky-400 transition-colors hover:bg-sky-400/20 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
          >
            {copiedCmd ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
            {copiedCmd ? 'Copiado' : 'Copiar comando para programar'}
          </button>
        </div>
        {nightMode ? (
          <div className="mx-5 mb-5 rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
            <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-slate-400">Comando (PowerShell, como Administrador)</p>
            <pre className="mt-2 overflow-x-auto rounded bg-slate-900/60 px-2 py-1.5 font-mono text-[10px] leading-5 text-slate-100">
              {nightCommand()}
            </pre>
            <p className="mt-2 text-[11px] leading-5 text-slate-400">
              Pegalo en PowerShell como Administrador. Crea dos tareas programadas diarias: una detiene el
              servicio a la hora de apagado y otra lo inicia a la hora de encendido. Para desactivar,
              desmarcá el modo nocturno y volvé a ejecutar el comando (o borrá las tareas con
              <code className="mx-1 rounded bg-slate-800 px-1 py-0.5 font-mono text-[10px]">schtasks /Delete /TN &quot;SC-Sentinel Stop&quot; /F</code>).
            </p>
          </div>
        ) : null}
      </section>

    </div>
  );
}
