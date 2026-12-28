// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
'use client';

import { useCallback, useEffect, useState } from 'react';

interface Signal {
  field: string;
  value: number;
  baseline: number;
  score: number;
}

interface Anomaly {
  id: number;
  device_id: string;
  window_start: string | null;
  signals: Signal[];
  score: number;
  status: 'pending' | 'approved' | 'rejected';
  interpretation: { summary: string; severity: string; confidence: number } | null;
  created_at: string | null;
}

export function AnomaliesView({ canEdit }: { canEdit: boolean }) {
  const [anomalies, setAnomalies] = useState<Anomaly[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/anomalies', { cache: 'no-store' });
      const body = (await res.json()) as { anomalies?: Anomaly[]; message?: string };
      if (!res.ok) throw new Error(body.message ?? 'No se pudieron cargar las anomalías.');
      setAnomalies(body.anomalies ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al cargar.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(id: number, decision: 'approved' | 'rejected') {
    const res = await fetch(`/api/anomalies/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision }),
    });
    if (!res.ok) {
      const body = (await res.json()) as { message?: string };
      setError(body.message ?? 'No se pudo guardar la decisión.');
      return;
    }
    await load();
  }

  async function resetBaseline() {
    const res = await fetch('/api/anomalies/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: deviceId.trim() }),
    });
    if (!res.ok) {
      const body = (await res.json()) as { message?: string };
      setError(body.message ?? 'No se pudo reiniciar la línea base.');
      return;
    }
    setError(null);
    await load();
  }

  return (
    <section className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-100">Anomalías</h1>
        <p className="mt-1 text-sm text-slate-400">
          Detectadas contra la línea base local de 168 horas. La interpretación de IA es opcional y acotada.
        </p>
      </div>
      {error ? <p className="text-sm text-rose-400">{error}</p> : null}

      {canEdit ? (
        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
          <label className="text-xs text-slate-400">
            Device para reiniciar línea base
            <input
              aria-label="Device id"
              value={deviceId}
              onChange={(event) => setDeviceId(event.target.value)}
              className="mt-1 block rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-100"
            />
          </label>
          <button
            type="button"
            onClick={() => void resetBaseline()}
            disabled={!deviceId.trim()}
            className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-200 disabled:opacity-40"
          >
            Reiniciar línea base
          </button>
        </div>
      ) : null}

      <ul className="space-y-3">
        {anomalies.map((anomaly) => (
          <li key={anomaly.id} className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-2">
                <p className="text-xs text-slate-400">
                  {anomaly.window_start ?? anomaly.created_at} · device {anomaly.device_id} · score{' '}
                  {anomaly.score.toFixed(2)} · estado {anomaly.status}
                </p>
                <p className="font-mono text-xs text-slate-500">
                  {anomaly.signals
                    .map((s) => `${s.field}: ${s.value} (base ${s.baseline}, score ${s.score.toFixed(2)})`)
                    .join(' · ')}
                </p>
                <div className="space-y-1 text-sm">
                  <p className="text-slate-200">
                    <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs text-amber-300">
                      Detección determinista
                    </span>
                  </p>
                  {anomaly.interpretation ? (
                    <p className="text-slate-300">
                      <span className="rounded bg-sky-500/15 px-2 py-0.5 text-xs text-sky-300">
                        Interpretación de IA
                      </span>{' '}
                      {anomaly.interpretation.summary} ({anomaly.interpretation.severity}, confianza{' '}
                      {Math.round(anomaly.interpretation.confidence * 100)} %)
                    </p>
                  ) : (
                    <p className="text-xs text-slate-500">Sin interpretación de IA disponible.</p>
                  )}
                </div>
              </div>
              {canEdit && anomaly.status === 'pending' ? (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void decide(anomaly.id, 'approved')}
                    className="rounded-lg border border-emerald-700 px-3 py-1.5 text-xs text-emerald-300"
                  >
                    Aprobar
                  </button>
                  <button
                    type="button"
                    onClick={() => void decide(anomaly.id, 'rejected')}
                    className="rounded-lg border border-rose-800 px-3 py-1.5 text-xs text-rose-300"
                  >
                    Rechazar
                  </button>
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
