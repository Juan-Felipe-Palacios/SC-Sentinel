# Plan completo: blacklists bitwire-it/ipblocklist + estadísticas en vivo + gestión desde el dashboard

**Versión del plan:** 2.2 (reemplaza la v2.0 y la v1.0).
**Fecha de esta revisión:** 2026-12-09.
**Dueño:** propietario (autoriza por nivel N0–N4).
**Estado:** implementado en `v0.1.16` (2026-12-12). El registro de ejecución y lo que sigue abierto están en §19.
**Cambios de la v2.2:** correcciones de `goldfish_review_report.md` (2026-12-09); §0 describe la v2.1.

## 0. Novedades de la v2.1

Cambios respecto de la v2.0 (cada fila cita el motivo y la sección que lo sustenta):

| # | Cambio | Motivo |
|---|---|---|
| 1 | **Nueva Fase 0** (§4): consolidar el código ya escrito y sin commitear | La v2.0 declaraba "ya implementado" dos rutas **no rastreadas por git** y seis defectos sin fase que los cubra |
| 2 | **Nueva Fase L** (§5): ADR-0027 de licencia de datos como **gate** de la Fase 3 | CC BY-NC-SA 4.0 incluye `NC` y `SA`; la compatibilidad con el `LICENSE` propietario se decide en ADR-0027 (AGENTS.md §12.6 exige documentarlo, no lo resuelve) |
| 3 | §8.6 reescrito con **volumen, ETag y separación de autenticación** | La v2.0 dejaba "descargar blacklist gestionada" sin dimensionar ni definir quién puede leerla |
| 4 | §1 rehecho con **comando + salida cruda + entorno** | AGENTS.md §4.2: la v2.0 decía "según memoria" |
| 5 | §6.6 pasa de condicional a **obligatorio** | Referencia: `HealthMetric` **sí** está duplicado (`health.ts:15`, `api-types.ts:301`) |
| 6 | §7.1 reescrito: **sin `unwrap()` de lock en la ruta caliente** | AGENTS.md §10.2 |
| 7 | Tabla renombrada `blacklist_entries` → **`blacklist_managed_entries`** | Colisionaba con la columna homónima de `agent_health` |
| 8 | Añadidos: retención + `/legal/privacy` de la tabla nueva, `detection-rules.md`, índice `docs/README.md`, `check-doc-versions.ps1` en los gates, sincronización de versión | AGENTS.md §8.4, §13.5, §13.6, §7.6 |

**Correspondencia de numeración v2.0 → v2.1:** §4→§6 (Fase 1), §5→§7 (Fase 2), §6→§8 (Fase 3), §7→§9 (Fase 4), §9.5→§13. Se insertaron §4 (Fase 0) y §5 (Fase L).

**Corrige el informe anterior:** en la revisión de la v2.0 objeté que el endpoint de la Fase 3 debía servir ~4 M de IPs por sync. Leído el §6.6 de aquella versión, el agente descarga `inbound.txt` **directamente de GitHub** (`agent/crates/sc-agent/src/main.rs:476-489`) y la fusión ocurre en el nodo. Por tanto el endpoint solo sirve las entradas **manuales** del operador, que son acotadas. La objeción de volumen queda reducida a un tope duro más paginación con límite (§8.5.3), no a un rediseño. La objeción de superficie del secreto (§8.6.4) **se mantiene**.

### 0.1 Contexto y alcance

### Objetivo
1. El agente descarga y aplica la blacklist desde `https://github.com/bitwire-it/ipblocklist` (`inbound.txt`/`outbound.txt`), con cache offline y refresco periódico.
2. El dashboard muestra métricas de la fuente bitwire (nube) y, por separado, las entradas aplicadas por el nodo y, en fases posteriores, gráficos e histórico.
3. Las entradas manuales de la blacklist se gestionan desde el dashboard (CRUD) y el agente las descarga en el sync.

### Principio rector que este plan no puede romper
`AGENTS.md §9.1`: el motor determinista es la fuente de verdad. La blacklist es **entrada** del detector, no una salida de IA. Y `AGENTS.md §10.2`: nada de `panic` en la ruta caliente — esto es lo que obliga a reescribir §7.1.

## 1. Estado actual verificado (comando + salida + entorno)

**Entorno de todas las mediciones:** Windows 10.0.26300, x64 · Windows PowerShell 5.1 · **sin elevación** · repo `D:\ProyectosWeb\SC-Sentinel` · rama `main` @ `a6728e7` · 2026-12-09.

| Verificación | Comando | Resultado (literal, recortado) |
|---|---|---|
| Git HEAD | `git log --oneline -1` | `a6728e7 feat(detect): CIDR en blacklist, IP allowlist y reporte de entradas en health` |
| Commits locales sin push | `git rev-list --left-right --count origin/main...main` | `0	2` |
| Árbol | `git status --short` | 6 `M` + 6 `??` (ver §4.1) |
| `cargo fmt --check` | `cargo fmt --all -- --check` | exit 0 |
| `cargo clippy -D warnings` | `cargo clippy --workspace --all-targets -- -D warnings` | exit 0 |
| Tests Rust | `cargo test --workspace` | **443 passed; 0 failed; 1 ignored** |
| Tests web | `node node_modules/vitest/vitest.mjs run` | **88 archivos, 558 passed** |
| Typecheck | `tsc --noEmit` | exit 0 |
| Lint | `eslint .` | **0 errores, 10 warnings** (`no-unused-vars` en `lib/query/__tests__/*`) |
| Contratos | `bash scripts/verify-contracts.sh` | `Contratos OK (Rust + JSON Schema + Zod).` — 12/12 |
| Versiones de docs | `pwsh scripts/check-doc-versions.ps1` | `OK: ninguna guia apunta a otra version.` (esperada 0.1.15) |
| Migraciones | `Get-ChildItem web\lib\db\migrations -Filter *.sql` | **22 archivos** (0000–0021); journal hasta `idx=21` → **0022 y 0023 son los siguientes libres** |

**Nota de método:** `pnpm test` / `pnpm build` no devolvieron salida desde este shell (el shim `pnpm.ps1` no reenvía stdout). Se ejecutaron los comandos subyacentes directamente, que es exactamente lo que invocan esos scripts. **`pnpm build` y `pnpm audit` quedan NO verificados** en esta revisión; la Fase 0 debe correrlos. Las celdas de las filas de árbol, tests web, lint y versiones de docs son recuentos normalizados, no salida literal; la salida completa está en el informe de revisión.

### 1.1 Desincronización de versión preexistente (hallazgo)

| Archivo | Valor |
|---|---|
| `agent/Cargo.toml:6` | `version = "0.1.15"` |
| `web/package.json:3` | `"version": "0.1.14"` |
| `web/lib/product-facts.ts:8` | `version: "0.1.15"` |
| `web/lib/releases.ts:23` | `"0.1.15"` |
| Tags | `v0.1.15`, `v0.1.14`, `v0.1.13`, `v0.1.12` |

`check-doc-versions.ps1` pasa en verde **porque no revisa `package.json`**. Eso es un punto ciego del gate, no un falso negativo de este plan. Se corrige en Fase 0 (§4.4) y se propone cubrirlo en §10.

## 2. Autorizaciones requeridas

| Acción | Nivel | Condición |
|---|---|---|
| Editar archivos del repo, commits locales | N1 | la tarea lo pide |
| `git push`, tags, releases | N2 | "dale" explícito |
| Migraciones Neon, `deploy-agent-service.ps1` real, install/uninstall | N3 | "dale" + plan previo |
| Borrar fuera del repo, DROP, rotar secretos, force-push | N4 | "dale" por acción, lista de rutas |

