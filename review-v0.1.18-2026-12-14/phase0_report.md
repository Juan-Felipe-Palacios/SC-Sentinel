# Fase 0 — Línea base y reparación de gates

**Fecha:** 2026-12-15. **Plan:** `docs/plans/plan-release-v0.1.18.md`. **Entorno:** Windows, PowerShell 7 (`pwsh`), Node 22.23.5, pnpm, Rust stable. Sin elevación.

## Cambios aplicados (N1)

- `scripts/check-doc-versions.ps1`: agrega `web/package.json` al mapa de versiones. Falla si falta la versión o si difiere de la esperada. `product-facts.ts` y `releases.ts` ya estaban cubiertos.
- `scripts/verify-migrations.mjs`: acepta `--env-file <ruta>` (default `web/.env.local`) y `DATABASE_URL` del entorno, imprime solo el host del destino y conserva los checks de solo lectura. Antes leía `web/.env.local` fijo, cuya contraseña rotó (`password authentication failed for user 'neondb_owner'`).
- `docs/roadmap.md`: nueva subsección `### 1.1 Decisiones del programa v0.1.18 (2026-12-14)` con `PD-01`…`PD-15` y una consecuencia por fila.
- `docs/plans/plan-release-v0.1.18.md`: la fase 0 cita los límites oficiales verificados con URL y fecha.
- `docs/README.md`: ya indexaba el plan y los 21 runbooks; no requirió cambio.

## Gates ejecutados

| Gate | Resultado | Evidencia |
|---|---|---|
| `pwsh -File scripts/check-doc-versions.ps1` | Pasa | Versión esperada 0.1.17; ninguna guía apunta a otra; exit 0. |
| Desfase simulado en `web/package.json` | Detectado | 0.1.99 → «[FALLO] web/package.json cita la version 0.1.99 (se esperaba 0.1.17)», exit 1; archivo restaurado; `git diff --stat -- web/package.json` vacío. |
| `pnpm typecheck` | Pasa | exit 0. |
| `pnpm lint` | Pasa con warnings | 0 errores, 12 warnings (iconos sin uso, `useEffect` de devices, `<img>`, variables de test). |
| `pnpm test` | Pasa | 99 archivos, 651 tests, 0 fallos. |
| `pnpm build` | Pasa con warnings | Next.js 15.5.28, 11 páginas estáticas; warnings de ESLint y `local-pglite` («Critical dependency»). |
| `cargo fmt --all --check` | Pasa | exit 0. |
| `cargo clippy --workspace --all-targets -- -D warnings` | Pasa | exit 0 (cached). |
| `cargo test --workspace` | Pasa | todas las suites `test result: ok`, 1 ignored. |
| `bash scripts/verify-contracts.sh` | Pasa | Rust 2/2, JSON Schema 6 fixtures, Zod 12/12; «Contratos OK». |
| `node scripts/check-migrations-journal.mjs` | Pasa | 25 entradas y 25 `.sql`; coinciden. |
| `node scripts/verify-migration-ledger.mjs --env-file D:\.env.production.local` | Pasa | `archivos: 25; ledger: 25; drizzle (dato): 8` → `sin drift: archivos y ledger coinciden`, exit 0; `destino: ep-delicate-rain-bd5f9ebg-pooler.c-8.us-east-2.aws.neon.tech (sólo lectura)`. |
| `node scripts/verify-migrations.mjs --env-file D:\.env.production.local` | Pasa | `tablas: export_logs, trust_page_access_logs, trust_pages`; `ai_insights cols: cost_usd, input_tokens, latency_ms, output_tokens, status_code`; `VERIFICADO OK`, exit 0. `node --check` exit 0. |
| Parseo de los 17 scripts `.ps1` | Pasa | `PS_PARSE_OK files=17`. |

## Límites oficiales (2026-12-15)

