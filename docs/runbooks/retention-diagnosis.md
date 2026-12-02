# Runbook — Diagnóstico de la retención en producción

**Fecha:** 2026-12-02
**Estado:** cerrado. La retención **sí** está podando. La migración `0020_window-cascade` (FK en cascada de `host_stats` y `asn_stats`) está escrita, probada y **aplicada a Neon el 2026-12-02T05:58Z** (ledger 21/21; huérfanos en 0).
**Alcance:** el diagnóstico se hizo solo con lectura sobre la base de producción; no se ejecutó el cleanup. La migración 0020 se aplicó después, en un paso aparte y autorizado.

## Corrección del informe anterior

El mismo día se reportó «la retención no está podando» a partir de 112–127 filas de `agent_health` y 1 insight fuera de plazo. **Era incorrecto.** Dos causas:

1. El corte se comparó contra `now()` a las 04:45–05:00, no contra el corte real del job, que corre a las **03:38**. Las filas «viejas» eran los ~80 minutos de datos que cruzaron el corte después de que el job terminara.
2. Las ventanas de más de 7 días que seguían vivas estaban **ancladas por alertas**: el `DELETE` de `flow_windows` excluye las que tienen alertas (`AND NOT EXISTS (SELECT 1 FROM alerts …)`), porque las alertas viven 30 días. Solo 7 ventanas viejas no tenían alerta, y eran las que habían cruzado el corte en la hora y media posterior al run.

## Método (solo lectura)

Script Node con `@neondatabase/serverless`, leyendo `DATABASE_URL` desde `web/.env.production.local` sin imprimir el DSN. Solo agregados: conteos, fechas, tamaños y nombres de tabla. Ninguna escritura.

`pg_stat_database.stats_reset = null` ⇒ los contadores de `pg_stat_user_tables` son acumulados desde la creación de la base y sirven como evidencia.

## Evidencia (2026-12-02, ~05:00 UTC)

Borde de retención exacto:

```
min(agent_health.recorded_at)                  = 2026-11-25T03:38:04.526Z
cutoff del run del 2026-12-02T03:38 (7 días)   = 2026-11-25T03:38
last_autovacuum agent_health/host_stats/asn_stats = 2026-12-02T03:38:08Z
min(ai_insights.created_at)                    = 2026-11-17T04:30:32.427Z
cutoff de 15 días del mismo run                = 2026-11-17T03:38
```

Contadores acumulados (inserciones / borrados / vivas):

| Tabla | insertadas | borradas | vivas |
|---|---|---|---|
| `flow_windows` | 42.474 | 32.553 | 9.921 |
| `host_stats` | 635.443 | 577.774 | 57.669 |
| `asn_stats` | 152.353 | 128.363 | 23.990 |
| `agent_health` | 41.058 | 37.937 | 3.121 |
| `ai_insights` | 947 | 564 | 383 |
| `alert_audit_log` | 7.905 | 0 | 7.905 |

`alert_audit_log` tiene `del = 0` porque su fila más vieja es del 2026-11-22 y la retención es de 90 días: no había nada que borrar.

Ventanas: 9.921 vivas, de las cuales **6.921 están ancladas por alertas** (retención efectiva de hasta 30 días). Rango actual: 2026-11-14 → 2026-11-26 (el ingest está detenido desde el 26/11).

## Qué queda abierto

1. **Huérfanos de `host_stats`**: 14 filas con un `window_id` inexistente (0 en `asn_stats`). La causa es que no existía FK `host_stats → flow_windows`; al borrar un device, `web/lib/query/devices.ts` elimina `flow_windows` y deja esas filas, que la retención no ve. La migración `0020_window-cascade` las borra y agrega la FK `ON DELETE CASCADE` en ambas tablas derivadas. Aplicada a Neon el 2026-12-02: borró esos 14 huérfanos y dejó las dos FK activas (`confdeltype = 'c'`), verificado en `pg_constraint`.
2. **Bloat/high-water**: 223,9 MB de 1 GB. `host_stats` ocupa 84,8 MB para 57.669 filas por el pico histórico (219k filas). Autovacuum reutiliza el espacio pero no lo devuelve al sistema operativo. No es urgente (el umbral de alerta es 400 MB).
3. **Ventanas ancladas por alertas**: se liberarán cuando las alertas cumplan 30 días (entre el 14 y el 26 de diciembre). Es comportamiento de diseño, no una fuga.

## Cómo re-verificar (solo lectura)

```sql
-- 1) ¿El último run podó? El mínimo debe estar a ~7 días del corte del job.
SELECT min(recorded_at) FROM agent_health;
SELECT last_autovacuum FROM pg_stat_user_tables WHERE relname = 'agent_health';

-- 2) Ventanas viejas sin alerta: deberían ser solo las que cruzaron el corte hoy.
SELECT count(*) FROM flow_windows fw
WHERE fw.start_at < now() - interval '7 days'
  AND NOT EXISTS (SELECT 1 FROM alerts a WHERE a.window_id = fw.window_id);

-- 3) Ventanas ancladas por alertas (retención efectiva 30 días).
SELECT count(*) FROM flow_windows fw
WHERE fw.start_at < now() - interval '7 days'
  AND EXISTS (SELECT 1 FROM alerts a WHERE a.window_id = fw.window_id);

-- 4) Huérfanos: con 0020 aplicada deben ser 0 y no poder reaparecer.
SELECT count(*) FROM host_stats hs
WHERE NOT EXISTS (SELECT 1 FROM flow_windows fw WHERE fw.window_id = hs.window_id);
```

Un conteo de filas «fuera de plazo» medido horas después del run incluye siempre las filas que cruzaron el corte desde entonces: comparar contra el `min()` real, no contra `now()`.

## Referencias

- `docs/runbooks/database-cleanup.md` — política de retención y checklist de capacidad.
- `web/lib/cleanup/retention.ts` — implementación del borrado.
- `web/lib/db/migrations/0020_window-cascade.sql` — FK en cascada y limpieza de huérfanos.
- `docs/mejoras/Neon_DB/plan-reduccion-cu-horas.md` — consumo de CU-horas (la retención no es el driver de consumo).