**Regla:** "preparar/planificar" = N0. La aprobación de un plan no autoriza su ejecución; el "dale" debe estar en el mensaje actual y nombrar la acción.

**Vocabulario:** «gate» = condición bloqueante verificable (no un comando). Los comandos de verificación se llaman «gates de CI» en §11.

**Gate de decisión del propietario (bloqueante):** la Fase L (§5) la cierra el propietario. **ADR-0027 cerrado el 2026-12-09** (`docs/adr/0027-licencia-datos-bitwire.md`, opción **A+B**). La restricción vigente sigue siendo: **ninguna fase persiste datos derivados del feed en Neon**, incluido el conteo de la Fase 1, salvo lo autorizado por el ADR.

## 3. Contratos y orden de despliegue

Orden obligatorio (AGENTS.md §2): contrato web (Zod + JSON schema + serde) → despliegue web → agente. Campos nuevos siempre opcionales. Cambio de contrato = spec + `contracts/*` + Zod/serde + tests en el mismo cambio.

### 3.1 Contrato de ingest alineado (referencias)
- `docs/contracts/agent-health.v1.schema.json:72` tiene `blacklist_entries` (integer, min 0).
- `web/lib/schemas/ingest.ts:218` tiene `blacklist_entries: CounterSchema.optional()`.
- `agent/crates/sc-core/src/types.rs:196` tiene `blacklist_entries: Option<u64>`.
- `agent/crates/sc-agent/src/main.rs:525` lo publica desde el health.

### 3.2 Contratos a añadir
- **Fase 3:** endpoint de lectura para el agente (§8.6). Es contrato nuevo → se documenta en `docs/contracts/` **antes** de implementar el lado del agente, y requiere ADR si rompe compatibilidad (§13.5). No rompe el de ingest: el ingest sigue siendo unidireccional.
- La tabla `blacklist_managed_entries` **no es contrato de ingest**; es tabla de aplicación, pero **sí** cae en §8.4 de AGENTS.md (retención + privacidad, ver §8.2).

## 4. Fase 0 — Consolidar lo ya escrito (nueva)

**Nivel:** N1 (código + commits locales).
**Objetivo:** que lo que la v2.0 daba por hecho esté revisado, testeado y versionado **antes** de construir sobre ello.

### 4.1 Inventario real del árbol

Modificados sin commit:
```
M agent/Cargo.lock
M agent/config/sc-agent.toml.sample
M agent/crates/sc-agent/Cargo.toml        # +reqwest 0.12 (rustls-tls, default-features=false)
M agent/crates/sc-agent/src/main.rs       # fetch_blacklist_text, cache, blacklist_entries
M agent/crates/sc-config/src/lib.rs       # blacklist_url, blacklist_refresh_hours, env
M web/components/dashboard/OverviewView.tsx
```
Sin rastrear:
```
?? web/app/api/blocklist-stats/route.ts        (75 líneas)
?? web/components/dashboard/BlocklistStatsCard.tsx
?? docs/plans/plan-blacklist-bitwire.md        (este documento)
?? .claude/
?? .tools/
?? design_draft.md
```

**Punto de publicación no inventariado:** `web/components/dashboard/OverviewView.tsx:21,151` ya monta `BlocklistStatsCard`. Mientras la Fase 4 no exista, la Fase 0 debe retirar el import y el bloque, o justificar por qué se publica un widget sin ruta estable.

**Comprobación de riesgo del gate pasivo:** `sc-agent/Cargo.toml` añade `reqwest`, pero `sc-agent` ya lo tenía en su grafo vía `sc-sync` (`sc-sync/Cargo.toml:18`), y `scripts/verify-passive.sh` solo audita `sc-ot` y `sc-capture`. **No hay impacto en el gate.** Aun así, la Fase 0 lo confirma corriendo el gate (§4.5).

### 4.2 Seis defectos en `web/app/api/blocklist-stats/route.ts`

| # | Línea | Problema | Arreglo |
|---|---|---|---|
| 1 | `:71` | `message: String(error)` **expone el error crudo al cliente**. El proyecto tiene un test de la convención contraria: `lib/chat/__tests__/llm.test.ts > describeChatFailure > mapea el status HTTP y el código sin exponer el mensaje`, y `lib/logging/error.ts:2-4` | `logServerError('blocklist_stats_failed', error)` + body genérico `{error:'upstream_unavailable'}` |
| 2 | `:11` | `allowGuest: true` **sin rate limit** en todo el archivo. `/demo` es público: cada carga dispara un fetch saliente a GitHub. Quema invocaciones y egress en Vercel Hobby (`AGENTS.md §11`) | Reutilizar `checkGuestRequestLimit` del patrón de `/api/query`; cachear además en servidor (§4.2.6) |
| 3 | `:15` | `fetch` sin `AbortSignal` ni timeout. El agente usa 60 s; las rutas del proyecto usan `AbortSignal.timeout` (`lib/ai/openrouter.ts:172`) | `AbortSignal.timeout(5000)` → 502 si upstream cuelga |
| 4 | `:22` | `as {...}` sin Zod y `?? 0` en `:50-58`: si upstream cambia de forma, el dashboard muestra **ceros como datos reales**. Eso invierte la premisa del producto (`AGENTS.md §4.1`) | Esquema Zod `BlocklistLatestSchema` con los campos requeridos; si falla → estado explícito "fuente no disponible", **nunca 0** |
| 5 | — | Faltan `export const runtime = 'nodejs'` y `dynamic = 'force-dynamic'`, que sí ponen 20 de 26 rutas | Añadirlos |
| 6 | `:8` vs `:15` | `Cache-Control: no-store` conviviendo con `next: { revalidate: 300 }`: intenciones opuestas | Decidir: caché de servidor 300 s (independiente de la cadencia upstream de 2 h; se justifica por la tasa de refresco del dashboard) + `no-store` solo en los **502**, para que un fallo no quede pegado |

Además: la URL queda hardcodeada en `:6`. Moverla a `BLOCKLIST_STATS_URL` con default, para poder apagar la función sin redesplegar.

Forma del degradado: `200` con `{ "status": "unavailable", "reason": "upstream_error" | "invalid_shape", "inbound": null, "outbound": null }`; la card muestra «fuente no disponible» y **nunca** ceros.

### 4.3 Tests de la Fase 0
- `web/app/api/blocklist-stats/__tests__/route.test.ts`: upstream OK, upstream 500, upstream con forma inesperada (→ **no debe devolver 0 silencioso**), sin sesión (401), guest con límite excedido (429), y que el body de error **no contenga** el mensaje crudo.
- `BlocklistStatsCard`: extraer la lógica de formateo de `BlocklistStatsCard.tsx:26-89` a una función pura y testearla, siguiendo `components/dashboard/__tests__/*.test.ts` (sin jsdom).

### 4.4 Sincronizar versión
`web/package.json:3` de `0.1.14` → `0.1.15`, para alinearlo con `agent/Cargo.toml:6`, `product-facts.ts:8` y `releases.ts`. Commit separado, mensaje explícito.

### 4.5 Gates de la Fase 0
```bash
(cd agent && cargo fmt --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace)
bash scripts/verify-passive.sh          # confirmar que el reqwest nuevo no lo afecta
(cd web && pnpm typecheck && pnpm lint && pnpm test && pnpm build)   # build: NO verificado aún
bash scripts/verify-contracts.sh
pwsh scripts/check-doc-versions.ps1
```
**Criterio de salida:** no quedan archivos de producto sin rastrear (`git status --short` sin `??` de `web/` ni `agent/`; los informes de revisión y el plan sí pueden quedar sin rastrear) y gates en verde, con conteos registrados en el mensaje de commit.