- **Neon Free** (`https://neon.com/pricing`, actualizado 2026-12-14): 100 CU-horas/proyecto/mes; 1 GB de storage por proyecto y 20 GB por cuenta; 5 GB de egress público; scale-to-zero a los 5 min; 100 proyectos, 10 branches, restore 6 h. Al agotar CU-horas o egress, el compute se suspende hasta el próximo ciclo; al superar storage, se bloquean escrituras.
- **Vercel Hobby** (`https://vercel.com/pricing`): $0; 4 h de Fluid Active CPU/mes; 1M invocaciones; 100 GB de Fast Data Transfer; 1 GB de Blob; 10 GB de Fast Origin Transfer; 200 CPU-min de CI; cron incluido. Es no comercial; el uso comercial es decisión del propietario.

El presupuesto del plan (base 60–75 CU-h/mes, objetivo 90–110) supera el 70 % de 100 CU-h. La fase 0 debe recortar el objetivo o justificarlo con la medición real.

## Medición de Neon (API, 2026-12-15)

Medición real de solo lectura con `Neon_Api_Key` de `.env.production.local` en memoria; la clave no se imprimió. Proyecto `dawn-salad-70652393` (`SC-Sentinel`, `aws-us-east-2`, PostgreSQL 18), periodo 2026-12-01 a 2026-12-31.

| Métrica | Valor | Límite Free | Uso |
|---|---:|---:|---:|
| `compute_time_seconds` | 262 814 s = 73,0 CU-h | 100 CU-h | 73,0 % |
| `active_time_seconds` | 523 903 s = 145,5 h | — | — |
| Storage lógico raíz | 313 761 792 B = 313,8 MB | 1 GB | 31,4 % |
| Egress (`data_transfer_bytes`) | 162 700 762 B = 162,7 MB | 5 GB | 3,3 % |
| PITR history | 22 249 640 B = 22,2 MB | — | — |

El 70 % de 100 CU-h son 70 CU-h; el consumo medido ya es **73,0 CU-h**. El objetivo 90–110 del plan queda por encima del límite. Storage y egress no son el cuello de botella. La medición es del mes en curso (corte 2026-12-15), no de un mes cerrado; el API no devolvió el mes anterior en este proyecto.

Vercel no medido: no hay `VERCEL_TOKEN` en los archivos y el CLI 68.0.0 no expone agregados de consumo.

## Medición de Vercel (2026-12-16, captura del propietario)

Datos del panel de uso de Vercel aportados por el propietario. Hobby no tiene ciclo de facturación: los límites aplican a una ventana móvil de los últimos 30 días (cada día deja de contar 30 días después). La captura no indica huso horario ni corte exacto; el panel se había actualizado 2 minutos antes.

| Métrica | Uso | Límite Hobby | Uso del límite |
|---|---:|---:|---:|
| Fluid Active CPU | 1 h 8 min (68 min) | 4 h | 28,3 % |
| Fluid Provisioned Memory | 17,3 GB-h | 360 GB-h | 4,8 % |
| Function Invocations | 70 432 | 1 000 000 | 7,0 % |
| Fast Data Transfer | 320,48 MB | 100 GB | ≈0,32 % |
| Fast Origin Transfer | 213,8 MB | 10 GB | 2,14 % |
| CDN Requests | 71 109 | 1 000 000 | 7,1 % |
| CDN Request CPU Duration | 29 s | 1 h | 0,8 % |
| ISR Reads | 832 | 1 000 000 | 0,08 % |
| Build Time | 3 h | 100 h | 3,0 % |
| Build CPU Minutes | 12 h 4 min | — (sin límite visible) | — |
| Web Analytics Events | 231 | 50 000 | 0,5 % |
| Deployment Storage | 0 B | 10 GB | 0 % |
| Functions Storage | 0 B | 10 GB | 0 % |
| Blob (storage / ops simples / ops avanzadas / transferencia) | 0 | 1 GB / 10 000 / 2 000 / 10 GB | 0 % |
| Cron Job Invocations | 30 | — | — |

Notas:

- El panel muestra también `Build Minutes 0s / 0s` y `Build CPU Minutes 12h 4m / —`; se registran tal cual, sin interpretarlos como límite.
- Es una ventana móvil de 30 días, no el mes calendario; no se compara directo con la medición de Neon de diciembre (corte 2026-12-15).
- El panel parece agregar la cuenta completa; si hay otros proyectos, hay que confirmar que todo corresponde a SC-Sentinel.
- Ningún recurso visible supera el 70 % de su límite. El más alto es Fluid Active CPU (28,3 %). Con estas cifras, Vercel no es el cuello de botella para v0.1.18.

