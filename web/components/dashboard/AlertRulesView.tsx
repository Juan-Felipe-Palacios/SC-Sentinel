// Copyright (c) 2026 Strategic Connex. Todos los derechos reservados.
'use client';

import { useCallback, useEffect, useState } from 'react';

interface Clause {
  field: 'severity' | 'event_type' | 'count';
  op: 'eq' | 'in' | 'gte';
  value: string;
  window_seconds?: number;
}

interface Rule {
  id: number;
  name: string;
  enabled: boolean;
  severity: string;
  condition: { all: Clause[] };
  cooldown_seconds: number;
  device_id: string | null;
}

function clauseToPayload(clause: Clause): Record<string, unknown> {
  if (clause.field === 'count') {
    return {
      field: 'count',
      op: clause.op === 'in' ? 'gte' : clause.op,
      value: Number(clause.value),
      window_seconds: clause.window_seconds ?? 300,
    };
  }
  if (clause.op === 'in') {
    return {
      field: clause.field,
      op: 'in',
      value: clause.value.split(',').map((v) => v.trim()).filter(Boolean),
    };
  }
  return { field: clause.field, op: clause.op === 'gte' ? 'eq' : clause.op, value: clause.value.trim() };
}

export function AlertRulesView({ canEdit }: { canEdit: boolean }) {
  const [rules, setRules] = useState<Rule[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [severity, setSeverity] = useState('high');
  const [cooldown, setCooldown] = useState(300);
  const [clause, setClause] = useState<Clause>({ field: 'severity', op: 'eq', value: 'high' });

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/alert-rules', { cache: 'no-store' });
      const body = (await res.json()) as { rules?: Rule[]; message?: string };
      if (!res.ok) throw new Error(body.message ?? 'No se pudieron cargar las reglas.');
      setRules(body.rules ?? []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al cargar las reglas.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function createRule() {
    const condition = { all: [clauseToPayload(clause)] };
    const res = await fetch('/api/alert-rules', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, severity, condition, cooldown_seconds: cooldown }),
    });
    const body = (await res.json()) as { message?: string };
    if (!res.ok) {
      setError(body.message ?? 'No se pudo crear la regla.');
      return;
    }
    setName('');
    setError(null);
    await load();
  }

  async function toggleRule(rule: Rule) {
    const res = await fetch(`/api/alert-rules/${rule.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !rule.enabled }),
    });
    if (!res.ok) {
      const body = (await res.json()) as { message?: string };
      setError(body.message ?? 'No se pudo actualizar la regla.');
      return;
    }
    await load();
  }

  async function removeRule(rule: Rule) {
    const res = await fetch(`/api/alert-rules/${rule.id}`, { method: 'DELETE' });
    if (!res.ok) {
      setError('No se pudo eliminar la regla.');
      return;
    }
    await load();
  }

  return (
    <section className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-100">Reglas de alertas</h1>
        <p className="mt-1 text-sm text-slate-400">
          Reglas deterministas en la nube. El piso local del agente sigue activo.
        </p>
      </div>
      {error ? <p className="text-sm text-rose-400">{error}</p> : null}

      {canEdit ? (
        <div className="grid gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 sm:grid-cols-2 lg:grid-cols-5">
          <input
            aria-label="Nombre de la regla"
            placeholder="Nombre"
            value={name}
            onChange={(event) => setName(event.target.value)}
            className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-100"
          />
          <select
            aria-label="Severidad"
            value={severity}
            onChange={(event) => setSeverity(event.target.value)}
            className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-100"
          >
            {['low', 'medium', 'high', 'critical'].map((value) => (
              <option key={value} value={value}>{value}</option>
            ))}
          </select>
          <select
            aria-label="Campo"
            value={clause.field}
            onChange={(event) => {
              const field = event.target.value as Clause['field'];
              setClause({
                field,
                op: field === 'count' ? 'gte' : 'eq',
                value: field === 'severity' ? 'high' : field === 'count' ? '3' : 'rule_id',
                ...(field === 'count' ? { window_seconds: 300 } : {}),
              });
            }}
            className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-100"
          >
            <option value="severity">severity</option>
            <option value="event_type">event_type</option>
            <option value="count">count</option>
          </select>
          <select
            aria-label="Operador"
            value={clause.op}
            onChange={(event) => setClause({ ...clause, op: event.target.value as Clause['op'] })}
            className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-100"
          >
            {(clause.field === 'count' ? ['gte', 'eq'] : ['eq', 'in']).map((op) => (
              <option key={op} value={op}>{op}</option>
            ))}
          </select>
          <input
            aria-label="Valor"
            placeholder={clause.field === 'count' ? '3' : clause.op === 'in' ? 'high, critical' : 'high'}
            value={clause.value}
            onChange={(event) => setClause({ ...clause, value: event.target.value })}
            className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-100"
          />
          <input
            aria-label="Cooldown en segundos"
            type="number"
            min={0}
            value={cooldown}
            onChange={(event) => setCooldown(Number(event.target.value))}
            className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-100"
          />
          <button
            type="button"
            onClick={() => void createRule()}
            disabled={!name.trim() || !clause.value.trim()}
            className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 disabled:opacity-40"
          >
            Crear regla
          </button>
        </div>
      ) : null}

      <ul className="space-y-2">
        {rules.map((rule) => (
          <li key={rule.id} className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-medium text-slate-100">{rule.name}</p>
                <p className="text-xs text-slate-400">
                  {rule.severity} · cooldown {rule.cooldown_seconds}s · {rule.enabled ? 'activa' : 'inactiva'}
                  {rule.device_id ? ` · device ${rule.device_id}` : ''}
                </p>
                <p className="mt-1 font-mono text-xs text-slate-500">
                  {rule.condition.all.map((item) =>
                    `${item.field} ${item.op} ${Array.isArray(item.value) ? item.value.join(',') : String(item.value)}${item.window_seconds ? ` (${item.window_seconds}s)` : ''}`
                  ).join(' AND ')}
                </p>
              </div>
              {canEdit ? (
                <div className="flex gap-2">
                  <button type="button" onClick={() => void toggleRule(rule)} className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300">
                    {rule.enabled ? 'Desactivar' : 'Activar'}
                  </button>
                  <button type="button" onClick={() => void removeRule(rule)} className="rounded-lg border border-rose-800 px-3 py-1.5 text-xs text-rose-300">
                    Eliminar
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