### 4.6 Decidir los archivos sueltos
`.claude/`, `.tools/`, `design_draft.md` están sin ignorar y sin versionar. `AGENTS.md §7.8` prohíbe versionar artefactos de entorno. Opción recomendada: añadirlos a `.gitignore` (precedente: `.serena/`, `.kilo/`, `.opencode/` ya lo están). `design_draft.md` es contenido: decidir si va a `docs/designs/` o se elimina (borrado = N4, con lista de rutas).

### 4.7 Defectos del camino de la blacklist del agente (obligatorio)
1. **Parseo tolerante:** descartar la línea inválida, contarla y registrar `note_error`; no abortar el arranque (`blacklist.rs:127-131`).
2. **Escritura atómica del cache:** escribir `blacklist.cache.txt.tmp` y renombrar solo tras un parseo con al menos una entrada válida (`main.rs:489-499`).
3. **Estado de carga observable:** `/status` distingue `cargada de URL`, `cache`, `archivo local`, `vacía por error` (`main.rs:501-508`).
4. **Test:** feed con una línea corrupta → arranca, conserva el cache previo y reporta el descarte.

## 5. Fase L — ADR-0027: licencia de los datos de bitwire (nueva, gate) — **cerrada 2026-12-09**

**Nivel:** N1 para redactar el ADR. **La decisión es del propietario** (AGENTS.md §13.7).
**Objetivo:** dejar documentado el riesgo y la decisión **antes** de persistir datos derivados de la lista.

### 5.1 Hechos verificados (fuente + fecha)

| Hecho | Valor | Fuente | Fecha de consulta |
|---|---|---|---|
| Licencia del código del repo | MIT | `LICENSE` de bitwire-it/ipblocklist | 2026-12-09 (fetch) |
| Licencia de los **datos** | **CC BY-NC-SA 4.0** | `README` §License | 2026-12-09 (fetch) |
| Uso comercial | **No permitido** sin acuerdo aparte; sujeto además a las licencias de los proveedores upstream | `README` §License | 2026-12-09 (fetch) |

**Ancla de la lectura (AGENTS.md §12.1/§12.3):** `repo@74bb786657706f49229990cbe55f5fb684519542` (2026-12-09T00:28:24Z). El ADR-0027 debe citar ese SHA, no solo el nombre del repositorio.

### 5.2 Por qué esto es un gate y no una nota al pie

- **NC**: SC-Sentinel es producto de una empresa y se instala en clientes. Descargar `inbound.txt`, guardarlo en Neon y servir estadísticas derivadas por un dashboard autenticado es redistribución con fin comercial.
- **SA (ShareAlike)**: §8.7 fusiona la lista upstream con entradas manuales y deduplica. Eso es una **transformación**, y el derivado debería licenciarse CC BY-NC-SA — que es incompatible con el `LICENSE` propietario del repo, fijado por hash en `agent/deny.toml:34`.
- **AGENTS.md §12.6** es explícito: *"No das asesoría legal: documentas el riesgo y la decisión del propietario en un ADR."*

### 5.3 Opciones que el ADR debe comparar

| Opción | Descripción | Postura NC/SA | Coste |
|---|---|---|---|
| **A. Solo cache de runtime en el nodo** | La lista upstream **nunca** se persiste en Neon ni se sirve desde la nube. El agente la descarga, la usa y la cachea en disco local. El dashboard solo muestra **contadores** (clase A), no entradas. | La más limpia: no hay redistribución de datos, solo uso local | La Fase 3 se reduce a CRUD de entradas **manuales**; `top fuentes` sigue funcionando (son URLs públicas) |
| **B. Persistir solo el origen, no el contenido** | Guardar en Neon la URL + hash + conteo del snapshot, nunca las IPs | Buena: se redistribuye metadato, no dato | Pérdida: no se puede servir la lista a otros agentes |
| **C. Persistir y servir la lista** | Lo que insinúa la v2.0 | **Expuesta** a NC y SA | Requiere acuerdo explícito con el autor |
| **D. No usar bitwire** | Fuente propia o lista sin restricción NC | Sin riesgo | Pierde el objetivo del producto |

**Recomendación del ingeniero: A + B.** Es la que conserva el producto intacto (el detector ya funciona con descarga directa en el nodo, `main.rs:476-489`) y elimina la redistribución del contenido, pero **no** el uso comercial: el `README` de bitwire advierte que las listas están sujetas a las licencias de ~40 proveedores upstream, algunos de los cuales prohíben el uso comercial sin acuerdo. El ADR-0027 debe cubrir la cadena de proveedores. Si el propietario elige C, el ADR debe decirlo con nombre y fecha, y `AGENTS.md §12.3` obliga a conservar el copyright y el texto de la licencia en el artefacto.

### 5.4 Entregables de la Fase L — **cerrados 2026-12-09**
- ✅ `docs/adr/0027-licencia-datos-bitwire.md` (el 0026 existe: `0026-ot-operativo-v0.1.13.md`). Opción **A+B**, autor propietario, fecha 2026-12-09, `repo@74bb786657706f49229990cbe55f5fb684519542`.
- ✅ Entrada en `docs/legal/THIRD_PARTY_NOTICES.md` §2 (bases de datos / fuentes de datos), junto al precedente de MaxMind en `:17`.
- (No aplica: se eligió A+B, no C.)

**Criterio de salida:** cumplido. Los cuatro campos están en el ADR. La restricción vigente es A+B (§1 del ADR): ninguna fase persiste datos derivados del feed en Neon salvo lo autorizado.

## 6. Fase 1 — `blacklist_entries` end-to-end en DB y dashboard

**Nivel:** N1 (código) + N3 (migración Neon, requiere "dale").
**Objetivo:** que el valor reportado por el agente quede persistido en `agent_health` y visible en el dashboard.

### 6.1 Migración Neon
Archivo: `web/lib/db/migrations/0022_agent-health-blacklist-entries.sql`
```sql
-- Aditivo y nullable: agentes antiguos dejan NULL.
ALTER TABLE agent_health
  ADD COLUMN blacklist_entries bigint;
```
Journal: añadir entrada en `web/lib/db/migrations/meta/_journal.json` (`idx` 22, tag `0022_agent-health-blacklist-entries`, `when` siguiente, `version` "7", `breakpoints` true).
**No usar `drizzle-kit generate|migrate|push`** (prohibido: `docs/OT/README.md:63-65`, `web/drizzle.config.ts:3-7`).
Gate: `node scripts/check-migrations-journal.mjs` (dentro de `pnpm test`).

### 6.2 Schema Drizzle
`web/lib/db/schema.ts`, tabla `agentHealth` (`:148`), junto a `otEventsCount` (`:166`):
```ts
blacklistEntries: bigint('blacklist_entries', { mode: 'number' }),
```

### 6.3 Persistencia
`web/lib/ingest/persist.ts`: `AgentHealthInput` añade `blacklistEntries?: number | null`; el INSERT de `agent_health` añade la columna y `${h.blacklistEntries ?? null}`. Fixtures a actualizar: `web/lib/demo/synthetic.ts:572` y `web/components/dashboard/__tests__/IngestFreshnessChip.test.ts:26`.

### 6.4 Ingest route
`web/app/api/ingest/route.ts`, en el objeto `health` pasado a `buildPersistStatements`:
```ts
blacklistEntries: health.blacklist_entries ?? null,
```

### 6.5 Query de salud
`web/lib/query/health.ts`: `HealthMetric` (`:15`), `HealthRow` (`:46`), SELECT, `emptyHealth` (`:93`) y mapeo con `bigintOrNull` (`:126`).

### 6.6 API types — **obligatorio, no condicional**

La v2.0 escribía "si se duplica el tipo; verificar". **Referencia: sí está duplicado (`health.ts:15`, `api-types.ts:301`).**