## Diagnóstico y decisión de presupuesto (2026-12-15)

Decisión del propietario: **reducir el consumo base antes de agregar features**. El diagnóstico completo está en `neon-budget-diagnosis.md`:

- El costo es `despertares × 5 min mínimos de scale-to-zero × tamaño del compute`, no el volumen de datos.
- El endpoint corre a **0,5 CU** (override), no a 0,25 como asumía el plan de noviembre; todo presupuesto a 0,25 subestima el costo a la mitad.
- Con 4,78 CU-h/día medidos, el tope de 90 CU-h se alcanzaba **≈ 2026-12-18** y el proyecto quedaba suspendido hasta el 2027-01-01.
- El driver real medido a las 12:12 UTC es el **sync del agente cada 900 s** (94,1 `start_compute`/día en grilla de 15 min), no cron-job.org.
- Aplicado (N3): acción 1 el 2026-12-15 06:52 UTC (`autoscaling_limit_min_cu: 0.5 → 0.25`, max 1); acción 2 por el propietario (cron-job.org 15 → 60 min); **acción 5** el 2026-12-15 12:36 UTC (`SC_SYNC_INTERVAL_SECS=3600` en el `Environment` de `SC-Sentinel-Agent`, reinicio único; verificado `sync_interval_seconds=3600` en `/status` y ausencia de `start_compute` a las 12:41:25 → grilla de 15 min rota). Próximo sync esperado ≈13:36 UTC; cierre proyectado ≈82–85 CU-h (por verificar a 24 h).

## Veredicto de fase 0

**No cerrada.** Pasan los gates locales, contratos, journal, parseo y los dos checks contra Neon. Quedan pendientes:

1. ~~`verify-migration-ledger.mjs` y `verify-migrations.mjs` contra Neon~~ → **hecho el 2026-12-15**; ambos pasan (ver tabla de gates).
2. Medición real de Vercel (Neon medida; falta `VERCEL_TOKEN` o CSV/captura del panel).
3. Reescribir el presupuesto del plan con el modelo medido (`despertares × 5 min × CU`) y someterlo a aprobación del propietario.
4. Volver a medir `compute_time_seconds` a las 24 h (2026-12-16) y a los 7 días de aplicar la acción 5 (delta esperado 0,5–0,7 CU-h/día, ratio →0,25).

La fase 1 no se abre hasta cerrar esos puntos. Zona horaria del propietario: UTC-3 (13:36 UTC = 10:36 local).

## Decisión del propietario (2026-12-15)

Se eligió **medir primero**. No se recorta alcance ni se cambia el presupuesto hasta tener el consumo real. Datos necesarios, sin secretos:

- Neon: CU-horas del mes cerrado anterior y del mes en curso; storage en GB; egress público; proyectos y branches activos; fecha de corte.
- Vercel: Fluid Active CPU, memoria provisionada, invocaciones, Fast Data Transfer, Blob y CPU-minutos de CI del mismo periodo.

Con esos valores se calcula el porcentaje del límite, se fija el techo de 70 CU-horas y se decide qué fase, si alguna, se difiere.

## Avance local de Fase 0 (2026-12-16)