| Archivo | Línea | Qué hay |
|---|---|---|
| `web/lib/query/health.ts` | `:15` | `export interface HealthMetric` — el que construye la query |
| `web/lib/api-types.ts` | `:301` | `export interface HealthMetric` — **el que consume la UI** |

`web/components/dashboard/AgentHealthCard.tsx:6` importa `HealthMetric` desde `@/lib/api-types`. Si solo se toca `query/health.ts`, `pnpm typecheck` **no** avisa y el campo no aparece en la card: falla silencioso, exactamente la categoría que `AGENTS.md §4` prohíbe reportar como éxito.

**Decisión de esta versión:** añadir el campo a **ambas** interfaces. Opcionalmente, en un commit separado, hacer que `api-types.ts` reexporte desde `query/health.ts` y eliminar la duplicación — pero eso es refactor y **no** se mezcla con esta fase (`AGENTS.md §13.1`).

**Contrato fijado:** `blacklist_entries: number | null` en `query/health.ts:15`, `api-types.ts:301` y `emptyHealth`; `blacklistEntries?: number | null` en el input de ingest.

### 6.7 UI
`web/components/dashboard/AgentHealthCard.tsx`, `<Tile>` (`:71`) en la sección de detección:
```tsx
<Tile label="Entradas blacklist" value={health?.blacklist_entries != null ? formatNum(health.blacklist_entries) : '—'} hint="IT" />
```
`formatNum` ya está importado (`:7`). Colocar el tile en el `<dl>` de detección (`AgentHealthCard.tsx:143`, hoy `xl:grid-cols-6`) y pasar ese grid a `xl:grid-cols-7`. Verificar según `AGENTS.md §7.7`: hash del CSS compilado antes/después y diff de píxeles a 1440 y 390 px; criterio: 0 clases nuevas y diff 0 fuera de la fila del tile.

### 6.8 Tests
- `web/lib/ingest/__tests__/persist.test.ts`: que `blacklist_entries` esté en el INSERT.
- `web/lib/query/__tests__/health.integration.test.ts`: mapeo sobre PGlite, incluyendo NULL de agente antiguo.
- Si `web/lib/health/__tests__/*` (4 archivos existentes) tipa `HealthMetric`, ajustar.

### 6.9 Gates Fase 1
```bash
(cd web && pnpm typecheck && pnpm lint && pnpm test && pnpm build)
(cd agent && cargo fmt --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace)
bash scripts/verify-contracts.sh
node scripts/check-migrations-journal.mjs
node scripts/apply-migrations.mjs --dry-run
pwsh scripts/check-doc-versions.ps1
```

## 7. Fase 2 — Refresco periódico de la blacklist en el agente

**Nivel:** N1 (código) + N3 (cambio de comportamiento del servicio; "dale" para desplegar).
**Objetivo:** actualizar la blacklist cada `blacklist_refresh_hours` sin reiniciar el servicio.

### 7.0 Modelo de blacklist aplicada

Definición única para todas las fases: **blacklist aplicada** = conjunto de entradas que el nodo consulta en la ruta caliente, resultado de fusionar archivo local, descarga upstream y entradas gestionadas (§8), con precedencia `manual > upstream > local`. Se recalcula en el arranque, en cada refresco (§7.1) y tras una descarga gestionada. `blacklist_entries` (§6) cuenta las entradas de la lista aplicada, incluidas las manuales. Ninguna otra sección redefine el término.

### 7.1 Diseño — refresco sin locks en la ruta caliente

`sc_detect::detect_and_apply` corre **una vez por ventana** (`agent/crates/sc-agent/src/main.rs:936`) dentro de la tarea del spooler, que ya es **propietaria exclusiva** de `detector_config` (`main.rs:925-936`). No hace falta ningún lock: el refresco entrega la lista nueva por un canal `mpsc` al task que ya posee la configuración.

```rust
// main.rs: canal hacia el task del spooler
let (bl_tx, mut bl_rx) = tokio::sync::mpsc::channel::<Arc<Blacklist>>(1);

// Dentro del bucle del spooler (main.rs:925-936)
tokio::select! {
    Some(bl) = bl_rx.recv() => {
        detector_config.blacklist = bl;   // reemplazo del puntero, sin lock
    }
    _ = shutdown.changed() => break,
}
// ... resto del bucle: detect_and_apply(&detector_config, ...)
```

El refresco corre en su propia tarea tokio (solo si `blacklist_refresh_hours > 0`) y hace `bl_tx.send(Arc::new(parsed)).await`; el canal de capacidad 1 coalesce refrescos solapados en vez de encolarlos.

**Descartado:** `Arc<RwLock<Arc<Blacklist>>>`, `Mutex` y `arc-swap`. El primero introduce un lock y una rama de envenenamiento en la ruta caliente sin necesidad; `arc-swap` fue diferido por decisión del propietario (`docs/plans/etapa-2-backlog.md:52`, `AGENTS.md §13.7`).

**No usar tampoco:** copia de la blacklist por ventana (4 M de entradas).

### 7.2 Cambios de código
- `agent/crates/sc-detect/src/lib.rs`: `DetectorConfig` gana los campos `blacklist` y `allowlist` con `Default` (`lib.rs:63-69`), y `detect()` los toma de la configuración; actualizar los **37** tests del crate. `IpAllowlist` es un alias (`lib.rs:26`: `pub type IpAllowlist = Blacklist`), así que el cambio es simétrico.
- `agent/crates/sc-detect/src/blacklist.rs`: confirmar `Send + Sync` (struct de datos planos: `BTreeMap`/`Vec`, ya lo es) y exponer `merge_blacklists` (§8.6).
- `agent/crates/sc-agent/src/main.rs`: construir el `Arc` inicial; si `blacklist_url` está definido y `blacklist_refresh_hours > 0`, spawn de una tarea tokio que cada N horas llama a `fetch_blacklist_text` (`:189`), cachea, parsea, **envía la lista por el canal de §7.1** y actualiza `health.blacklist_entries` (`:525`).
- `agent/crates/sc-config/src/lib.rs`: validar `blacklist_refresh_hours >= 2` cuando `> 0` (la cadencia upstream es 2 h, §13); `0` = solo al arrancar (default actual, `:212`). Validar `blacklist_url` con el mismo criterio que `ingest.url` (`sc-config/src/lib.rs:482`): solo `https`, sin loopback ni direcciones privadas.
- **La tarea de refresco debe observar el canal de apagado** (`shutdown.changed()`), igual que `sync_loop` (`main.rs:1292`; patrón repetido en `:1327`, `:1334`, `:1342`), para no bloquear el drenaje.

### 7.3 Cache y fallback
- Si la descarga falla: **mantener la blacklist en memoria** y actualizar solo el cache en éxito; registrar `note_error` en `HealthRegistry` sin abortar.
- Distinguir en `/status` (campo `blacklist_status`) entre "cargada de URL", "cache", "archivo local" y "vacía por error" — si no, un refresco roto se ve idéntico a una blacklist bien. **No se añade columna a `agent_health`:** el contrato de ingest está congelado (`docs/contracts/ingest-api.v1.md:3`) y ya existen `last_error`/`note_error` para el estado del agente.
- **Riesgo heredado de `AGENTS.md §10.1`:** el refresco es una salida de red del nodo. `verify-passive.sh` audita `sc-ot` y `sc-capture`, **no** `sc-agent` (que ya tiene `reqwest` vía `sc-sync`), así que el gate no lo cubre. Debe quedar explícito en el ADR o en `docs/reference/`: el egress del agente es `sc-sync` (ingest) + `blacklist_url` (solo HTTPS, mismo criterio que `is_loopback_http`, `sc-config/src/lib.rs:459,762`).