- `web/lib/config/flags.ts` `(nuevo)`: lista tipada de las 11 banderas `FEATURE_*`, `isFeatureEnabled(name, env)` (`'1'` activa; `'0'` o ausente apaga; otro valor lanza `FeatureFlagConfigError`) y `featureNotFoundResponse` (404).
- `web/lib/config/__tests__/flags.test.ts` `(nuevo)`: 5 pruebas.
- ADR-0028…0038 `(nuevos)` en `docs/adr/`, enlazados en `docs/README.md` (38 ADR aceptados) y registrados en `docs/roadmap.md` §1.1.1.
- R-1 (N3, 2026-12-16 15:27 UTC): job `SC-Sentinel AI Analysis` de cron-job.org pasó de `0 * * * *` a `30 */12 * * *` (ejecuciones a 03:30 y 15:30 UTC). Verificación: Neon 15:00–16:10 sin `start_compute` a 16:00:33; Vercel CDN request logs para `/api/ai/cron` en 15:59:50–16:01:00 UTC: 0 solicitudes; sync del agente intacto (`sync_interval_seconds=3600`).
- R-2 (N1, 2026-12-17): `.github/workflows/ai-cron.yml` cambiado de `*/30 * * * *` a `17 4 * * *` (una vez al día); sin push, pendiente de «dale».
- Plan v0.1.18 corregido (12 puntos B-03/B-04/B-06/M-03/M-07/M-09) y commiteado en cuatro bloques locales: `fffe107` (plan), `73363fa` (ADR e índice), `5cb3469` (banderas y tests), `070e4cd` (scripts); sin push.

Gates del 2026-12-16:

| Gate | Resultado |
|---|---|
| Vitest focalizado `lib/config/__tests__/flags.test.ts` | 5/5 OK (exit 0) |
| `pnpm typecheck` | OK (exit 0) |
| `pnpm lint` | 0 errores, 12 warnings preexistentes (exit 0) |
| `pnpm test` | 100 archivos, 656 tests OK + contratos + journal (exit 0) |
| `pnpm build` | OK (exit 0) |
| `bash scripts/verify-contracts.sh` | OK, 12 tests Zod (exit 0) |
| `node scripts/check-migrations-journal.mjs` | 25/25 OK (exit 0) |
| `node scripts/verify-migration-ledger.mjs` | 25/25 sin drift (exit 0) |
| `node scripts/verify-migrations.mjs --env-file web/.env.production.local` | `VERIFICADO OK` (exit 0); el default `web/.env.local` tiene credencial vencida |
| `cargo fmt --all --check` | OK (exit 0) |
| `cargo clippy --workspace --all-targets -- -D warnings` | OK (exit 0) |
| `cargo test --workspace` | OK (exit 0) |
| `pwsh -File scripts/check-doc-versions.ps1` | OK (exit 0) |
| Desfase simulado en `web/package.json` | Detectado (exit 1); archivo restaurado en `0.1.17` |

### Medición de Neon — últimas 24 h (2026-12-16 04:10 UTC)

Lectura con la API v2 de Neon (`GET /projects/dawn-salad-70652393` y `GET /projects/dawn-salad-70652393/operations?limit=1000`), con `Neon_Api_Key` cargada en memoria; no se imprimió la clave ni se cambió configuración o servicio. Los contadores del proyecto tienen `updated_at = 2026-12-16T04:00:46Z`; la ventana medida es 2026-12-15T04:10:45Z → 2026-12-16T04:10:45Z. La acción 5 se aplicó a las 12:36 UTC del 2026-12-15, así que esta ventana cubre 15,6 h después de ese cambio, no las 24 h completas.

**Últimas 24 h (operaciones y estimación):**

| Concepto | Valor | Tipo |
|---|---:|---|
| Despertares (`start_compute`) | 70 | medido |
| Tiempo activo (suma `start_compute` → `suspend_compute`) | 7,50 h | medido |
| Despertar promedio | 6,43 min (mín. 5,2; máx. 12,8) | medido |
| Antes de 06:52 (0,5 CU) | 11 despertares, 1,392 h → 0,696 CU-h | medido / aritmética |
| 06:52–12:36 (0,25 CU) | 23 despertares, 2,577 h → 0,644 CU-h | medido / aritmética |
| Después de 12:36 (0,25 CU) | 36 despertares, 3,530 h → 0,883 CU-h | medido / aritmética |
| Consumo de las 24 h | **≈2,22 CU-h** | estimado (suma de tramos) |

**Acumulado del mes (2026-12-01 → 2027-01-01, contadores al 04:00:46 UTC):**

| Métrica | Valor | Límite | Uso |
|---|---:|---:|---:|
| `compute_time_seconds` | 269 609 s = **74,89 CU-h** | 100 CU-h Free / 90 CU-h de cuota del proyecto | 74,9 % / 83,2 % |
| `active_time_seconds` | 547 059 s = 151,96 h | 360 h | 42,2 % |
| `data_transfer_bytes` | 173 449 106 B = 173,4 MB | 5 GB | 3,5 % |
| Ratio acumulado | 0,4928 | — | — |

Del 12:12 UTC del 2026-12-15 al corte acumulado del 2026-12-16: +3 392 CU-s (+0,942 CU-h) y +12 824 s activos (3,56 h); el ratio del tramo es **0,2645**, ya cerca de 0,25. Eso da un ritmo reciente de **1,36–1,43 CU-h/día** (1,43 por contadores; 1,36 por operaciones posteriores a la acción 5: 3,53 h activas en 15,57 h → 5,44 h/día × 0,25 CU).

**Proyección (estimada, con supuestos):**

- Al ritmo de 1,36–1,43 CU-h/día, el cierre al 2027-01-01 00:00 UTC queda en **96,4–97,5 CU-h** (74,89 + 15,83 días × ritmo). Queda por debajo de 100 CU-h, pero con margen de solo 2,5–3,6 CU-h.
- La cuota de 90 CU-h del proyecto se alcanzaría entre el **2026-12-26 y el 2026-12-27** (estimado).
- El umbral de 70 CU-h (70 % del límite Free) **ya está superado**: 74,89 CU-h medidos. PD-16 sigue sin cumplirse.
- Supuestos: se mantiene la cadencia actual de despertares y el mínimo de 0,25 CU; no hay consumo extra por dashboard, pruebas o despliegues. El despertar promedio de 6,43 min es un dato medido de esta ventana.
- Tras la acción 5 persisten dos despertares por hora: `:00:33` (job de cron-job.org, que hacía POST horario a `/api/ai/cron`) y `:24:50`/`:28:29` (sync del agente, que cambió de `:24:50` a `:28:29` alrededor de las 02:00 UTC), más despertares sueltos (`13:37`, `01:28`, `01:43`, `02:28`, `03:28`, `03:37`, `03:46`). El origen del primer segundo despertar se identificó el 2026-12-16 como el sync del agente; el `:00:33` se identificó como cron-job.org. Por eso el ritmo era ≈2× el esperado de 0,5–0,7 CU-h/día.
- Pendiente de medición: remedición a 7 días (~2026-12-22); la ventana completa de 24 h tras la acción 5 ya se midió (ver «Medición de Neon — 24 h completas tras la acción 5»).

### Medición de Neon — 24 h completas tras la acción 5 (2026-12-16 14:38 UTC)

Lectura de solo lectura con la API v2 de Neon (`GET /projects/dawn-salad-70652393` y `GET /projects/dawn-salad-70652393/operations?limit=1000`), con `Neon_Api_Key` cargada en memoria en un script temporal; no se imprimió la clave ni se cambió configuración o servicio. Contadores del proyecto con `updated_at = 2026-12-16T14:28:46Z`; ventana medida **2026-12-15T12:36:00Z → 2026-12-16T12:36:00Z** (24 h completas desde la acción 5). Duraciones por operación: cada `start_compute` se emparejó con el `suspend_compute` siguiente.

**Ventana de 24 h (medido / aritmética):**

| Concepto | Valor | Tipo |
|---|---:|---|
| Despertares (`start_compute`) | 53 | medido |
| Tiempo activo total | 5,139 h | medido |
| Despertar promedio | 5,82 min (mín. 5,20; máx. 9,30) | medido |
| Ratio tiempo activo / 24 h | 0,2141 | medido |
| Consumo con el modelo medido (`max(5 min, duración) × 0,25 CU`) | **≈1,285 CU-h/día** | aritmética sobre operaciones |
| Consumo solo al piso de 5 min (53 × 5 min × 0,25 CU) | ≈1,104 CU-h/día | aritmética |