### 7.4 Tests
- **No añadir `wiremock`: verificado, no está en ningún `Cargo.toml` del workspace.** Reutilizar el patrón existente: `agent/crates/sc-sync/tests/sync_resilience.rs` ya levanta un mock HTTP real por TCP con 6 `#[tokio::test]`.
- Cubrir: refresco con éxito actualiza el `Arc` y `blacklist_entries`; fallo conserva la lista previa; `refresh_hours = 0` no spawn la tarea; y **prueba de concurrencia**: `detect()` en curso mientras el escritor reemplaza, sin panic (esto es lo que la v2.0 no garantizaba).

### 7.5 Gates Fase 2
Los de Fase 1 + `bash scripts/verify-passive.sh` + escenario sintético (`AGENTS.md §9.4`) que compare la detección con la lista previa y con la refrescada —precisión, falsos positivos por día y tiempo hasta detectar— sin degradación, con la salida en el mensaje de commit. Prueba manual: `blacklist_url` con `blacklist_refresh_hours=2`, verificar en el log el refresco y `blacklist_entries` cambiando.

## 8. Fase 3 — Blacklist gestionada desde el dashboard

**Nivel:** N1 (código) + N3 (migración Neon + despliegue + contrato nuevo).
**Prerequisito duro:** **ADR-0027 cerrado (§5.4) — cumplido el 2026-12-09 (opción A+B)**. **Alcance vigente: solo entradas manuales (A+B)**; ninguna fila de esta tabla puede contener datos derivados del feed.

### 8.1 Tabla Neon
Archivo: `web/lib/db/migrations/0023_blacklist_managed_entries.sql`
```sql
CREATE TABLE blacklist_managed_entries (
  id text PRIMARY KEY,
  device_id text NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  ip_or_cidr text NOT NULL,
  source text NOT NULL DEFAULT 'manual',
  note text,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT blacklist_managed_entries_range_chk
    CHECK (char_length(ip_or_cidr) BETWEEN 1 AND 64),
  CONSTRAINT blacklist_managed_entries_source_chk
    CHECK (source = 'manual'),
  CONSTRAINT blacklist_managed_entries_note_chk
    CHECK (note IS NULL OR char_length(note) <= 240)
);
CREATE UNIQUE INDEX blacklist_managed_entries_device_range_idx
  ON blacklist_managed_entries(device_id, ip_or_cidr);
CREATE INDEX blacklist_managed_entries_device_idx
  ON blacklist_managed_entries(device_id);
```
Journal: `idx` 23. El índice único hace que el dedup de §8.6 sea una propiedad de la base, no del código.

**Razón del renombre:** la v2.0 llamaba a esta tabla `blacklist_entries`, idéntico a la columna de `agent_health` del §6.1. Legal en Postgres, confuso en el código y en los logs.

**Frontera de conceptos (M-24):** `blacklist_managed_entries` contiene **solo** la blacklist manual del operador. No incluye la allowlist (excepciones que el detector respeta) ni la watchlist (dispositivos vigilados con alerta explícita); `docs/plans/etapa-2-backlog.md:34-35` los define como conceptos distintos. Esta tabla no debe absorber ninguno de los dos.

### 8.2 Retención y privacidad — **obligatorio (AGENTS.md §8.4)**

Referencia en el árbol: `web/lib/cleanup/retention.ts:25-33` declara `RETENTION_DAYS` con **8 claves** (`flowWindows`, `hostStats`, `asnStats`, `alerts`, `alertAudit`, `agentHealth`, `aiInsights`, `ingestBatches`), y `web/app/(marketing)/legal/privacy/page.tsx:29` enumera tablas por nombre (p. ej. `["Salud del agente (agent_health)", "7 días"]`).

Una tabla nueva sin decisión explícita en ambos sitios **rompe una promesa legal**. Decisión de esta versión, registrada en `docs/adr/0027-licencia-datos-bitwire.md` (Fase L, cerrada 2026-12-09):

- **(a) Exenta de poda por edad**, con la justificación de que es intención del operador y solo desaparece con el device (`ON DELETE CASCADE`). Es el precedente de `ot_assets` / ADR-0021. **Es la opción elegida.**
- (b) Retención tipo `devices` con tope duro de entradas (§8.5.1): descartada, porque borraría reglas del operador sin aviso.

En cualquier caso: **añadir la tabla a `/legal/privacy`** con su plazo, y confirmar que `deleteDevice` (`web/lib/query/devices.ts:147`, un solo CTE) la incluye en la cascada.

### 8.3 Schema Drizzle
`web/lib/db/schema.ts`: tabla `blacklistManagedEntries` con `id`, `deviceId`, `ipOrCidr`, `source`, `note`, `createdAt`, `updatedAt`, el índice único y el índice de device.

### 8.4 API CRUD (dashboard, cookie de admin)
`web/app/api/blacklist/route.ts` y `web/app/api/blacklist/[id]/route.ts`:
- `GET ?device_id=...` — lista (admin).
- `POST` — body `{ device_id, ip_or_cidr, source, note? }`, **con `.strict()`** como `ChatRequestSchema`; `id = crypto.randomUUID()` se genera en el servidor.
- `DELETE /:id` — elimina. **No hay `PUT`/`PATCH` en esta versión:** editar una entrada equivale a borrarla y crearla.
- `authorize(request)` con `allowGuest: false` → guest 403 (patrón de `/api/devices/[id]/ot-assets`, que es "solo admin" por ser clase B).
- Validación: **reutilizar el parser de `sc-detect/src/blacklist.rs` como referencia de semántica** (IP exacta o CIDR con prefijo 0-32/0-128, `:41`, `:77`). Rechazar dominio: el agente **no resuelve nombres** (`blacklist.rs:127`), así que aceptarlos en la UI crearía entradas muertas.
- Colisión: `ON CONFLICT (device_id, ip_or_cidr) DO NOTHING` → 200 con `duplicate`, no 500.

### 8.5 UI
`web/components/dashboard/SettingsView.tsx`: listado por device, formulario IP/CIDR + selector de fuente + nota, botón eliminar, solo admin, con el aviso de que la lista se aplica en el nodo y no en la nube.

#### 8.5.1 Tope duro
`BLACKLIST_MANAGED_MAX_ENTRIES_PER_DEVICE = 10_000`, aplicado en **una sola sentencia atómica** (`INSERT … SELECT … WHERE (SELECT count(*) FROM blacklist_managed_entries WHERE device_id = $1) < 10000`); un `COUNT(*)` previo en otra consulta es TOCTOU y `neon-http` no admite transacción interactiva (`web/lib/cleanup/retention.ts:52-55`). Al excederlo: **409 con código estable `blacklist_entry_limit`**, nunca 500. Sin tope, un POST en bucle infla la base y golpea el límite de **1 GB** del plan gratuito de Neon (`docs/roadmap.md:307`).

### 8.6 Descarga por el agente — diseño de volumen y ETag

**Corrección de alcance:** el agente **no** baja la lista de upstream desde la nube. La descarga de `inbound.txt`/`outbound.txt` ya es directa desde GitHub (`main.rs:476-489`). Por tanto `/api/blacklist` para el agente solo devuelve las **entradas manuales del operador**, que son acotadas por §8.5.3.

**Opción elegida: endpoint dedicado de lectura** (la (b) de la v2.0), porque el ingest es unidireccional y mezclarlo rompería el contrato congelado (`docs/contracts/ingest-api.v1.md:3`).

```
GET /api/devices/[id]/blacklist
Authorization: Bearer <token del device>
If-None-Match: "<etag>"

200 → { "version": 1733644800, "etag": "sha256:<…>", "count": 42,
        "entries": ["203.0.113.7", "198.51.100.0/24"], "updated_at": "…",
        "next_cursor": "2000" }   // null en la última página
304 → sin body
```