**Patrón de despertares en la ventana:** 24 a las `:00:33` (job de cron-job.org, POST horario a `/api/ai/cron`), 11 a las `:24:49–:24:57` (hasta la 01:00 UTC), 12 a las `:28:29` (sync del agente cada 3600 s, desde 01:28 hasta 12:28 UTC) y 6 sueltos (`12:36:51`, `12:47:58`, `13:37:19`, `01:43:52`, `03:37:46`, `03:46:31`). Persisten dos despertares por hora: `:00:33` (cron-job.org) y `:24:50`/`:28:29` (sync del agente); el segundo cambió de `:24:50` a `:28:29` alrededor de las 02:00 UTC.

**Acumulado del mes (contadores al 14:28:46 UTC):**

| Métrica | Valor | Límite | Uso |
|---|---:|---:|---:|
| `compute_time_seconds` | 271 777 s = **75,49 CU-h** | 100 CU-h Free / 90 CU-h de cuota del proyecto | 75,5 % / 83,9 % |
| `active_time_seconds` | 554 679 s = 154,08 h | 360 h | 42,8 % |
| `data_transfer_bytes` | 180 356 632 B = 180,4 MB | 5 GB | 3,5 % |
| Ratio acumulado | 0,4900 | — | — |

Desde el corte anterior (04:00:46 UTC): +2 168 CU-s (+0,602 CU-h) y +7 620 s activos (2,12 h) en 10,47 h; ratio del tramo 0,2845 y ritmo 1,38 CU-h/día.

**Proyección actualizada (estimada, con supuestos):** con 15,40 días restantes y un ritmo de 1,10–1,29 CU-h/día, el cierre al 2027-01-01 00:00 UTC queda en **92,5–95,3 CU-h**. La cuota de 90 CU-h se alcanzaría entre el **2026-12-27 y el 2026-12-29** (antes se proyectaba 96,4–97,5 CU-h y 2026-12-26/27). Supuestos: se mantiene la cadencia de 53 despertares/día y el mínimo de 0,25 CU; no se suma consumo de dashboard, pruebas o despliegues.

**Lectura contra PD-16 (Opción A, PD-17):** el ritmo de 1,10–1,29 CU-h/día cumple el umbral de ≤1,5 CU-h/día durante esta ventana, pero aún no hay 7 días completos posteriores a R-1 y R-2. La fase 1 sigue bloqueada hasta la remedición a 7 días (~2026-12-22) y la aprobación del propietario sobre esa remedición.

Veredicto actualizado (2026-12-16): la preparación local de la Fase 0 está hecha y los gates están en verde. La medición de Vercel está registrada (captura del propietario; todos los recursos por debajo del 70 %). El presupuesto se reescribió con el modelo medido y el propietario aprobó la Opción A para PD-16 y el presupuesto (PD-17 en `docs/roadmap.md`, 2026-12-16). La medición de 24 h completas posteriores a la acción 5 está hecha (≈1,10–1,29 CU-h/día). La fase 0 sigue sin cerrar: R-1 se aplicó el 2026-12-16 15:27 UTC (cron-job.org pasó a cada 12 h; verificación Neon/Vercel: sin `start_compute` ni solicitud a las 16:00 UTC). R-2 quedó editado en local (`*/30 * * * *` → `17 4 * * *`) sin push, pendiente de «dale». Faltan la remedición a 7 días (~2026-12-22) y la aprobación del propietario sobre esa remedición. El acumulado de diciembre (75,49 CU-h) supera 70 CU-h; bajo la Opción A eso no bloquea, pero la cuota de 90 CU-h se alcanzaría entre el 2026-12-27 y el 2026-12-29 si no se completa R-2.

## Estado del árbol (2026-12-16)

`M web/package.json`, `M web/pnpm-lock.yaml`, `M .github/workflows/ai-cron.yml` (R-2, sin push); sin rastrear `review-v0.1.18-2026-12-14/`, `query` y `start`. Los cuatro bloques de la Fase 0 están commiteados en local (`fffe107`, `73363fa`, `5cb3469`, `070e4cd`); sin push. Cambios en servicio/producción previos: endpoint Neon a min 0,25 CU, `SC_SYNC_INTERVAL_SECS=3600` y un reinicio del servicio del agente, todos autorizados (N3). Esta jornada solo hizo lecturas GET a Neon (verificación de migraciones y medición de consumo); sin cambios de configuración ni de servicio.