Decisiones de diseño:

1. **Firma de contenido, no reloj.** `etag = "sha256:" + hex(sha256(cursor + "\n" + entries.join("\n")))` con el array **ordenado** (mismo orden determinista que `normalizeEvidence` en `web/lib/ot/from-snapshot.ts:100-111`). El ETag es **por página**: uno global devolvería 304 a una página distinta de la pedida.
2. **Respuesta compacta y sin metadatos.** `entries` es un array de strings planos, **no** objetos: ahorra el ~70 % del payload y no expone `source`, `note` ni `created_at` al nodo ni a nadie que intercepte el token.
3. **Paginación defensiva.** `?cursor=` con lotes de 2 000 aunque el tope sea 10 000, para no depender de que el tope esté bien aplicado.
4. **Autenticación separada — esto es lo que la v2.0 no distinguía.**
   - `web/app/api/blacklist/**` → `authorize()` (cookie admin/operador). CRUD del dashboard, ve `source` y `note`.
   - `web/app/api/devices/[id]/blacklist` → `authenticateDeviceToken()` (Bearer del device), **solo lectura, solo del device del token**, con el mismo binding que el ingest (`app/api/ingest/route.ts:186-192`: el `id` de la URL debe coincidir con el del token, salvo el fallback de dev).
   - **Riesgo que se cierra así:** hoy el Bearer del device autentica **únicamente** `POST /api/ingest` (`web/lib/auth/device.ts`). Un token filtrado podría hoy solo inyectar ventanas; si se le abriera el CRUD o la lectura de `note`, podría **leer qué direcciones vigila esa organización** y **envenenar el detector**. Por eso la ruta del agente es de lectura, sin `note`, y el CRUD queda en cookie.
5. **Cadencia y coste.** El sync corre cada 900 s (`main.rs:54`) → ~96 consultas/día por device. Con 304 el coste es una consulta `COUNT`/`MAX(updated_at)`; medir en rama de Neon, porque en free tier cuenta **tiempo de cómputo despierto**, no segundos de petición (`AGENTS.md §11.2`).
6. **Sin ETag en el repo todavía** (referencia: cero coincidencias de `ETag|If-None-Match` en `agent/crates/**/src/*.rs` y `web/lib/**/*.ts`). Es trabajo nuevo en ambos lados: `sc-sync/src/client.rs` solo tiene `post_envelope` (`:50`) — hay que añadir un método GET con `Authorization`, timeout y manejo de 304.
7. **Fallo del endpoint:** conservar la última lista en cache local del nodo (mismo directorio que el cache de `blacklist_url`: `blacklist_file` de la configuración o `./blacklist.cache.txt` relativo al CWD, `main.rs:477-488`) y **no vaciar** la blacklist fusionada si la nube no responde. Regla: un backend caído nunca puede reducir la protección del nodo.

### 8.7 Fusión
`blacklist_aplicada = archivo local ∪ URL upstream ∪ gestionada (dashboard)`, deduplicada. La fusión se implementa en **`merge_blacklists(local, upstream, managed)` dentro de `agent/crates/sc-detect/src/blacklist.rs`**, invocada en el arranque, en cada refresco (§7.1) y tras una descarga gestionada; el resultado viaja como `Arc<Blacklist>` por el canal de §7.1. Con la tabla única de §8.1 y el `BTreeMap` de `blacklist.rs`, la deduplicación es estructural. **Las entradas manuales nunca pueden ser desplazadas por un refresco upstream:** el `exact_index.insert` actual sobrescribe (`blacklist.rs:113,123`), así que la fusión inserta primero upstream y **después** las manuales, y descarta cualquier entrada upstream cuya clave ya exista como manual (si upstream dejara de listar una IP que el operador agregó a mano, esa IP debe seguir bloqueada).

### 8.8 Tests
- CRUD: integración sobre PGlite, siguiendo `app/api/ingest/__tests__/route.ot.test.ts`.
- Ruta del agente: binding token↔device (otro device → 403), 304 sin cambio, `note` ausente de la respuesta.
- Tope: la entrada 10 001 devuelve 409 con código estable.
- Agente: test de fusión; test de que el fallo del endpoint **no vacía** la blacklist.
- Retención: test que afirma la política elegida en §8.2 (el precedente es `retention.test.ts` con `ot_assets`).

### 8.9 Gates Fase 3
Los de Fase 1 + `node scripts/apply-migrations.mjs --dry-run` + aplicar en **rama de Neon** (N3) + `pwsh scripts/check-doc-versions.ps1`.

## 9. Fase 4 — Dashboard completo de estadísticas

**Nivel:** N1 (UI). La v2.0 decía N2; es un error de nivel: N2 es `git push`/tags/release. Cambiar UI en el repo es N1.
**Prerequisito:** Fase 0 completa (la card y la ruta ya existen sin commitear).

### 9.1 Cambios
- `BlocklistStatsCard`: gráfico de distribución CIDR (recharts, ya en `web/package.json`) por inbound/outbound, desde **`inbound.stats.top_metrics.cidr_distribution`** y `outbound.stats.top_metrics.cidr_distribution` de `latest.json`; las claves son prefijos en string (`"12"`…`"32"`) y hay que ordenarlas numéricamente antes de graficar.
- Top fuentes: tabla desde `sources` de `latest.json` (instantáneo). **Son URLs públicas del proyecto bitwire, no datos del nodo.**
- Histórico: nueva ruta **`web/app/api/blocklist-history/route.ts`** (proxy a `stats/history.json`, URL en `BLOCKLIST_HISTORY_URL`) con la serie de `total_ipv4_addresses_covered` (**inbound + outbound combinado**). Zod para validar la forma, timeout de 5 s, test propio. Gráfico de línea **con eje temporal por fecha real**: `date` es un datetime ISO sin zona (horas entre 23:3x y 00:5x), así que el día se deriva de la hora local del feed, no de un corte UTC; el histórico tiene 86 registros en 91 días y le faltan 2026-10-13, -18, -26, -27 y 2026-11-11, así que indexar por posición mentiría sobre la continuidad.
- **La ruta nueva hereda todos los requisitos de §4.2**: Zod, timeout, rate limit, `logServerError`, `runtime`/`dynamic`, y una sola serie (no hay desglose por fuente en el tiempo).

### 9.2 Verificación externa (completada)
`stats/history.json` existe y su formato consta en §13. Implementar directamente.

### 9.3 Gates Fase 4
`pnpm typecheck && pnpm lint && pnpm test && pnpm build`.

## 10. Deuda de gate que este plan expone (fuera de alcance, se propone)

No se hace aquí; se registra:
1. `check-doc-versions.ps1` no revisa `web/package.json` → no detectó el 0.1.14 vs 0.1.15 (§1.1).
2. No hay gate que exija que una tabla nueva aparezca en `RETENTION_DAYS` y en `/legal/privacy`. Se podría hacer un script que compare las tablas de `schema.ts` con las claves de `RETENTION_DAYS` + la lista de la página legal.
3. `docs/README.md` se declara "índice verificable" pero no hay script que lo valide (`AGENTS.md §13.6`).

## 11. Tests y gates por fase (resumen)

| Fase | Gates |
|---|---|
| 0 | Rust (fmt/clippy/test) + `verify-passive.sh` + web (typecheck/lint/test/**build**) + `verify-contracts.sh` + `check-doc-versions.ps1` |
| L | Solo docs: ADR-0027 + `THIRD_PARTY_NOTICES.md`; sin gates de código |
| 1 | Rust + web + `verify-contracts.sh` + `check-migrations-journal.mjs` + `apply-migrations.mjs --dry-run` + `check-doc-versions.ps1` |
| 2 | ídem Fase 1 + `verify-passive.sh` + prueba manual de refresco |
| 3 | ídem + migración en rama de Neon + tests de integración API + test de retención |
| 4 | `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` |

## 12. Criterios de aceptación globales

1. **Fase 0:** no quedan archivos de producto sin rastrear; los 6 defectos de `blocklist-stats` corregidos y testeado que **una forma inesperada de upstream no produce ceros silenciosos**.
2. `blacklist_entries` persistido en `agent_health` y visible en `AgentHealthCard` (con el campo en **ambas** interfaces `HealthMetric`).
3. Refresco periódico funciona sin reiniciar el servicio, verificado con log y `blacklist_entries` cambiando, **y sin panic bajo lock envenenado**.
4. CRUD de blacklist desde dashboard funciona (admin); guest recibe 403; la ruta del agente es lectura del propio device y no expone `note`.
5. El agente descarga la blacklist gestionada en el sync con ETag y la fusiona; **un fallo del endpoint no vacía la blacklist local**.
6. La tabla nueva está declarada en `RETENTION_DAYS` (o exenta con ADR) y en `/legal/privacy`, y entra en la cascada de `deleteDevice`.
7. **Corte de release (B-01):** v0.1.16 sale con el núcleo publicable de la Fase 0 (§15.1) y **sin** Fases 1–4. ADR-0027 cerrado (§5.4) el 2026-12-09 (opción A+B) es requisito **antes de cualquier fase que persista datos derivados del feed** (Fase 1 en adelante); no bloquea v0.1.16 porque ese release no incluye persistencia.
8. `docs/reference/detection-rules.md` refleja CIDR + allowlist; `docs/README.md` indexa el plan; `docs/plans/etapa-2-backlog.md` referencia lo diferido.
9. Todos los gates en verde, con conteos registrados en el mensaje de commit (no desde el shim `pnpm.ps1`, que no reenvía stdout).
10. `verify-contracts.sh` OK.
11. Sin secretos en logs ni repo; el token del device no viaja por argv (ya lo garantiza `service.rs:361-368`).

## 13. Hechos externos verificados (fetch, 2026-12-09; `repo@74bb786…`)

| Hecho | Valor | Fuente |
|---|---|---|
| `stats/history.json` | Array de ~90 días, 1 registro/día, campos `date` (datetime ISO **sin zona**, ej. `2026-09-09T23:44:54`, horas entre 23:3x y 00:5x), `timestamp` (epoch float), `total_ipv4_addresses_covered` (int, **inbound + outbound combinado**; el desglose no se conserva) | `generate_history.py`, `stats/history.json` |
| Licencia | ver §5.1 (fuente única) | §5.1 |
| Formato de listas | Una red por línea, sin headers/comentarios; IPv6 primero, luego redes IPv4, luego IPs sueltas; `/32` y `/128` como IP sola | `update_tables.py` |
| `stats/latest.json` | `timestamp` (ISO con offset), `execution_duration_seconds`, `inbound`/`outbound` con `sources` (map URL→count), `raw_total`, `unique_pre_collapse`, `stats` (`ipv6_count`, `networks_count`, `single_ips_count`, `total_optimized_count`, `top_metrics.cidr_distribution` como map prefijo→conteo **sin orden**, `top_metrics.total_ipv4_addresses_covered`) | `stats/latest.json` |
| Cadencia | Listas + `latest.json` cada 2 h (`0 */2 * * *`); `history.json` diario (`50 23 * * *`) | `update.yml`, `stats.yml` |
| Rate limits | No documentados; `raw.githubusercontent.com` es host estático. Polling recomendado cada 2 h | `README` |

**Consecuencias:**
- El histórico es **una sola serie** (IPv4 cubiertas, **inbound + outbound combinado**), con **huecos**: 86 registros en 91 días de calendario; faltan 2026-10-13, -18, -26, -27 y 2026-11-11. No hay desglose por fuente en el tiempo.
- Top fuentes solo instantáneo, desde `latest.json`.
- `blacklist_refresh_hours = 2` coincide con la cadencia upstream; no sirve de nada un valor menor (§7.2).
- El carácter comercial del uso lo determina el producto, no el plan de hosting (`AGENTS.md §11.3`: decisión del propietario, registrada en ADR-0027). **NC y SA son obligaciones distintas**: ver §5.2.

## 14. Riesgos y contingencias

| Riesgo | Mitigación |
|---|---|
| Tamaño de `inbound.txt` (~4 M IPs): el parseo puede tardar | timeout 60 s ya configurado; medir en el nodo; el refresco corre en tarea separada, no en la ruta de captura |
| Repo upstream desactualizado si solo se descarga al arrancar | Fase 2 |
| **Licencia CC BY-NC-SA 4.0 (NC + SA)** | **Gate §5 antes de la Fase 3**; recomendación A+B (no persistir contenido upstream) |
| Lookup O(n) sobre ~4 M de entradas | índice radix o intervalos ordenados por familia + test de rendimiento con el feed real (`raw_total` 8.536.158, `unique_pre_collapse` 4.039.511) |
| Refresco concurrente con detección | canal mpsc (§7.1); sin lock en la ruta caliente |
| Upstream cambia la forma de `latest.json` y el dashboard muestra ceros | Zod con campos requeridos; estado explícito "fuente no disponible" (§4.2.4) |
| `/api/blocklist-stats` sin límite permite gastar egress desde la demo pública | rate limit + caché de servidor (§4.2.2) |
| Token de device filtrado permite leer/envenenar la blacklist | rutas separadas: CRUD con cookie, agente con Bearer solo-lectura-del-propio-device (§8.6.4) |
| Backend caído vacía la blacklist del nodo | cache local + regla "un fallo nunca reduce protección" (§8.6.7) |
| Tabla nueva sin retención ni aviso legal | §8.2, gate en criterios 6 y 10 |
| Migración en producción (N3) | rama de Neon, `--dry-run`, ledger `sc_schema_migrations`, reversión documentada |
| El ETag nuevo no está probado en el repo (no hay precedente) | `client.rs` solo tiene POST: cubrir 200/304/timeout/401 en tests |

## 15. Plan de release v0.1.16

**Nivel:** N2 (tag/push) + N3 (verificación de artefacto).
**Nota de numeración:** hoy `Cargo.toml` está en **0.1.15** y `package.json` en **0.1.14** (§1.1). La Fase 0 alinea a 0.1.15; el bump de release va de 0.1.15 → **0.1.16** en los dos archivos.

### 15.1 Corte mínimo publicable (decisión B-01)

**Decisión:** el release v0.1.16 se etiqueta con el **núcleo publicable de la Fase 0** y no espera a las Fases 1–4. Motivo: lo que ya está escrito en el árbol (`main.rs`, `sc-config`, `blocklist-stats`, la card) tiene defectos que no deben llegar a producción; lo que aún no existe (DB, CRUD, histórico) puede esperar a un release posterior.

**Entra en el corte (bloqueante para el tag):**

| Ítem | Qué cierra | Por qué bloquea |
|---|---|---|
| §4.2 + §4.3 | Los 6 defectos de `blocklist-stats/route.ts` y sus tests | Hoy expone el error crudo, no tiene rate limit ni timeout, y muestra ceros falsos |
| §4.7 | Parseo tolerante, cache atómico, estado observable y test del camino de blacklist del agente | Hoy una descarga corrupta contamina el cache y aborta el arranque |
| §4.4 | `web/package.json` 0.1.14 → 0.1.15 | El gate de versiones no lo detecta; el release debe salir alineado |
| §4.5 | Gates en verde, con conteos | Condición de `AGENTS.md §7.1` |
| Commits | Los 6 `M` y los 2 `??` de producto | Nada se publica si no está en el repo (`AGENTS.md §7.1`) |
| §4.1 | Decidir `OverviewView.tsx`: la card se queda **solo** si §4.2 está hecho | Hoy monta un widget sobre una ruta no versionada |

**No entra (va en releases posteriores):**

| Ítem | Release |
|---|---|
| §4.6 (`.gitignore` de `.claude/`, `.tools/`, `design_draft.md`) | Higiene; no corre en producción. Puede ir como commit aparte, pero no bloquea el tag |
| Fase L (ADR-0027) | ✅ Cerrada 2026-12-09 (opción A+B); solo bloquea releases que persistan datos derivados (Fase 1+) |
| Fases 1–4 | v0.1.17 o posterior, cada una con su gate |

**Regla:** si cualquiera de los ítems del corte falla, no hay tag. No se recorta dentro de un ítem: o está, o el release se detiene.

Pasos (`AGENTS.md §7.5`):
1. Completar el núcleo publicable de la Fase 0 (§15.1). Las Fases 1–4 no bloquean este release.
2. Bump en `agent/Cargo.toml` (workspace) **y** `web/package.json` + `product-facts.ts` + `releases.ts` + `README.md` + `changelog.md`.
3. Un commit por fase (N1), luego el commit de release.
4. `pwsh scripts/check-doc-versions.ps1 -Version 0.1.16` **antes** del tag (no solo en `release.yml`, que hoy es el único lugar donde corre).
5. "dale tag v0.1.16" → tag, push, CI.
6. Descargar los assets **publicados**, verificar SHA contra `SHA256SUMS.txt`.
7. `scripts/verify-agent.ps1` sobre el ZIP publicado (no sobre el local).
8. Notas de release con los avisos de terceros de lo que **sí** se publica (Fase 0). La licencia de datos (ADR-0027) se anuncia en el release que incluya persistencia derivada, no en este.

**Bloqueado hasta:** "dale tag v0.1.16" explícito. **No se reemplazan assets publicados** (`AGENTS.md §7.5`).

## 16. Verificación (comandos exactos)

```bash
# Rust
cd agent && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test --workspace

# Gate pasivo (afecta al plan: el agente gana egress nuevo)
bash scripts/verify-passive.sh

# Web
cd web && pnpm typecheck && pnpm lint && pnpm test && pnpm build

# Contratos
bash scripts/verify-contracts.sh

# Migraciones
node scripts/check-migrations-journal.mjs
node scripts/apply-migrations.mjs --dry-run

# Versiones
pwsh scripts/check-doc-versions.ps1

# Secretos (solo nombres/conteos — AGENTS.md §5.2)
grep -hoE '^[A-Za-z_][A-Za-z0-9_]*=' web/.env.local | tr -d '='

# Árbol
git status --short
```

## 17. Documentación que debe moverse con este plan

| Archivo | Cuándo | Qué |
|---|---|---|
| `docs/adr/0027-licencia-datos-bitwire.md` | Fase L | decisión de licencia (nuevo; el 0026 existe) |
| `docs/legal/THIRD_PARTY_NOTICES.md` §2 | Fase L | CC BY-NC-SA 4.0, junto al precedente MaxMind de `:17` |
| `docs/reference/detection-rules.md` | Fase 1 o 2 | `:9` dice "destino en blacklist local" sin mencionar CIDR ni allowlist; la semántica de `blacklist_hit` cambió con `a6728e7` |
| `docs/README.md` | con el commit de este plan | `:19` y `:89` describen `plans/` como "Backlog único de Etapa 2"; ya son 2 archivos (`AGENTS.md §13.6`) |
| `docs/plans/etapa-2-backlog.md` | al cerrar cada fase | `:4-5` declara ser "la única lista de lo diferido" |
| `docs/reference/api-contracts.md` o `docs/contracts/` | Fase 3 | el endpoint de lectura del agente |
| `web/app/(marketing)/legal/privacy/page.tsx` | Fase 3 | la tabla nueva con su plazo (§8.2) |
| `docs/release/changelog.md` | release | entradas Added/Fixed por fase |

## 18. Fuera de alcance

- Refresco de la blacklist gestionada en tiempo real desde el agente (solo en el sync).
- Gráficos avanzados más allá de los de §9.1.
- Multi-tenant, macOS, móvil (`AGENTS.md §11`).
- Reemplazo de assets publicados.
- Refactor de la duplicación `HealthMetric` → `api-types.ts` (se propone, commit aparte, `AGENTS.md §13.1`).
- Los tres gates nuevos de §10.

## 19. Registro de ejecución (`v0.1.16`, 2026-12-12)

Las cuatro fases y la fase L entraron en la release `v0.1.16`. Commits que las implementan,
en orden:

| Fase | Commits | Estado |
|---|---|---|
| L — ADR-0027 | `0dca823` | Cerrada el 2026-12-09 con la opción A+B (solo entradas manuales). |
| 0 — Consolidar | `a6728e7`, `b587a99`, `2c888a8`, `3338cac` | Cerrada: código sin rastrear consolidado, tarjeta validada, versión alineada. |
| 1 — `blacklist_entries` | `dd6ceb9` | Cerrada: columna en `agent_health`, contrato y UI. |
| 2 — Refresco periódico | `b587a99`, `479dcee`, `8ec4f04`, `1775a48` | Cerrada: canal mpsc, cache atómico, `last_error` se limpia al éxito. |
| 3 — Blacklist gestionada | `07e642f`, `e6e4dfc` | Cerrada: CRUD admin, endpoint del agente, poda de 90 días. |
| 4 — Dashboard de estadísticas | `806be4a`, `e404679`, `43e433a` | Cerrada: `/api/blocklist-stats` y `/api/blocklist-history` con contrato de error único. |

### Desviaciones respecto del plan

- **Rendimiento del `lookup` (§14):** el índice CIDR no entró en `v0.1.16`; `lookup` recorría
  las 4,05 M de entradas para toda IP sin coincidencia exacta. Corregido después del release
  con un índice `(familia, prefijo, red)` y tests de precedencia (pendiente de publicar).
- **Errores del cache (§4.7):** la escritura del cache ignoraba los fallos de `write`/`rename`;
  ahora devuelve `Result`, se reporta en `/status` y hay test del fallo.
- **Cache en el CWD (§4.7):** el default `./blacklist.cache.txt` sigue siendo relativo al
  directorio de trabajo; se mitiga con `blacklist.cache*` en `.gitignore` y queda anotado como
  deuda en `docs/runbooks/configure-blacklist.md`.
- **Script de configuración (§17):** `scripts/configure-blacklist.ps1` se endureció
  (`-DryRun`, validación de URL y rangos, backup, UTF-8 sin BOM) y se documentó en
  `docs/runbooks/configure-blacklist.md`.

### Decisiones que siguen abiertas

- **B-01 (unidad de entrega):** las Fases 0–4 se publicaron juntas en `v0.1.16`; no hay
  decisión escrita del propietario, solo el hecho consumado.
- **M-24 (duplicación con el watchlist de Etapa 2):** sin resolver. La blacklist gestionada y
  el watchlist siguen siendo dos mecanismos separados.

---

## PARADA

Este documento es planificación (N0). No autoriza editar código, commitear, pushear, migrar ni desplegar. Cada fase lleva su nivel en el encabezado y requiere un "dale" explícito en el mensaje actual que nombre la acción.

**Orden de autorización sugerido:** Fase 0 (N1) → Fase L (N1 para redactar el ADR; la decisión es del propietario) → Fase 1 (N1 + N3 para la migración) → Fase 2 (N1 + N3 para desplegar) → Fase 3 (N1 + N3) → Fase 4 (N1) → release (N2 + N3).
