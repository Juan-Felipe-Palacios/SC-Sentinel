# Plan de release v0.1.18 — SC-Sentinel

- **Autor:** SC-Sentinel Agent (revisión asistida para el propietario)
- **Aprobador:** propietario (pendiente; el borrador no autoriza ejecución)
- **Fecha:** 2026-12-14 (actualizado 2026-12-15)
- **Estado:** borrador 5.0, no aprobado, no publicado
- **Alcance:** programa de once mejoras, todas incluidas en v0.1.18. La ejecución se ordena en trece fases internas (0–12). No se planifican releases v0.1.19 ni v0.1.20; una corrección posterior se publica como versión nueva.
- **Modelo de entrega:** merge continuo a `main` con `FEATURE_*` apagadas por defecto y migraciones aditivas. `main` despliega producción; cada fase llega solo con su gate en verde. No hay rama larga de release.
- **Base:** `main` en `902aff0`, con cinco commits locales de la auditoría v0.1.16 sin publicar. El tag anotado `v0.1.17` apunta a `d42b1de`; `4a61e62` es el commit posterior que registró el ledger.
- **Relación con versiones anteriores:** este documento es independiente. El texto v1.0 que se recibió no está versionado en el árbol y no se usa como fuente de verdad. No se afirma que lo reemplace ni se citan sus secciones como evidencia.

## Índice

- [Resumen](#resumen)
- [Problema de producto](#problema-de-producto)
- [Objetivos](#objetivos)
- [No objetivos](#no-objetivos)
- [Escala de esfuerzo y riesgo](#escala-de-esfuerzo-y-riesgo)
- [Inventario del programa](#inventario-del-programa)
- [Estado de partida](#estado-de-partida)
- [Registro de supersesión](#registro-de-supersesión)
- [Technical Plan](#technical-plan)
  - [Fase 0 — Línea base y reparación de gates](#fase-0--línea-base-y-reparación-de-gates)
  - [Fase 1 — RBAC admin/operator](#fase-1--rbac-adminoperator)
  - [Fase 2 — Export PDF](#fase-2--export-pdf)
  - [Fase 3 — Teams y Slack simultáneos](#fase-3--teams-y-slack-simultáneos)
  - [Fase 4 — Tendencias diarias](#fase-4--tendencias-diarias)
  - [Fase 5 — Multi-dispositivo](#fase-5--multi-dispositivo)
  - [Fase 6 — SIEM](#fase-6--siem)
  - [Fase 7 — Auto-update](#fase-7--auto-update)
  - [Fase 8 — Alertas configurables](#fase-8--alertas-configurables)
  - [Fase 9 — Perfil de retención](#fase-9--perfil-de-retención)
  - [Fase 10 — ML de anomalías](#fase-10--ml-de-anomalías)
  - [Fase 11 — OpenAPI](#fase-11--openapi)
  - [Fase 12 — Release v0.1.18](#fase-12--release-v0118)
- [Gobierno del programa](#gobierno-del-programa)
- [PARADA](#parada)

## Resumen

Este plan convierte las once mejoras del programa en una release única, v0.1.18, con fases internas y gates. Cada fase declara alcance, archivos, contrato, migración, pruebas, gate, costo y rollback. Las decisiones de arquitectura ya fueron tomadas por el propietario y se registran con IDs propios `PD-01`…`PD-15`, separados de los `D1`…`D12` del roadmap. La restricción de presupuesto `PD-16` (reducir el consumo base de Neon antes de abrir la fase 1) se registra en `docs/roadmap.md` §1.1; `review-v0.1.18-2026-12-14/phase0_report.md` documenta la acción y la medición, y condiciona el inicio de la fase 1.

El plan no autoriza ejecución. Publicar, tocar Neon o modificar el servicio requiere las autorizaciones N2, N3 o N4 de `AGENTS.md` §3.

## Problema de producto

El dashboard actual no distingue permisos por rol, no exporta PDF, no entrega alertas a Teams, no conserva tendencias más allá de los 7 días de `flow_windows`, no permite operar varios dispositivos desde una vista agregada, no exporta a un SIEM, no actualiza el agente desde un manifiesto, no tiene reglas de alerta configurables, no modela retención por perfil, no interpreta anomalías con un LLM y no publica un contrato OpenAPI. Cada mejora responde a una de esas ausencias; ninguna se justifica solo por tecnología.

El texto v1.0 recibido no está versionado y no se usa como evidencia; las correcciones de este borrador se verifican contra el árbol. Este plan separa el programa del cierre de release, corrige los datos con evidencia del árbol y registra las decisiones antes de implementar.

### Verificaciones del árbol

| Hecho verificado | Estado en el árbol | Evidencia |
|---|---|---|
| Retención de `flow_windows` | 7 días | `web/lib/cleanup/retention.ts:38` |
| Rutas de devices | `GET /api/devices` y `POST /api/devices/enroll` ya existen | `web/app/api/devices/route.ts`, `web/app/api/devices/enroll/route.ts` |
| Rol de operador | Existe la sesión de operador, pero sin permisos diferenciados | `web/lib/auth/session.ts`, migración `0014_operator-accounts.sql` |
| Gate de versión web | Revisa `product-facts.ts`, `releases.ts` y `web/package.json` | `scripts/check-doc-versions.ps1:140-165` |
| Snapshot | Incluye `top_hosts`, `top_ports`, `top_countries`, `alerts`, `health` y opcionales `top_asns` y `ot`; no incluye totales reales de bytes/paquetes | `docs/contracts/window-snapshot.v1.schema.json:8`, `web/lib/schemas/ingest.ts:291-299` |
| Disponibilidad del plan original | No está versionado; se recibió como texto | `git ls-files docs/plans` |
| Cierre de v0.1.16 | Es el cierre de v0.1.16, en `plan-blacklist-bitwire.md` §15.1 | [`docs/plans/plan-blacklist-bitwire.md`](plan-blacklist-bitwire.md) |

## Objetivos

1. Publicar las once mejoras en v0.1.18, con fases internas y un gate por fase.
2. Mantener las verificaciones del árbol y no reintroducir datos incorrectos.
3. Mantener compatibilidad web→agente: la web tolera los campos nuevos antes de que el agente los envíe.
4. Medir el costo de cada fase que agregue tablas, índices o cómputo diario.
5. Dejar cada decisión registrada con su fecha, su alternativa y su consecuencia.
6. No publicar datos clase C ni abrir red privada sin una decisión explícita.

## No objetivos

- No se decide PWA: queda fuera del programa. Si se quiere, entra como mejora 12 y se planifica aparte.
- No hay multi-tenant, macOS, móvil ni exportación de PCAP.
- No hay cobro ni integración con un proveedor de pagos.
- No se firma el binario del agente en esta release; el modelo de confianza es una URL estable del manifiesto por HTTPS y un SHA256 del ZIP publicado en ese manifiesto; no hay firma offline.
- No se comprometen fechas por fase. La secuencia es interna y puede paralelizarse donde no haya dependencia.
- No se reabren las decisiones tomadas. Cualquier cambio se registra como decisión nueva.

## Escala de esfuerzo y riesgo

- **Esfuerzo:** `S` = 1–2 archivos, sin migración ni cambio de contrato, pruebas unitarias. `M` = 3–5 archivos, sin migración o migración aditiva simple, contrato opcional, pruebas unitarias/integración. `L` = 6–10 archivos o migración aditiva, cambio de contrato con compatibilidad, pruebas de integración y rollback documentado. `XL` = más de 10 archivos o migración de datos, contrato público, pruebas end-to-end, rollback por fases y ventana de verificación.
- **Riesgo:** `Bajo` = sin exposición externa ni datos nuevos, reversible en un paso. `Medio` = cambia lógica de seguridad o datos, o requiere migración con rollback probado. `Alto` = afecta acceso, entrega externa, auto-update o retención, con prueba en entorno aislado y aprobación del propietario.

## Inventario del programa

| # | Mejora | Esfuerzo | Riesgo | Fase | Métrica de éxito |
|---|---|---|---|---|---|
| 1 | Alertas configurables | XL | Alto | 8 | Una regla nueva se evalúa en el siguiente ciclo de sync (≤15 min con el valor por defecto del agente; en producción el intervalo se configura por entorno y la línea base de costo usa 3600 s) y genera una alerta sin duplicados por ventana; ≥95 % de las reglas evaluadas en el ciclo. |
| 2 | Export PDF | S | Bajo | 2 | PDF válido para overview y alerts; `hosts+pdf` devuelve 400 por clase C; 100 % de los exports registrados con bytes y filas. |
| 3 | SIEM | L | Medio | 6 | Evento entregado por HTTPS en la siguiente corrida del drenaje y por syslog en el siguiente poll/sync del agente, con la cadencia configurada (60 min en la línea base); cola sin pérdida en reinicio; medido con reloj de prueba. |
| 4 | Auto-update | XL | Alto | 7 | Actualización opt-in verificada por SHA256 en ≤5 min desde la consulta del manifiesto; rollback probado en ≤2 min en una máquina de prueba. |
| 5 | Multi-dispositivo | L | Alto | 5 | Selector y vista agregada para 2–20 devices; 21 devuelve 400; guest aislado. |
| 6 | OpenAPI | M | Bajo | 11 | 100 % de las rutas públicas incluidas o excluidas con motivo; el test falla si falta una. |
| 7 | RBAC | M | Medio | 1 | 100 % de la matriz 401/403 correcta; 0 rutas admin accesibles a operator. |
| 8 | Tendencias | M | Medio | 4 | Serie diaria de 90 días; dos rollups seguidos dan el mismo resultado; totales reales cuando el agente los envía. |
| 9 | Slack/Teams | S | Bajo | 3 | Alerta entregada a ambos canales en ≤5 min con reloj de prueba; un canal caído no bloquea al otro. |
| 10 | ML de anomalías | XL | Alto | 10 | 100 % de los candidatos con señales citadas; un LLM sin presupuesto o timeout no bloquea la alerta determinista. |
| 11 | Planes | L | Alto | 9 | Valores válidos aplicados en la limpieza y el export; un valor inválido falla el arranque; sin cobro. |

Todas las fases pertenecen a v0.1.18. La tabla no compromete fechas; la secuencia puede paralelizarse donde no hay dependencia.

## Estado de partida

### Medición propia (2026-12-14) — comandos ejecutados

| Hecho | Valor | Cómo se obtuvo |
|---|---|---|
| Versión del agente | `0.1.17` | `agent/Cargo.toml` |
| Versión web | `0.1.17` | `web/package.json` |
| Next.js | `15.5.28` | `web/package.json` |
| React | `19.3.1` | `web/package.json` |
| Zod | `^4.6.7` | `web/package.json` |
| Migraciones | `0000`–`0024` (25 archivos) | `web/lib/db/migrations/` |
| Retención de `flow_windows` | 7 días | `web/lib/cleanup/retention.ts:38` |

### Datos heredados, no re-medidos

Los conteos de tests y los límites de Neon Free y Vercel Hobby son datos heredados, no re-medidos en esta revisión:

| Hecho heredado | Valor | Origen |
|---|---|---|
| Tests web | 99 archivos, 651 tests | última ejecución de `pnpm test` registrada; no re-ejecutado |
| Tests Rust | 443 pasan, 1 ignorado | última ejecución de `cargo test --workspace` registrada; no re-ejecutado |
| Límites de Neon Free y Vercel Hobby | citados en el roadmap y el plan blacklist | no verificados en fuente oficial para este documento; la fase 0 los verifica con URL y fecha |

La fase 0 vuelve a medir los tests y actualiza esta tabla. Hasta entonces los datos heredados son supuestos, no mediciones.

## Registro de supersesión

El spec v1 [`docs/superpowers/specs/SC-Sentinel-Spec-Completo-2026-11-03.md`](../superpowers/specs/SC-Sentinel-Spec-Completo-2026-11-03.md) §21 y [`docs/adr/0007-single-device-v1.md`](../adr/0007-single-device-v1.md) excluyen multi-dispositivo, PDF, SIEM y API pública, y fijan una única cookie admin sin RBAC. Este programa las incorpora; la exclusión no se ignora: se registra con consumidor y ADR. Sin consumidor nombrado, la mejora queda detrás de una bandera y no se publica como API abierta.

| Mejora | Exclusión v1 | Consumidor que la habilita | ADR |
|---|---|---|---|
| RBAC `admin`/`operator` | §21, ADR-0007 (cookie admin única, sin RBAC) | Propietario con cuentas admin/operator | ADR-0029 |
| Multi-dispositivo | §21, ADR-0007 (un solo device) | Propietario con 2–20 devices propios | ADR-0034 |
| Export PDF | §21 | Operador que entrega un informe a un tercero | ADR-0038 |
| SIEM | §21 | Destino SIEM concreto del propietario | ADR-0036 |
| API pública / OpenAPI | §21 | Consumidor externo identificado; sin él, solo YAML y ruta admin | ADR-0033 |

ADR-0028 es el marco de supersesión; ADR-0029 cubre RBAC; ADR-0030 alertas por canal y device; ADR-0031 totales reales; ADR-0032 retención de tendencias; ADR-0033 OpenAPI y visor; ADR-0034 multi-dispositivo; ADR-0035 auto-update; ADR-0036 SIEM; ADR-0037 motor de alertas; ADR-0038 planes, ML y PDF. El último ADR existente es 0027. Cada ADR cita la exclusión, el consumidor y el rollback.

### Modelo de entrega y banderas

- **Merge continuo:** cada fase se mergea a `main` solo con su gate en verde, sus migraciones aditivas y su bandera apagada. No se abre una rama larga de release.
- **Banderas:** `FEATURE_RBAC`, `FEATURE_PDF`, `FEATURE_TEAMS`, `FEATURE_TRENDS`, `FEATURE_MULTIDEVICE`, `FEATURE_SIEM`, `FEATURE_AUTO_UPDATE`, `FEATURE_ALERT_RULES`, `FEATURE_PLANS`, `FEATURE_ML` y `FEATURE_OPENAPI`. Default apagado (`0`); se activan por entorno con valor `1` después de verificar la fase. La Fase 0 crea `web/lib/config/flags.ts` con `isFeatureEnabled(name, env = process.env): boolean`: solo `'1'` activa, `'0'` o ausente apaga y cualquier otro valor falla con error de configuración; los route handlers protegidos responden 404 con la bandera apagada y la navegación/UI oculta sus enlaces. Las banderas son de la web; el agente usa su configuración propia cuando aplique (`auto_update.enabled`). Un cambio de bandera no reescribe datos.
- **Migraciones:** aditivas y compatibles con la versión anterior, con la excepción explícita de `0026` (Fase 3): al cambiar la PK de `security_alert_state` a `(event_type, device_id)` el código vigente con `ON CONFLICT (event_type)` falla, por lo que después de aplicarla no se despliega una web anterior a la Fase 3. El rollback de la Fase 3 es la web de la Fase 3 con `FEATURE_TEAMS` apagada y forward-fix. La web tolerante se despliega antes que el agente. Un rollback desactiva la bandera y despliega la versión anterior; no borra columnas ni tablas.
- **Commits locales:** antes del primer merge se inventarian y publican los cinco commits de la auditoría v0.1.16, o se declara por qué no se publican. No se mezclan con las fases.
- **Tag:** el tag se crea al final, cuando todas las banderas necesarias estén activas y verificadas. No se mueve ni se reemplazan assets publicados.
- **Convención de archivos:** en las listas `Archivos`, `(nuevo)` significa crear; los no marcados existen y se modifican; no hay borrados en la release. Los tests nuevos llevan `(nuevo)`; los existentes se marcan `(existente)` o se listan sin marca cuando se amplían.

## Technical Plan

### Principios y restricciones

1. **Una release, fases internas.** Las once mejoras se publican en v0.1.18; cada fase tiene un gate y no se abre la siguiente con la anterior en rojo.
2. **Aditivo primero.** Migraciones aditivas, campos nuevos opcionales y contratos compatibles. Un cambio que rompe compatibilidad necesita ADR y una release propia.
3. **Web antes que agente.** Si una fase toca contrato, primero se despliega la web que tolera el campo nuevo y después el agente que lo envía.
4. **Nada de datos clase C.** Tendencias, PDF, Teams, SIEM y OpenAPI trabajan con agregados clase A/B. No se agregan IP, host, MAC, payloads ni valores de registros.
5. **Toda tabla nueva entra en retención y en `/legal/privacy` en el mismo cambio.**
6. **Costo medido.** Las fases que agregan tablas, índices o cómputo diario se prueban en una rama de Neon y se mide CU-horas y storage antes y después.
7. **Reversión documentada.** Cada fase indica cómo volver atrás sin borrar datos de producción. Un `DROP` en producción requiere N4.

### Secuencia de implementación

| Fase | Objetivo | Depende de | Gate | Costo estimado |
|---|---|---|---|---|
| 0 | Línea base, gates y límites oficiales | — | Gates base en verde y límites con URL/fecha | Sin infraestructura |
| 1 | RBAC `admin`/`operator` | 0 | 401/403 en la matriz; migración en rama Neon | Una columna; sin tabla nueva |
| 2 | Export PDF | 1 | PDF válido, tope y log real | CPU/memoria por PDF; medir |
| 3 | Teams y Slack simultáneos | 0 | Dos canales, dedup por canal, SSRF | Una tabla; sin cómputo diario |
| 4 | Tendencias diarias | 1 | Rollup idempotente y retención 90 días | Tabla + rollup diario; medir CU-horas |
| 5 | Multi-dispositivo | 1, 3, 4 | Selector, agregación y aislamiento guest | 0026 compartida con fase 3; consultas agregadas |
| 6 | SIEM | 5 | HTTPS y syslog, cola y reintentos | Cola + storage; medir |
| 7 | Auto-update | 0 | Manifiesto, SHA256, backup y rollback | Manifiesto estático; sin cómputo |
| 8 | Alertas configurables | 1, 3, 4 | Regla nueva evaluada sin duplicados | Dos tablas; evaluación por ventana |
| 9 | Planes | 0 | Retención configurada por variables y aplicada por device | Variables de entorno; sin tabla |
| 10 | ML de anomalías | 4, 8 | Candidato con señales y LLM acotado | Tabla + SQLite local; medir |
| 11 | OpenAPI | 1–10 | Toda ruta pública documentada | Sin DB; build |
| 12 | Release v0.1.18 | 0–11 | Gates, migraciones, assets y producción | Release |

Los costos son estimaciones relativas, no horas comprometidas; las horas por fase se detallan en el presupuesto de gobierno con supuestos explícitos. La fase 0 fija el presupuesto con los límites oficiales; la fase 12 lo compara con la medición final.

### Fase 0 — Línea base y reparación de gates

**Objetivo:** medir el estado real, registrar los límites con URL/fecha y disponer del mecanismo transversal de banderas antes de tocar código.

**Cambios:**

- **Ya aplicados y versionados en Fase 0 (publicada, `08d14b3`):** `scripts/check-doc-versions.ps1` ya compara `web/package.json` (líneas 156-165), además de `product-facts.ts` y `releases.ts`; `docs/roadmap.md` §1.1 ya registra `PD-01`…`PD-16`; `docs/README.md` ya indexa este plan. No se reaplican; se verifican en el gate.
- **ADR del programa:** crear los once ADR (`docs/adr/0028`…`0038`) con el mapeo PD→ADR de la tabla 4.1 y registrarlos en `docs/roadmap.md` §1.1 antes de encender cualquier fase.
- **Creado y versionado en Fase 0 (`5cb3469`):** `web/lib/config/flags.ts` con `isFeatureEnabled(name: FeatureFlag, env = process.env): boolean`, lista tipada de las once banderas `FEATURE_*` y guardia para route handlers (bandera apagada = 404 y UI/nav oculta enlaces), junto con `web/lib/config/__tests__/flags.test.ts`. Solo `'1'` activa; `'0'` o ausente apaga; cualquier otro valor falla con error de configuración. Un cambio de bandera no reescribe datos. El agente solo usa banderas equivalentes cuando aplique (`auto_update.enabled` en Fase 7).
- `docs/README.md`: indexar los runbooks nuevos cuando existan (Fase 12).

**Datos y migración:** ninguna; el cambio es documental, de script y de helper local.

**Mediciones:**

1. Ejecutar y registrar: `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`; `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`; `scripts/verify-contracts.sh`.
2. Verificar migraciones desde la raíz: `node scripts/check-migrations-journal.mjs`, `node scripts/verify-migration-ledger.mjs`, `node scripts/verify-migrations.mjs`.
3. Límites oficiales verificados el 2026-12-15: Neon Free (`https://neon.com/pricing`, actualizado 2026-12-14) = 100 CU-horas/proyecto/mes, 1 GB de storage por proyecto (20 GB por cuenta), 5 GB de egress público y scale-to-zero a los 5 min; al agotar CU-horas o egress el compute se suspende hasta el próximo ciclo. Vercel Hobby (`https://vercel.com/pricing`) = $0, 4 h de Fluid Active CPU/mes, 1M invocaciones, 100 GB de Fast Data Transfer, 1 GB de Blob, 200 CPU-min de CI y cron incluido; es no comercial. La licencia de cada dependencia nueva se verifica antes de instalar.
4. Medir la base Neon: CU-horas del mes, storage y tamaño. No se leen secretos. Medir Vercel con el CSV/captura del propietario si el CLI no expone agregados sin `VERCEL_TOKEN`. La medición de 24 h completas tras la acción 5 ya se hizo (2026-12-16) y PD-17 aprobó el presupuesto; la remedición de 7 días posteriores a R-2 queda pendiente hasta la ventana completa 2026-12-17 ~04:17 UTC → 2026-12-24 04:17 UTC (PD-16).
5. Confirmar que el árbol no tiene trabajo ajeno sin versionar antes de cada commit.

**Archivos:** `scripts/check-doc-versions.ps1`, `docs/roadmap.md`, `docs/README.md`, `web/lib/config/flags.ts` `(nuevo)`, `web/lib/config/__tests__/flags.test.ts` `(nuevo)`, `docs/adr/0028-supersesion-alcance-v1.md` `(nuevo)`, `docs/adr/0029-rbac-admin-operator.md` `(nuevo)`, `docs/adr/0030-alertas-por-canal-y-device.md` `(nuevo)`, `docs/adr/0031-totales-reales.md` `(nuevo)`, `docs/adr/0032-retencion-tendencias.md` `(nuevo)`, `docs/adr/0033-openapi-y-visor.md` `(nuevo)`, `docs/adr/0034-multi-dispositivo.md` `(nuevo)`, `docs/adr/0035-auto-update.md` `(nuevo)`, `docs/adr/0036-siem.md` `(nuevo)`, `docs/adr/0037-motor-de-alertas.md` `(nuevo)`, `docs/adr/0038-planes-ml-pdf.md` `(nuevo)`.

**Contrato:** ninguno.

**Pruebas:** el script de versiones detecta un desfase simulado en `web/package.json` con la cobertura real; `isFeatureEnabled` acepta `'1'`/`'0'`/ausente y rechaza otro valor; los gates base quedan registrados; los once ADR existen, están enlazados desde `docs/README.md` y documentan el mapeo PD→ADR.

**Gate:** `cargo fmt --all --check`; `cargo clippy --workspace --all-targets -- -D warnings`; `cargo test --workspace`; `pnpm typecheck`; `pnpm lint`; `pnpm test`; `pnpm build`; `scripts/verify-contracts.sh`; `node scripts/check-migrations-journal.mjs`; `node scripts/verify-migration-ledger.mjs`; `node scripts/verify-migrations.mjs`; `pwsh -File scripts/check-doc-versions.ps1` con un desfase simulado en `web/package.json`; `pnpm test -- web/lib/config`; verificar la existencia y el índice de los once ADR (si falta uno, la Fase 0 no cierra). Salida esperada: todo en verde, el desfase se detecta, la cobertura de versión real (140-165) se verifica, los once ADR existen y los límites quedan con URL/fecha. Si falla, no se abre la fase 1.

**Costo:** sin infraestructura nueva.

**Rollback:** `git revert` del cambio de script y del roadmap y retirar el helper de banderas; no toca datos.

### Fase 1 — RBAC `admin`/`operator`

**Objetivo:** que el rol de la cuenta determine qué puede hacer, con revocación en el siguiente request.

**Cambios:** implementar RBAC `admin`/`operator` con lectura del rol desde `operators.role` en cada petición, migración `0025`, contrato de sesión, matriz de rutas y UI.

**Datos y migración:** `web/lib/db/migrations/0025_operators_role.sql`:

1. Agregar `role text` a `operators`.
2. Relleno inicial: `admin` para los operadores existentes (PD-02); las cuentas nuevas usan `operator`.
3. `SET NOT NULL`, `SET DEFAULT 'operator'` y `CHECK (role IN ('admin','operator'))`.
4. Actualizar `schema.ts` con `role: text('role').default('operator').notNull()`.

**Contrato de sesión:** `type SessionAccess = 'admin' | 'operator'`. `SessionPrincipal` agrega `access?: SessionAccess`; el token incluye el claim `access` con ese valor. `ResolvedAuth` pasa a `{ role: 'admin' | 'operator'; principal: SessionPrincipal } | { role: 'guest'; guest: GuestSession }`. La autorización no usa el claim: `authorize(request: NextRequest, options: { requiredRole?: SessionAccess; allowGuest?: boolean } = {}): Promise<Authorization>` lee `operators.role` por `sub` en cada request y mantiene el retorno `{ ok: true, auth } | { ok: false; response }`. Token viejo sin `access`: se resuelve por la fila; si la fila no existe, 401. `sub === 'admin'` (token legacy) se trata como `admin` con `operatorId: null`. Sin credencial: 401; rol insuficiente: 403. `ADMIN_SECRET` se mantiene como acceso de emergencia sin identidad de operador (`operatorId: null`); cada uso se registra mediante `web/lib/auth/audit.ts` (nuevo) con `recordAdminSecretUse({ route, method, outcome, at })`, que emite un log estructurado JSON `{ event: 'admin_secret_used', actor: 'admin_secret', route, method, outcome: 'allowed' | 'denied', at }` (nunca el valor del secreto; sin tabla nueva) y el procedimiento de rotación queda documentado en `docs/runbooks/secret-rotation.md`. El guest queda acotado al device demo definido por `SC_GUEST_DEVICE_ID` (id de un device activo); si la variable falta, o el device no existe o está revocado, el guest recibe 404 y no accede a datos. No se acepta otro device para guest. Con `FEATURE_RBAC` apagada (default), `authorize` conserva el comportamiento actual y no restringe a operator; con la bandera activa aplica la matriz. Las rutas nuevas de la fase devuelven 404 con la bandera apagada.

**Rutas:** admin-only: `/api/blacklist` POST, `/api/blacklist/[id]` DELETE, `/api/operators`, `/api/devices` sin `fields`, `/api/devices/enroll`, `/api/devices/[id]`, `/api/devices/[id]/rotate`, `/api/trust`, `/api/trust/[id]/rotate`, `/api/trust/access`, `/api/openapi` y `/docs/api`. Operator: `/api/query`, `/api/export`, `/api/export/stats`, `/api/chat`, `/api/chat/history`, `/api/alerts/[id]`, `/api/ai/analyze`, `/api/blacklist` GET, `/api/blocklist-history`, `/api/blocklist-stats` y `/api/devices?fields=id,name`. `/api/trends` entra en esta matriz en la Fase 4, cuando se crea `web/app/api/trends/route.ts`; hasta entonces queda fuera del gate de Fase 1. Guest: solo demo y su device en query/export. `/api/devices/[id]/blacklist` usa `authenticateDeviceToken` y queda fuera del RBAC de sesión; no se le aplica `authorize`. Toda ruta nueva se agrega a esta lista en su fase.

**Rutas excluidas del RBAC de sesión:** fuente única `docs/api/openapi.yaml` → `x-sc-internal-routes` (definida en Fase 11). Esta tabla es vista informativa de los valores iniciales y no se edita por separado; toda ruta nueva se agrega solo a esa extensión en su fase.

| Ruta | Política | Motivo |
|---|---|---|
| `/api/auth/login` | Pública con rate limit; valida operador o `ADMIN_SECRET` | Inicio de sesión |
| `/api/auth/logout` | Pública; limpia cookie | Cierre de sesión |
| `/api/auth/guest-login` | Pública con rate limit | Emite cookie guest |
| `/api/csp-report` | Pública con rate limit | Reporte CSP del navegador |
| `/api/ingest` | Bearer de device (`authenticateDeviceToken`) | Tráfico del agente |
| `/api/devices/[id]/blacklist` | Bearer de device (`authenticateDeviceToken`) | Descarga de blacklist por el agente |
| `/api/ai/cron` | `CRON_SECRET` (`x-cron-secret` o Bearer) | Cron externo |
| `/api/cron/cleanup` | `CRON_SECRET` (`x-cron-secret` o Bearer) | Limpieza programada |

Estas rutas no reciben `requiredRole` de sesión y sus pruebas de autenticación existentes deben seguir en verde.

**Matriz de permisos (PD-04):**

| Grupo | Guest | Operator | Admin |
|---|---|---|---|
| `/api/query`, `/api/export`, `/api/chat`, `/api/blocklist-*` lectura, `/api/devices/[id]/ot-assets` lectura | Solo demo | Sí | Sí |
| `/api/alerts/[id]` (ack, resolve, notas) | No | Sí | Sí |
| `/api/operators` y asignación de alertas | No | No | Sí |
| `/api/devices/*` (listar, enrolar, rotar, borrar; no incluye la ruta device-token `/api/devices/[id]/blacklist`) | No | No | Sí |
| `/api/trust/*`, configuración y mutaciones de blacklist | No | No | Sí |
| `/api/export/stats`, `/api/ai/analyze`, `/api/chat/history` | No | Sí | Sí |

**UI:** el operador ve el badge “Operador”; no ve gestión de dispositivos, trust, operadores ni configuración (los enlaces se ocultan con la bandera activa). `AlertsView` separa `canManageAlerts` de `canAssign`; el operador reconoce, resuelve y comenta.

**Archivos:** `web/lib/db/migrations/0025_operators_role.sql` (nuevo), `web/lib/db/schema.ts`, `web/lib/auth/session.ts`, `web/lib/auth/admin.ts`, `web/lib/auth/resolve.ts`, `web/lib/auth/dashboard.ts`, `web/lib/auth/audit.ts` (nuevo), `web/lib/export/log.ts`, `web/app/(dashboard)/layout.tsx`, `web/components/dashboard/Sidebar.tsx`, `web/components/dashboard/Topbar.tsx`, `web/components/dashboard/AlertsView.tsx`, `web/lib/query/operators.ts`, los route handlers de la matriz: `web/app/api/operators/route.ts`, `devices/route.ts`, `devices/enroll/route.ts`, `devices/[id]/route.ts`, `devices/[id]/rotate/route.ts`, `devices/[id]/ot-assets/route.ts`, `trust/route.ts`, `trust/[id]/rotate/route.ts`, `trust/access/route.ts`, `blacklist/route.ts`, `blacklist/[id]/route.ts`, `query/route.ts`, `export/route.ts`, `export/stats/route.ts`, `chat/route.ts`, `chat/history/route.ts`, `chat/history/[id]/route.ts`, `alerts/[id]/route.ts`, `ai/analyze/route.ts`, `blocklist-history/route.ts`, `blocklist-stats/route.ts` (todos bajo `web/app/api/`); tests `web/lib/auth/__tests__/resolve.test.ts` (existente) y `web/app/api/__tests__/rbac.test.ts` (nuevo).

**Pruebas:** matriz 401/403/200 por ruta; token viejo sin `access`; cambio de rol en la base surte efecto en el siguiente request; uso de `ADMIN_SECRET` genera log estructurado `admin_secret_used` sin exponer el secreto; login de operador; ruta admin-only con operator; layout sin controles admin-only; `logExport` acepta `role: 'operator'`; token de device obtiene 200 en `/api/devices/[id]/blacklist` y la ruta no llama `authorize`; `FEATURE_RBAC` apagada conserva comportamiento actual y con la bandera activa las rutas nuevas/devuelven lo definido; guest con `SC_GUEST_DEVICE_ID` válido ve solo ese device; sin variable o con device revocado recibe 404.

**Gate:** `pnpm typecheck`; `pnpm lint`; `pnpm test -- web/lib/auth web/app/api`; `pnpm build`; `node scripts/check-migrations-journal.mjs` desde la raíz del repo; en rama Neon `node scripts/apply-migrations.mjs` desde la raíz del repo. Salida esperada: 0 errores y la matriz 401/403/200 completa para las rutas de esta fase; `/api/trends` se verifica en la Fase 4. Si falla, no se mergea.

**Costo:** una columna; sin tabla nueva.

**Rollback:** la columna y el claim son aditivos; la web anterior ignora `access`. Apagar `FEATURE_RBAC` restaura el comportamiento actual; el `DROP COLUMN` solo se ejecuta si se revierte el código y con N4.

### Fase 2 — Export PDF

**Objetivo:** agregar `format=pdf` sin duplicar consultas ni romper CSV/XLSX.

**Cambios:** `web/lib/schemas/export.ts` acepta `pdf`; `web/app/api/export/route.ts` agrega la rama; `web/lib/export/pdf.ts` expone `renderPdf(input: { title: string; columns: Array<{ key: string; label: string; width: number; align?: 'left' | 'right' }>; rows: Array<Record<string, string | number>>; generatedAt: Date }): Promise<Uint8Array>`; `web/lib/export/log.ts` incluye el formato `pdf` (`role: 'operator'` se agrega en Fase 1); la UI agrega la opción. Biblioteca: `pdf-lib@1.17.1` (MIT, JS puro, sin binarios nativos); se verifica `license` y `engines` en el paquete instalado antes del merge. Criterio de aborto: si la licencia no es permisiva (MIT, Apache-2.0 o BSD) o los `engines` no cubren la versión de Node del proyecto, la fase se detiene y se devuelve al propietario; no se instala `pdf-lib`. Diseño: A4 horizontal, márgenes 36 pt, Helvetica 9/12 pt, encabezado con título y fecha UTC, pie “página N de M”, 30 filas por página. Columnas exactas: `overview` = periodo (`period.start`–`period.end` UTC), `bytes_in`, `bytes_out`, `packets_in`, `packets_out`, `hosts_count`, `alerts_count`, mapeadas desde `OverviewResult`; `alerts` = `created_at`, `severity`, `rule_id`, `title`, `status` (sin host/IP/MAC/device_id). Para `status`, ampliar `AlertExportItem` y el SELECT de `queryAlertsExport` en `web/lib/query/export.ts` (y `web/lib/query/alerts.ts` si corresponde); no existe ni se usa `event_type`. `metric=hosts` con `format=pdf` responde 400: el PDF no exporta nombres de host. Nombre: `sc-sentinel-<metric>-<YYYYMMDD-HHmm>.pdf`. Con `FEATURE_PDF` apagada, `format=pdf` responde 404 y la opción de UI no se muestra.

**Datos y migración:** ninguna; `export_logs` no cambia de esquema.

**Límites:** 2 000 filas para PDF y 10 000 para tabular, con constantes separadas y 413 con mensaje. `maxDuration` se fija con el límite real de Vercel verificado en fase 0.

**Archivos:** `web/lib/schemas/export.ts`, `web/app/api/export/route.ts`, `web/lib/export/pdf.ts` (nuevo), `web/lib/export/log.ts`, `web/lib/query/export.ts`, `web/lib/query/alerts.ts`, `web/components/dashboard/ExportBar.tsx`, `web/app/(marketing)/legal/privacy/page.tsx`; tests `web/lib/export/__tests__/pdf.test.ts` (nuevo) y `web/app/api/export/__tests__/route.test.ts` (nuevo).

**Contrato:** el formato es aditivo y `export_logs` no cambia de esquema.

**Pruebas:** `Content-Type: application/pdf`, magic bytes `%PDF-`, 413 por tope, `logExport` con bytes/filas reales, guest solo su device, CSV/XLSX sin regresión, `hosts+pdf` = 400, ausencia de host/IP/MAC y de `event_type`/`device_id` en el PDF, columnas exactas de overview y alerts, `FEATURE_PDF` apagada responde 404.

**Gate:** `pnpm typecheck`; `pnpm lint`; `pnpm test -- web/lib/export web/app/api/export`; `pnpm build`; descarga real de overview y alerts en preview con `curl -I` y `file` (magic bytes). Salida esperada: 200, `application/pdf`, `%PDF-`, sin campos prohibidos. Si falla, no se mergea.

**Costo:** CPU y memoria por PDF; medir duración y memoria en preview.

**Rollback:** quitar la rama y la opción de UI; el formato es aditivo.

### Fase 3 — Teams y Slack simultáneos

**Objetivo:** entregar la misma alerta a Slack y Teams, con dedup por canal y sin bloquear un canal por el otro.

**Cambios:** entregar la misma alerta a Slack y Teams con dedup por canal; migración `0026` para `device_id` y `channels`; ampliar webhook, API de alertas y UI para el estado por canal.

**Configuración:** `SECURITY_ALERT_WEBHOOK_URL` y `SECURITY_ALERT_TEAMS_WEBHOOK_URL`; al menos una. `SECURITY_ALERT_CHANNEL` es opcional (`auto|slack|discord|teams|generic`); `auto` autodetecta el formato por host de cada URL (comportamiento actual); `slack`, `discord` o `generic` fuerza el formateador indicado solo para URLs cuyo host no sea reconocido o como override explícito; las URLs de Teams reciben siempre Adaptive Card independientemente del valor. Las URLs son secretos y no se imprimen. Con `FEATURE_TEAMS` apagada, se conserva el canal único y el formato actuales, usando el estado ya compatible con `(event_type, device_id)` y `device_id='global'`; no se vuelve a la web anterior a la Fase 3.

**Datos y migración:** no se crea `security_alert_deliveries`. `0026_alert_devices_and_channels.sql` ejecuta, en este orden:

1. `ALTER TABLE security_alert_state ADD COLUMN device_id text NOT NULL DEFAULT 'global';`
2. `ALTER TABLE security_alert_state ADD COLUMN channels jsonb NOT NULL DEFAULT '{}'::jsonb;`
3. `ALTER TABLE security_alert_state DROP CONSTRAINT security_alert_state_pkey;`
4. `ALTER TABLE security_alert_state ADD CONSTRAINT security_alert_state_pkey PRIMARY KEY (event_type, device_id);`
5. `ALTER TABLE alerts ADD COLUMN device_id text NOT NULL DEFAULT 'global';`
6. `CREATE INDEX alerts_device_created_idx ON alerts (device_id, created_at DESC);`

Relleno inicial: las filas existentes quedan en `device_id='global'`; no se inventa el device de origen. `device_id` de los eventos de ingest/seguridad se toma de `authenticatedDeviceId` en `/api/ingest`; para eventos de nube sin device se usa `'global'`. Se extienden `deliverSecurityAlert`, `saveSecurityAlertState`, `readSecurityAlertState`, `resolveSecurityIncident` y sus deps con `deviceId: string` y `ON CONFLICT (event_type, device_id)`; el `INSERT INTO alerts` de `web/lib/ingest/persist.ts` incluye `device_id` del device de la ventana. `channels` guarda `{"slack":{"status":"sent|failed","attempts":0,"last_error":null,"last_sent_at":"ISO-8601"},"teams":{...}}`; la ausencia de una clave significa “no entregado”. No hay `channel` nulo ni PK con NULL. Retención 90 días, la existente, y entrada en `/legal/privacy`.

**Archivos:** `web/lib/db/migrations/0026_alert_devices_and_channels.sql` (nuevo), `web/lib/db/schema.ts`, `web/lib/alerts/security-webhook.ts`, `web/lib/alerts/after-security.ts`, `web/lib/alerts/__tests__/security-webhook.test.ts`, `web/lib/ingest/persist.ts`, `web/app/api/ingest/route.ts`, `web/app/api/alerts/[id]/route.ts`, `web/app/api/trust/access/route.ts`, `web/app/api/auth/login/route.ts` y `web/app/api/auth/guest-login/route.ts` (si disparan eventos de seguridad), `web/lib/query/alerts.ts`, `web/app/(marketing)/legal/privacy/page.tsx`.

**Entrega:** Adaptive Card para Teams con este JSON exacto: `{"type":"message","attachments":[{"contentType":"application/vnd.microsoft.card.adaptive","content":{"$schema":"https://adaptivecards.io/schemas/adaptive-card.json","type":"AdaptiveCard","version":"1.4","body":[{"type":"TextBlock","weight":"Bolder","text":"<título>"},{"type":"FactSet","facts":[{"title":"Tipo","value":"<type>"},{"title":"Severidad","value":"<severity>"},{"title":"Detalle","value":"<text>"},{"title":"Enviado","value":"<sent_at>"}]}]}}]}`; truncar los textos antes de serializar para mantener ≤4 KB de JSON válido, y registrar la URL y fecha de verificación de la documentación oficial en el ADR-0030. ADR-0030 fija además que `device_id` es un identificador interno de control (no clase C) y no se incluye en payloads de alertas ni SIEM; los payloads solo llevan tipo, severidad, detalle y ventana. Recorte a 4 KB por canal manteniendo JSON válido. Se reutilizan `isAllowedWebhookUrl`, `resolvesToPublicAddress`, timeout y reintentos 1/2/4 s. Un fallo de Teams no impide Slack ni la alerta local.

**Contrato:** el estado por canal se guarda en `security_alert_state.channels` (aditivo) y la clave es `(event_type, device_id)`; `/api/alerts/[id]` y la consulta exponen el estado por canal sin cambiar el payload de la alerta ni los endpoints.

**Pruebas:** dos canales, estado por canal, canal caído, recorte, campos prohibidos (device, IP, host, MAC), SSRF, reintentos, retención, migración desde la PK anterior, cada valor del enum `SECURITY_ALERT_CHANNEL` y JSON de Teamsparseable, origen de `device_id` y `ON CONFLICT (event_type, device_id)` contra el esquema `0026`, `FEATURE_TEAMS` apagada conserva canal único.

**Gate:** `pnpm test -- web/lib/alerts web/app/api/alerts`; `pnpm typecheck`; `pnpm lint`; `node scripts/check-migrations-journal.mjs` desde la raíz del repo; en rama Neon `node scripts/apply-migrations.mjs` desde la raíz del repo; prueba manual contra webhooks de prueba del propietario. Salida esperada: migración aplicada, dos canales con estado independiente, cero URL en logs, 0 fallos. Si falla, no se mergea.

**Costo:** una migración de esquema; sin cómputo diario.

**Rollback:** la `0026` es una excepción de compatibilidad hacia atrás: tras aplicarla no se despliega una web anterior a la Fase 3 (su `ON CONFLICT (event_type)` falla con la PK compuesta). El rollback es la web de la Fase 3 con `FEATURE_TEAMS` apagada y forward-fix; la retención limpia el estado.

### Fase 4 — Tendencias diarias

**Objetivo:** conservar una serie diaria de tráfico y alertas más allá de los 7 días de `flow_windows`.

**Cambios:** agregar `totals` opcional al contrato y al agente; crear `0027_daily_trends.sql`, el rollup diario, `GET /api/trends` y la página `/trends`.

**Contrato (PD-06):** el snapshot v1 agrega `totals` opcional, sin crear v2. Esquema exacto: `"totals": { "type": "object", "additionalProperties": false, "required": ["bytes_in", "bytes_out", "packets"], "properties": { "bytes_in": { "type": "integer", "minimum": 0 }, "bytes_out": { "type": "integer", "minimum": 0 }, "packets": { "type": "integer", "minimum": 0 } } }`; unidades: bytes y paquetes, sobre todos los flujos de la ventana. Se agrega `totals` a `properties` del esquema raíz (que sigue con `additionalProperties: false`), a Zod `WindowSnapshotSchema` en `web/lib/schemas/ingest.ts`, a `sc-aggregate`, `sc-sync` y `sc-agent`. No se agregan columnas a `flow_windows`: el rollup lee `snapshot_json->'totals'`; las ventanas sin `totals` quedan incompletas y se marcan como tales. Ladera `FEATURE_TRENDS` apagada, `/api/trends` responde 404, la página y el enlace se ocultan y el rollup no escribe; el esquema sigue aceptando `totals` opcional.

**Compatibilidad:** se despliega primero la web con el esquema que acepta `totals` y se mantiene; después el agente. Rollback: primero el agente (deja de enviar `totals`), después la web. Ejemplos en `docs/contracts/examples/snapshot-with-totals.json` y `snapshot-without-totals.json`; `scripts/validate-contracts.js` y `scripts/test-contracts-zod.mjs` se actualizan con las rutas/entradas para aceptar ambos contratos. No se vuelve a la web anterior con `additionalProperties: false` y el agente nuevo. Ante un rechazo de la web, el agente conserva el lote en el spool y lo reintenta sin descartar ventanas; la política exacta se verifica en `agent/crates/sc-agent/src/main.rs` antes de la fase y el runbook de release documenta la comprobación previa al rollback.

**Datos y migración:** `0027_daily_trends.sql` crea:

```sql
CREATE TABLE daily_trends (
  device_id text NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
  day date NOT NULL,
  bytes_in bigint NOT NULL DEFAULT 0,
  bytes_out bigint NOT NULL DEFAULT 0,
  packets bigint NOT NULL DEFAULT 0,
  hosts_observed integer NOT NULL DEFAULT 0,
  windows_count integer NOT NULL DEFAULT 0,
  alerts_critical integer NOT NULL DEFAULT 0,
  alerts_high integer NOT NULL DEFAULT 0,
  alerts_medium integer NOT NULL DEFAULT 0,
  alerts_low integer NOT NULL DEFAULT 0,
  totals_complete boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, day)
);
```

No guarda nombres de host, IP, MAC ni payload. `ON DELETE RESTRICT`: borrar un device con tendencias exige decisión explícita; la baja de un device actualiza `deleteDevice` en la Fase 5 para eliminar también `daily_trends` en el mismo CTE y no destruir 90 días en silencio fuera de esa ruta. Retención 90 días (PD-07) y entrada en `/legal/privacy`.

**Rollup:** `rollupDailyTrends` recalcula los 7 días UTC completos antes de `runRetentionCleanup`, con:

```sql
INSERT INTO daily_trends (device_id, day, bytes_in, bytes_out, packets, hosts_observed, windows_count, totals_complete)
SELECT device_id,
       (start_at AT TIME ZONE 'UTC')::date,
       COALESCE(sum((snapshot_json->'totals'->>'bytes_in')::bigint), 0),
       COALESCE(sum((snapshot_json->'totals'->>'bytes_out')::bigint), 0),
       COALESCE(sum((snapshot_json->'totals'->>'packets')::bigint), 0),
       COALESCE(sum(jsonb_array_length(snapshot_json->'top_hosts')), 0),
       count(*),
       bool_and(snapshot_json ? 'totals')
FROM flow_windows
WHERE start_at >= date_trunc('day', now() AT TIME ZONE 'UTC') - interval '7 days'
GROUP BY 1, 2
ON CONFLICT (device_id, day) DO UPDATE SET
  bytes_in = EXCLUDED.bytes_in, bytes_out = EXCLUDED.bytes_out,
  packets = EXCLUDED.packets, hosts_observed = EXCLUDED.hosts_observed,
  windows_count = EXCLUDED.windows_count, totals_complete = EXCLUDED.totals_complete,
  updated_at = now();
```

El rollup ejecuta además, en la misma transacción, el upsert separado de alertas por severidad (sin pisar las columnas de tráfico) y cubre días con alertas sin ventanas:

```sql
INSERT INTO daily_trends (device_id, day, alerts_critical, alerts_high, alerts_medium, alerts_low)
SELECT fw.device_id, (fw.start_at AT TIME ZONE 'UTC')::date,
       count(*) FILTER (WHERE a.severity = 'critical'),
       count(*) FILTER (WHERE a.severity = 'high'),
       count(*) FILTER (WHERE a.severity = 'medium'),
       count(*) FILTER (WHERE a.severity = 'low')
FROM alerts a JOIN flow_windows fw ON fw.window_id = a.window_id
WHERE fw.start_at >= date_trunc('day', now() AT TIME ZONE 'UTC') - interval '7 days'
GROUP BY 1, 2
ON CONFLICT (device_id, day) DO UPDATE SET
  alerts_critical = EXCLUDED.alerts_critical, alerts_high = EXCLUDED.alerts_high,
  alerts_medium = EXCLUDED.alerts_medium, alerts_low = EXCLUDED.alerts_low,
  updated_at = now();
```

Los datos tardíos solo se recuperan si la ventana sigue dentro de los 7 días; si el cron falla más de 7 días, el día queda incompleto y la UI muestra “sin datos”, no ceros.

**API y UI:** `GET /api/trends` con query Zod: `range` enum `30d|90d` obligatorio (default documentado `30d`), `device_id` opcional string 1–64. Responde 400 si `range` o `device_id` es inválido/inexistente, 403 a guest que pida device ajeno, 200 al guest solo con su device demo. Se agrega a la matriz RBAC de Fase 1 como lectura de Operator (y guest solo con su device demo); se agrega también a `x-sc-internal-routes`/`paths` en Fase 11. Respuesta Zod `{ range: '30d'|'90d', metric_source: 'totals'|'hosts_observed'|'mixed', totals_complete: boolean, days: Array<{ day: string YYYY-MM-DD, device_id?: string, bytes_in: number, bytes_out: number, packets: number, hosts_observed: number, alerts: { critical: number, high: number, medium: number, low: number }, totals_complete: boolean }>, totals: { bytes_in: number, bytes_out: number, packets: number, hosts_observed: number, alerts: { critical: number, high: number, medium: number, low: number } } }`; los días sin datos se omiten y la UI muestra “sin datos”. Schema Zod en `web/lib/schemas/trends.ts` (nuevo), page `/trends` con recharts, aviso de datos parciales y estado vacío; con `FEATURE_TRENDS` apagada, ruta 404, página/enlace ocultos y rollup sin escribir.

**Archivos:** `docs/contracts/window-snapshot.v1.schema.json`, `docs/contracts/examples/snapshot-with-totals.json` (nuevo), `docs/contracts/examples/snapshot-without-totals.json` (nuevo), `scripts/validate-contracts.js`, `scripts/test-contracts-zod.mjs`, `web/lib/schemas/ingest.ts`, `web/lib/schemas/trends.ts` (nuevo), `agent/crates/sc-aggregate/src/window.rs`, `agent/crates/sc-aggregate/src/snapshot.rs`, `agent/crates/sc-aggregate/src/accumulator.rs`, `agent/crates/sc-aggregate/src/lib.rs`, `agent/crates/sc-sync/src/envelope.rs`, `agent/crates/sc-agent/src/main.rs`, `web/lib/db/migrations/0027_daily_trends.sql` (nuevo), `web/lib/db/schema.ts`, `web/lib/cleanup/rollup.ts` (nuevo), `web/lib/cleanup/retention.ts`, `web/app/api/cron/cleanup/route.ts`, `web/lib/query/trends.ts` (nuevo), `web/app/api/trends/route.ts` (nuevo), `web/app/(dashboard)/trends/page.tsx` (nuevo), `web/app/(marketing)/legal/privacy/page.tsx`; tests `web/lib/cleanup/__tests__/rollup.test.ts` (nuevo) y `web/app/api/trends/__tests__/route.test.ts` (nuevo).

**Pruebas:** límites UTC, upsert idempotente, datos tardíos, días sin datos, día solo-alertas, retención, guest, contrato viejo/nuevo, rollback web→agente, 401/403/200 de `/api/trends` en la matriz RBAC (incluida aquí), `FEATURE_TRENDS` apagada.

**Gate:** `cargo fmt --all --check`; `cargo clippy --workspace --all-targets -- -D warnings`; `cargo test --workspace`; `scripts/verify-contracts.sh`; `pnpm typecheck`; `pnpm lint`; `pnpm test -- web/lib/cleanup web/app/api/trends web/lib/schemas`; `pnpm build`; `node scripts/check-migrations-journal.mjs` desde la raíz del repo; en rama Neon `node scripts/apply-migrations.mjs` desde la raíz del repo; `EXPLAIN (ANALYZE, BUFFERS)` del rollup. Salida esperada: contrato acepta ambos ejemplos, rollup dos veces da el mismo resultado, 0 errores. Si falla, no se mergea.

**Costo:** tabla + rollup diario; medir storage y CU-horas.

**Rollback:** dejar de invocar el rollup y desplegar la versión anterior, que ignora la tabla nueva `daily_trends`; la tabla queda aditiva y su `DROP TABLE` solo se ejecuta con N4.

### Fase 5 — Multi-dispositivo

**Objetivo:** operar varios devices de un solo propietario, sin multi-tenant.

**Cambios:** `resolveDeviceScope(principal: SessionPrincipal, requestedDeviceId?: string): Promise<{ deviceIds: string[]; aggregate: boolean }>` en `web/lib/query/device.ts`. Device activo = `status <> 'revoked'`. Admin/operator: si `requestedDeviceId` existe y es activo, devuelve `[id]` y `aggregate=false`; si no se pasa `requestedDeviceId` y hay ≤20 activos, devuelve todos ordenados por `name` y `aggregate=true`; si no se pasa `requestedDeviceId` y hay >20 activos, lanza `DeviceScopeLimitError` (400) sin devolver parciales; si `requestedDeviceId` no existe o está revocado, devuelve 404. Guest no usa esta función: sigue con `resolveDeviceId` y su device demo. `GET /api/devices?fields=id,name` responde `{ devices: [{ id, name }] }`, orden `name ASC`; si hay >20 activos devuelve 400; `fields` distinto de `id,name` es 400; `GET /api/devices` sin `fields` sigue admin-only. Las vistas agregadas suman bytes/paquetes/alertas por device y día; el selector muestra id y nombre, nunca IP/MAC. Con `FEATURE_MULTIDEVICE` apagada, la ruta multi-device y el selector quedan ocultos y las rutas conservan el scope de un solo device.

**Contrato:** `GET /api/devices?fields=id,name` devuelve `{ devices: [{ id, name }] }` en orden `name ASC`; >20 activos sin selección → 400; `fields` inválido → 400. Los agregados exponen `deviceIds` y `aggregate`; guest conserva su scope demo y no usa `resolveDeviceScope`.

**Datos y migración:** no hay `accounts` ni `account_id`. La migración `0026` es la de la fase 3: agrega `device_id NOT NULL DEFAULT 'global'` a `alerts` y `security_alert_state`; el dedup es `(event_type, device_id)`, con el estado por canal dentro de `channels jsonb`. La baja de un device conserva `deleteDevice` y sus auditorías; `web/lib/query/devices.ts` agrega en el mismo CTE `deleted_daily_trends AS (DELETE FROM daily_trends WHERE device_id = ${deviceId})` y, si Fases 8/10 crean tablas hijas con FK RESTRICT, sus borrados correspondientes, antes de borrar `devices`; la baja explícita elimina también tendencias/estado derivados y no destruye 90 días en silencio fuera de esa ruta.

**Archivos:** `web/lib/query/device.ts`, `web/lib/query/devices.ts`, `web/app/api/devices/route.ts`, `web/lib/query/overview.ts`, `web/lib/query/alerts.ts`, `web/lib/query/trends.ts`, `web/components/dashboard/device-selector.tsx` (nuevo), `web/app/(dashboard)/layout.tsx`; tests `web/lib/query/__tests__/device-scope.test.ts` (nuevo) y `web/app/api/devices/__tests__/route.test.ts` (nuevo).

**Pruebas:** selector, agregación de 2 y 20 devices, 21 devices sin selección = 400, device inexistente/revocado = 404, guest aislado, device borrado elimina `daily_trends` y conserva auditorías, alertas por device, límite 20, `FEATURE_MULTIDEVICE` apagada.

**Gate:** `pnpm typecheck`; `pnpm lint`; `pnpm test -- web/lib/query web/app/api/devices`; `pnpm build`; prueba manual con dos devices de prueba. Salida esperada: 2 devices suman, 21 devuelven 400, guest no ve otro device, 0 errores. Si falla, no se mergea.

**Costo:** la migración `0026` es la misma de la fase 3; no hay una migración nueva en esta fase; consultas agregadas sobre índices existentes.

**Rollback:** desplegar la versión anterior compatible (no anterior a la Fase 3 tras aplicar `0026`); las columnas aditivas no rompen. El selector se oculta si la ruta no está disponible o la bandera está apagada.

### Fase 6 — SIEM

**Objetivo:** exportar eventos de seguridad a un SIEM por HTTPS y, solo si la fase 0 verifica receptor y salida, por syslog TCP/TLS, con cola y reintentos.

**Cambios:** crear `0028_siem_outbox.sql`, el worker `web/lib/siem/outbox.ts`, el formato de eventos, el drenaje HTTPS en el cron de limpieza, endpoints internos de poll/ack autenticados por token de device para syslog, productores de eventos y el envío syslog desde el agente (`siem.rs`).

**Diseño cerrado:** worker `web/lib/siem/outbox.ts` con `enqueueSiemEvent(tx, event)` y `drainSiemOutbox({ limit = 50 })`. `SIEM_TRANSPORT` define el transporte (`https` por defecto; `syslog` solo si el nodo y la fase 0 verifican receptor). El drenaje HTTPS corre en `/api/cron/cleanup` invocado por el cron externo cada 60 min (la línea base PD-16); el cron de Vercel diario no es el disparador de SLA. El poll syslog sigue el intervalo de sync configurado del agente; no se añade cron minutal ni se promete ≤5 min. El mapeo es fijo: `alert.created` → `{ type, severity, event_type, count, window_start }`; `alert.resolved` → `{ type, severity, event_type, resolved_at }`; `trust.denied` → `{ type, reason, occurred_at }`; `ingest.rejected` → `{ type, reason, status, occurred_at }`. El payload es clase B: sin `device_id`, IP, host, MAC ni nombres (el `device_id` interno de la cola no sale del payload). Productores exactos: `web/lib/ingest/persist.ts` encola `alert.created` (en la misma transacción, con `device_id` de la ventana); la ruta/servicio de alertas (`web/app/api/alerts/[id]/route.ts` o `web/lib/query/alerts.ts`) encola `alert.resolved`; la ruta de acceso denegado de trust encola `trust.denied`; `web/app/api/ingest/route.ts` encola `ingest.rejected` con el device autenticado. Para syslog, `device_id` identifica el device que recoge el evento; si un evento de nube no tiene device de origen, se usa `SIEM_SYSLOG_TARGET_DEVICE_ID` (un único device en v0.1.18) y, si no está configurado, no se encola a syslog y se registra el evento omitido sin afectar la alerta local. HTTPS usa `POST SIEM_WEBHOOK_URL`, `Content-Type: application/json`, timeout 5 s y sin redirecciones. Syslog solo lo envía el agente: `GET /api/ingest/siem/poll` devuelve hasta 50 eventos pendientes propios `{events:[{id,event_type,payload}]}` y marca `delivered_at`; `POST /api/ingest/siem/ack` recibe `{results:[{id,status:'sent'|'failed',error?}]}` y actualiza `attempts`, `next_attempt_at` o `status='dead'` tras 5 intentos. Ambos endpoints se autentican con el mismo Bearer de device que `/api/ingest`, con rate limit, sin exponer clase C y excluidos de la API pública/OpenAPI. Syslog usa RFC 5424 `<PRI>1 TIMESTAMP host sc-sentinel - EVENT - JSON`, TLS verificado y `SIEM_ALLOW_PRIVATE=1` aplicado solo en el nodo. La cola `siem_outbox` tiene tope de 10 000 filas y 50 MB (ADR-0036). Al alcanzar el tope, `enqueueSiemEvent` aplica backpressure: no encola nuevos eventos, deja aviso operativo y no bloquea la alerta local ni el webhook; los eventos `dead` se purgan por la retención de 7 días.

**Datos y migración:** `siem_outbox` en `0028`, con `id bigserial PRIMARY KEY`, `event_type text NOT NULL`, `payload jsonb NOT NULL`, `device_id text NULL` (interno, fuera del payload, sin FK o `ON DELETE SET NULL`), `transport text NOT NULL CHECK (transport IN ('https','syslog'))`, `status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','dead'))`, `attempts integer NOT NULL DEFAULT 0`, `next_attempt_at timestamptz NOT NULL DEFAULT now()`, `last_error text`, `delivered_at timestamptz NULL`, `created_at timestamptz NOT NULL DEFAULT now()`; índice `(status, next_attempt_at)` e índice `(device_id, status, next_attempt_at)`. Retención 7 días y entrada en `/legal/privacy`.

**Configuración:** `SIEM_WEBHOOK_URL` para HTTPS público. `SIEM_TRANSPORT` (`https`/`syslog`) y `SIEM_SYSLOG_TARGET_DEVICE_ID` solo si aplica syslog. La web no abre destinos privados; el envío a red privada lo hace el agente con `SIEM_SYSLOG_HOST`, `SIEM_SYSLOG_PORT` y `SIEM_SYSLOG_TLS`, y solo con `SIEM_ALLOW_PRIVATE=1` aplicado en el nodo. Sin esa variable, se bloquea loopback, privadas y link-local. La excepción `SIEM_ALLOW_PRIVATE=1` se limita al nodo, se documenta en el ADR-0036 y requiere revisión explícita del propietario antes de usarse. Los secretos van en entorno, nunca en el repo ni en logs.

**Archivos:** `web/lib/db/migrations/0028_siem_outbox.sql` (nuevo), `web/lib/db/schema.ts`, `web/lib/siem/outbox.ts` (nuevo), `web/lib/siem/format.ts` (nuevo), `web/app/api/cron/cleanup/route.ts`, `web/app/api/ingest/siem/poll/route.ts` (nuevo), `web/app/api/ingest/siem/ack/route.ts` (nuevo), `web/lib/ingest/persist.ts`, `web/app/api/ingest/route.ts`, `web/app/api/alerts/[id]/route.ts`, `web/lib/query/alerts.ts`, la ruta de trust que dispare `trust.denied`, `web/lib/cleanup/retention.ts`, `web/app/(marketing)/legal/privacy/page.tsx`, `agent/crates/sc-agent/src/siem.rs` (nuevo), `agent/crates/sc-agent/src/main.rs`, `agent/crates/sc-config/src/lib.rs`; tests `web/lib/siem/__tests__/outbox.test.ts` (nuevo), `web/lib/siem/__tests__/format.test.ts` (nuevo), tests de poll/ack (nuevos) y `agent/crates/sc-agent/tests/siem.rs` (nuevo).

**Contrato:** los eventos de `siem_outbox` usan el mapeo fijo de `event_type` → payload clase B (sin `device_id`, IP, host, MAC ni nombres); `transport` es `https` o `syslog`; poll/ack son internos y se autentican como `/api/ingest`.

**Pruebas:** HTTPS, syslog TCP, syslog TLS, allowlist, red privada bloqueada/permitida, reintentos, dead-letter, retención, cola tras reinicio, payload sin clase C, recorte a 4 KB, cola llena y backpressure, cada productor, poll/ack y exclusión de API pública.

**Gate:** `pnpm typecheck`; `pnpm lint`; `pnpm test -- web/lib/siem web/app/api/cron web/app/api/ingest`; `pnpm build`; `node scripts/check-migrations-journal.mjs` desde la raíz del repo; `node scripts/apply-migrations.mjs` en rama Neon desde la raíz del repo; `cargo fmt --all --check`; `cargo clippy --workspace --all-targets -- -D warnings`; `cargo test -p sc-agent siem`. Salida esperada: cola drenada sin duplicados, dead-letter tras 5 intentos, 0 errores y ningún destino real sin autorización. Si falla, no se mergea.

**Costo:** cola + reintentos; medir storage y ejecuciones del cron externo cada 60 min.

**Rollback:** desactivar el transporte y vaciar la cola pendiente con N4; la tabla se limpia por retención. No se borra la cola con eventos pendientes sin N4.

### Fase 7 — Auto-update

**Objetivo:** actualizar el agente desde un manifiesto HTTPS, con verificación de integridad y rollback.

**Cambios:** agregar `auto-update.json` al workflow de release, implementar `update.rs` en el agente y reutilizar `deploy-agent-service.ps1` y `verify-agent.ps1`.

**ADR:** ADR-0035 documenta el límite: una URL estable del manifiesto y un SHA256 del mismo origen no protegen contra un origen comprometido; la firma offline queda fuera (PD-10).

**Diseño cerrado:** `AUTO_UPDATE_MANIFEST_URL` por defecto es `https://github.com/Juan-Felipe-Palacios/SC-Sentinel/releases/latest/download/auto-update.json`; el workflow `.github/workflows/release.yml` publica `auto-update.json` como asset de la release (URL estable). Esquema exacto de `auto-update.json`: `{ "version": "x.y.z" (semver), "url": "https://..." (ZIP del release), "sha256": "^[0-9a-f]{64}$", "size": integer >= 1, "published_at": "RFC3339" }`; el workflow calcula `sha256` y `size` del ZIP antes de publicar. El agente consulta cada 24 h y solo aplica si `auto_update.enabled=true` (TOML `[auto_update] enabled = false` por defecto en `sc-config`; overrides de entorno `AUTO_UPDATE_ENABLED` y `AUTO_UPDATE_MANIFEST_URL`; sin otro secreto). Si el manifiesto falta, no es válido o su versión no es mayor que la instalada, el agente no actualiza, registra `auto_update_skipped` con el motivo y continúa; no reintenta en el mismo ciclo. Descarga a `C:\ProgramData\SC-Sentinel\updates\<version>\agent.zip` (ACL SYSTEM + Administradores, sin herencia), verifica `size` y SHA256, ejecuta `verify-agent.ps1 -ZipPath <zip>` y, si todo pasa, escribe `update-request.json` y lanza `scripts/apply-agent-update.ps1` (nuevo, empaquetado por `package-release.ps1` e instalado en `C:\Program Files\SC-Sentinel\tools\`) como tarea one-shot SYSTEM/Administradores con nombre `SC-Sentinel-Agent-Update-<version>`: `schtasks.exe /Create /TN <nombre> /TR "powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"C:\Program Files\SC-Sentinel\tools\apply-agent-update.ps1\" -Service SC-Sentinel-Agent" /SC ONCE /ST <hora UTC inmediata> /RU SYSTEM /RL HIGHEST /F` y luego `schtasks.exe /Run /TN <nombre>`. El helper detiene el servicio (`sc.exe stop SC-Sentinel-Agent`, espera `STOPPED`), respalda el binario actual en `C:\ProgramData\SC-Sentinel\backup\sc-sentinel-agent.exe.bak` + `.bak.sha256` (convención oficial, reutilizando/delegando en `deploy-agent-service.ps1`), reemplaza, arranca (`sc.exe start SC-Sentinel-Agent`), hace health check a `GET /status` (`capture_status`, `packets_seen` creciente, timeout acotado) y, si falla, restaura el `.bak`, arranca y registra el fallo; escribe `C:\ProgramData\SC-Sentinel\logs\update-result.json` con `exit_code`, `rolled_back` y `version`. El agente espera ese resultado (timeout 5 min, lectura por intervalo) y luego ejecuta `schtasks.exe /Delete /TN <nombre> /F` aunque haya rollback/fallo; no queda tarea programada. Prohibido `%TEMP%`; rutas y ACL documentadas.

**Datos y migración:** no hay migración. El manifiesto se publica como asset estable de la release.

**Contrato:** `auto-update.json` con `version`, `url`, `sha256`, `size`, `published_at`; URL estable por HTTPS; el agente solo aplica si `auto_update.enabled=true` y el SHA/tamaño coinciden.

**Archivos:** `agent/crates/sc-agent/src/update.rs` (nuevo), `agent/crates/sc-agent/src/main.rs`, `agent/crates/sc-config/src/lib.rs`, `agent/crates/sc-agent/Cargo.toml`, `scripts/apply-agent-update.ps1` (nuevo), `scripts/deploy-agent-service.ps1`, `scripts/verify-agent.ps1`, `scripts/package-release.ps1`, `.github/workflows/release.yml`; tests `agent/crates/sc-agent/tests/update.rs` (nuevo) y `scripts/tests/apply-agent-update.Tests.ps1` (nuevo).

**Pruebas:** SHA256 correcto/incorrecto, tamaño, ZIP inválido, backup/ACL, health check, rollback, opt-in desactivado, manifiesto ausente, inválido o con versión no mayor (no actualiza y registra `auto_update_skipped`), dry-run del helper y fallo de arranque con restauración. La prueba se hace en una máquina de prueba, nunca en producción.

**Gate:** `cargo fmt --all --check`; `cargo clippy --workspace --all-targets -- -D warnings`; `cargo test -p sc-agent update`; `pwsh -File scripts/verify-agent.ps1 -ZipPath <zip-de-prueba>`; dry-run/prueba de `apply-agent-update.ps1` y rollback en VM. Salida esperada: health check OK, SHA correcto y restauración del `.bak` ante fallo. El servicio de producción no se toca sin N3. Si falla, no se mergea.

**Costo:** manifiesto estático; sin cómputo.

**Rollback:** restaurar `C:\ProgramData\SC-Sentinel\backup\sc-sentinel-agent.exe.bak` + `.bak.sha256` y el binario anterior; no se mueve el tag ni se reemplazan assets publicados.

### Fase 8 — Alertas configurables

**Objetivo:** reglas deterministas locales y reglas configurables en la nube, sin depender del LLM.

**Cambios:** crear la migración `0029`, el DSL de condiciones, el motor de evaluación, el CRUD admin de reglas, la página de reglas y la retención de estado.

**Diseño cerrado:** `condition` es un objeto JSON con `all`, un array de 1 a 3 cláusulas AND. Cada cláusula tiene `field` (`severity`, `event_type` o `count`), `op` (`eq`, `in` o `gte`) y `value` (string, array de strings o entero). `count` exige `window_seconds` entre 60 y 86 400. Semántica: `severity` compara la severidad de las alertas de la ventana; `event_type` se evalúa contra `alerts.rule_id` (no existe `alerts.event_type`); `count` cuenta coincidencias en `alerts`/`flow_windows` del device dentro de `window_seconds`. No se admiten campos de clase C ni SQL libre; Zod `alertRuleConditionSchema` valida el objeto y la UI solo ofrece los campos y operadores permitidos. El motor se llama desde `web/app/api/ingest/route.ts`/`web/lib/ingest/persist.ts` después de persistir la ventana aceptada, con presupuesto de 50 reglas por ventana; si se agota, las restantes se evalúan en el siguiente ciclo y se registra el retraso. Al disparar, inserta una alerta en `alerts` con `rule_id='rule_'||id`, severidad de la regla, `title=name`, descripción derivada de las cláusulas sin clase C, `device_id` del device de la ventana, deduplicada por `(rule_id, device_id, last_window_start)`, y propaga a los canales de la Fase 3 y a `siem_outbox` según Fase 6. Con `FEATURE_ALERT_RULES` apagada no se evalúan ni se exponen rutas/UI.

**Datos y migración:** `0029_alert_rules.sql` crea:

```sql
CREATE TABLE alert_rules (
  id bigserial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  enabled boolean NOT NULL DEFAULT true,
  severity text NOT NULL CHECK (severity IN ('low','medium','high','critical')),
  condition jsonb NOT NULL,
  cooldown_seconds integer NOT NULL DEFAULT 300 CHECK (cooldown_seconds >= 0),
  device_id text NULL REFERENCES devices(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE alert_rule_state (
  rule_id bigint NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
  device_id text NOT NULL DEFAULT 'global',
  last_fired_at timestamptz,
  last_window_start timestamptz,
  incident_open boolean NOT NULL DEFAULT false,
  PRIMARY KEY (rule_id, device_id)
);
```

Límite 50 reglas; retención de `alert_rule_state` 90 días y entrada en `/legal/privacy`. `alert_rules` es configuración del propietario, exenta de retención por edad; se respalda en el export de configuración y se documenta como tal.

**UI/API:** admin CRUD; operator lectura. No se permite una regla que use datos clase C ni un destino no validado.

**Contrato:** `condition` es un objeto JSON `all` de 1 a 3 cláusulas `{ field, op, value }` con los campos y operadores permitidos; `/api/alert-rules` es CRUD admin y lectura operator; los canales son los de la fase 3.

**Archivos:** `web/lib/db/migrations/0029_alert_rules.sql` (nuevo), `web/lib/db/schema.ts`, `web/lib/alerts/rules.ts` (nuevo), `web/lib/alerts/engine.ts` (nuevo), `web/lib/schemas/alert-rules.ts` (nuevo), `web/app/api/alert-rules/route.ts` (nuevo), `web/app/api/alert-rules/[id]/route.ts` (nuevo), `web/app/api/ingest/route.ts`, `web/lib/ingest/persist.ts`, `web/app/(dashboard)/alerts/rules/page.tsx` (nuevo), `web/lib/cleanup/retention.ts`, `web/app/(marketing)/legal/privacy/page.tsx`; tests `web/lib/alerts/__tests__/rules.test.ts` (nuevo), `web/lib/alerts/__tests__/engine.test.ts` (nuevo) y `web/app/api/alert-rules/__tests__/route.test.ts` (nuevo).

**Pruebas:** regla nueva, cooldown, ventana, presupuesto agotado, device nulo, 50 reglas, duplicados, retención, permisos, validación del DSL, disparo único por ventana, borrado de device y convivencia con alertas de fases 3/4.

**Gate:** `pnpm typecheck`; `pnpm lint`; `pnpm test -- web/lib/alerts web/app/api/alert-rules`; `pnpm build`; `node scripts/check-migrations-journal.mjs` desde la raíz del repo; `node scripts/apply-migrations.mjs` en rama Neon desde la raíz del repo. Salida esperada: una regla dispara una vez por ventana, 50 reglas pasan y la 51 devuelve 400, 0 errores. Si falla, no se mergea.

**Costo:** dos tablas y evaluación por ventana; medir CU-horas.

**Rollback:** desactivar el motor de reglas (`FEATURE_ALERT_RULES=0`); las tablas son aditivas y la retención las limpia. No se borran reglas del propietario sin N4.

### Fase 9 — Perfil de retención

**Objetivo:** aplicar plazos de retención y topes de export configurables por entorno, sin tabla, migración ni API nuevos.

**Cambios:** validar `RETENTION_*` y `EXPORT_*` al arrancar y aplicarlos en la limpieza y las rutas de export; documentar los valores en `/legal/privacy` y el runbook.

**Diseño cerrado:** `web/lib/config/retention.ts` expone `readRetentionConfig()` con nombres exactos: `RETENTION_FLOW_WINDOWS_DAYS` (7), `RETENTION_DAILY_TRENDS_DAYS` (90), `RETENTION_SIEM_OUTBOX_DAYS` (7), `RETENTION_ALERT_RULE_STATE_DAYS` (90), `EXPORT_PDF_ROW_LIMIT` (2 000) y `EXPORT_TABULAR_ROW_LIMIT` (10 000). Cada variable se parsea como entero, con mínimo 1 y máximo 3 650 (topes de export: mínimo 1, máximo 10 000). Un valor inválido falla el arranque con un mensaje que nombra la variable; no hay default silencioso. Los valores por defecto coinciden con `RETENTION_DAYS` y los topes actuales. `web/instrumentation.ts` (nuevo) exporta `register()` y, si `process.env.NEXT_RUNTIME === 'nodejs'`, invoca `readRetentionConfig()` para fallar temprano en el arranque del servidor (antes del primer request).

**Datos y migración:** no hay migración. `RETENTION_*` y `EXPORT_*` se validan al arrancar sobre `RETENTION_DAYS` y los topes existentes; cambiar un plazo no reescribe datos históricos.

**Contrato:** nombres exactos y rangos de `RETENTION_FLOW_WINDOWS_DAYS`, `RETENTION_DAILY_TRENDS_DAYS`, `RETENTION_SIEM_OUTBOX_DAYS`, `RETENTION_ALERT_RULE_STATE_DAYS`, `EXPORT_PDF_ROW_LIMIT` y `EXPORT_TABULAR_ROW_LIMIT`; un valor inválido falla el arranque nombrando la variable; no hay tabla, migración ni API nuevas, y los topes de PDF y tabular siguen separados.

**Aplicación:** `runRetentionCleanup` y las rutas de export leen la configuración validada; los topes de PDF y tabular siguen separados. La limpieza siguiente aplica el plazo nuevo.

**API/UI:** no se agrega `/api/plan`. El cambio se hace por entorno y despliegue; admin documenta el valor en `/legal/privacy` y en el runbook. No hay tiers comerciales ni cobro (PD-13).

**Archivos:** `web/instrumentation.ts` (nuevo), `web/lib/config/retention.ts` (nuevo), `web/lib/cleanup/retention.ts`, `web/app/api/export/route.ts`, `web/lib/export/log.ts`, `web/app/(marketing)/legal/privacy/page.tsx`, `docs/runbooks/local-development.md`; tests `web/lib/config/__tests__/retention.test.ts` (nuevo) y `web/lib/cleanup/__tests__/retention.test.ts`.

**Pruebas:** valores por defecto, variable válida, variable inválida (falla el arranque/importación), export con tope, retención por device, permisos y coherencia con `/legal/privacy`.

**Gate:** `pnpm typecheck`; `pnpm lint`; `pnpm test -- web/lib/config web/lib/cleanup web/app/api/export`; `pnpm build`. Salida esperada: defaults 7/90/7/90/2 000/10 000, variable inválida falla con el nombre, tope PDF y tabular separados, 0 errores. Si falla, no se mergea.

**Costo:** sin tabla ni cómputo diario; solo lectura de entorno.

**Rollback:** restaurar las variables anteriores; no hay datos que revertir.

### Fase 10 — ML de anomalías

**Objetivo:** detectar anomalías con una línea base local y usar el LLM solo para interpretar candidatos.

**Cambios:** agregar al agente la línea base SQLite y el campo opcional `anomaly_candidate`; crear `0030_anomaly_candidates.sql`, la consulta y la UI de anomalías, y el LLM acotado sobre candidatos.

**Diseño cerrado:** el agente calcula, por device y por señal (`bytes_in`, `bytes_out`, `packets`, `hosts_observed`, `alert_count`), un agregado horario en SQLite en `baseline_state(device_id TEXT NOT NULL, field TEXT NOT NULL, hour_start TEXT NOT NULL, value REAL NOT NULL, PRIMARY KEY (device_id, field, hour_start))`, con `baseline_meta(device_id TEXT PRIMARY KEY, mode TEXT NOT NULL DEFAULT 'report', frozen INTEGER NOT NULL DEFAULT 0, approved_at TEXT, reset_at TEXT)`. La línea base usa mediana y MAD de las últimas 168 horas (7 días); el puntaje es `0.6745 * (x - mediana) / MAD`, con `MAD=0` se usa desvío estándar y, si también es 0, no hay candidato. Un candidato requiere 168 muestras, `|score| >= 3.5` y al menos una señal; se guarda en `baseline_state` y se envía como `anomaly-candidate.v1`. El modo es informe durante 7 días; se congela si hay alertas abiertas; se aprueba o reinicia manualmente desde la UI. El piso determinista se evalúa antes del LLM. Con `FEATURE_ML` apagada no se envían candidatos ni se exponen rutas/UI.

**Contrato:** `anomaly-candidate.v1` es un campo opcional `anomaly_candidate` en el snapshot con este esquema: objeto `additionalProperties:false`, required `["device_id","window_start","score","baseline","signals"]`; `device_id` string 1–64, `window_start` date-time, `score` number, `baseline` objeto `additionalProperties:false` required `["hours","samples"]` con `hours` const 168 y `samples` entero ≥168, `signals` array 1–5 de objetos `additionalProperties:false` required `["field","value","baseline","score"]` con `field` enum `["bytes_in","bytes_out","packets","hosts_observed","alert_count"]` y `value`/`baseline` number ≥0. No incluye IP, host, MAC ni payload. Se declara en `properties` del esquema raíz `docs/contracts/window-snapshot.v1.schema.json` y en `WindowSnapshotSchema` de `web/lib/schemas/ingest.ts`, manteniendo `additionalProperties:false`; el agente lo envía solo si existe.

**Datos y migración:** `0030_anomaly_candidates.sql` crea `anomaly_candidates (`id bigserial PRIMARY KEY`, `device_id text NOT NULL REFERENCES devices(id) ON DELETE CASCADE`, `window_start timestamptz NOT NULL`, `signals jsonb NOT NULL`, `score double precision NOT NULL`, `status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected'))`, `interpretation jsonb NULL`, `created_at timestamptz NOT NULL DEFAULT now()`, `UNIQUE (device_id, window_start)`, índice `(status, created_at DESC))` y `baseline_commands (`id bigserial PRIMARY KEY`, `device_id text NOT NULL REFERENCES devices(id) ON DELETE CASCADE`, `action text NOT NULL CHECK (action IN ('approve','reset'))`, `created_at timestamptz NOT NULL DEFAULT now()`, `delivered_at timestamptz`, `acked_at timestamptz`, índice parcial de pendientes)`. Retención 30 días para ambas tablas y entrada en `/legal/privacy`. API: `GET /api/anomalies` (admin/operator lectura, Zod), `PATCH /api/anomalies/[id]` admin-only `{decision:'approved'|'rejected'}` y `POST /api/anomalies/reset` admin-only `{device_id}`. El agente obtiene comandos por `POST /api/ingest/control/poll` con Bearer de device (hasta 20 pendientes) y confirma con `POST /api/ingest/control/ack` `{results:[{id,outcome:'applied'|'failed',error?}]}`. Módulo `web/lib/ai/anomaly-interpretation.ts` (nuevo) con respuesta Zod `{summary:string, severity:'low'|'medium'|'high'|'critical', confidence:number 0..1}`, timeout 10 s, un reintento, 50/día y 10/lote, sin proveedor nuevo. Reutiliza `sc-bench` y el ADR-0025; no se crea un banco nuevo. Presupuesto agotado: no se llama al LLM y la alerta determinista igual se emite; la UI distingue “detección” de “interpretación de IA”.

**Archivos:** `agent/crates/sc-agent/src/baseline.rs` (nuevo), `agent/crates/sc-agent/src/anomaly.rs` (nuevo), `agent/crates/sc-agent/src/main.rs`, `agent/crates/sc-config/src/lib.rs`, `agent/crates/sc-sync/src/envelope.rs`, `docs/contracts/window-snapshot.v1.schema.json`, `docs/contracts/examples/snapshot-with-anomaly.json` (nuevo), `web/lib/schemas/ingest.ts`, `scripts/validate-contracts.js`, `scripts/test-contracts-zod.mjs`, `web/lib/db/migrations/0030_anomaly_candidates.sql` (nuevo), `web/lib/db/schema.ts`, `web/lib/query/anomalies.ts` (nuevo), `web/lib/ai/anomaly-interpretation.ts` (nuevo), `web/app/api/anomalies/route.ts` (nuevo), `web/app/api/anomalies/[id]/route.ts` (nuevo), `web/app/api/anomalies/reset/route.ts` (nuevo), `web/app/api/ingest/control/poll/route.ts` (nuevo), `web/app/api/ingest/control/ack/route.ts` (nuevo), `web/app/(dashboard)/anomalies/page.tsx` (nuevo), `web/app/(marketing)/legal/privacy/page.tsx`, `web/lib/cleanup/retention.ts`; tests `agent/crates/sc-agent/tests/baseline.rs` (nuevo), `web/lib/query/__tests__/anomalies.test.ts` (nuevo) y `web/app/api/anomalies/__tests__/route.test.ts` (nuevo).

**Pruebas:** línea base, congelado, aprobación/reset/ack, candidato con señales, contrato viejo/nuevo, presupuesto agotado, retención, ausencia de clase C, sin tasas inventadas, `FEATURE_ML` apagada.

**Gate:** `cargo fmt --all --check`; `cargo clippy --workspace --all-targets -- -D warnings`; `cargo test --workspace`; `scripts/verify-contracts.sh`; `pnpm typecheck`; `pnpm lint`; `pnpm test -- web/lib/query web/app/api/anomalies`; `pnpm build`; `node scripts/check-migrations-journal.mjs` desde la raíz del repo; `node scripts/apply-migrations.mjs` en rama Neon desde la raíz del repo; banco `sc-bench` con escenarios sintéticos. Salida esperada: precisión y falsos positivos medidos, no estimados; candidato válido y LLM acotado; 0 errores. Si falla, no se mergea.

**Costo:** tabla + SQLite local + llamadas al LLM; medir storage, CU-horas y tokens.

**Rollback:** desactivar el LLM y conservar la detección determinista; la tabla se limpia por retención.

### Fase 11 — OpenAPI

**Objetivo:** publicar un contrato verificable de la API de usuario, coherente con RBAC y los códigos de error.

**Cambios:** escribir `docs/api/openapi.yaml`, servir `GET /api/openapi`, crear el visor `/docs/api` y aplicar la CSP del visor en `web/lib/security/headers.ts`.

**Datos y migración:** ninguna; sin cambios de esquema ni migración.

**Contrato:** OpenAPI 3.1 público de la API de usuario, sin `x-sc-admin-secret` como flujo interactivo ni endpoints internos; `/docs/api` responde con CSP mínima (`default-src 'none'; script-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`) coherente con la CSP global.

**Diseño cerrado:** `docs/api/openapi.yaml` se escribe a mano (OpenAPI 3.1) y es la fuente de verdad; no se genera desde Zod en esta release. `GET /api/openapi` sirve el YAML con `Content-Type: application/yaml` y caché corta. El visor `/docs/api` es un componente de servidor que parsea el YAML con el paquete `yaml` y renderiza operaciones y esquemas con HTML nativo, sin JavaScript de cliente ni CDN. La ruta y el visor son **admin-only**: `sub='admin'` y `operators.role='admin'` pasan; operator y guest reciben 403. No se documenta `x-sc-admin-secret` como flujo interactivo; se documentan cookie `sc_session` (admin/operator), cookie guest y bearer de admin.

La fuente única de inclusiones y exclusiones es la extensión raíz `x-sc-internal-routes: [{ path, methods, reason }]` del propio YAML: cada entrada nombra la ruta, los métodos excluidos y el motivo. Esta extensión es también la fuente única de la matriz de rutas excluidas de Fase 1 (su tabla es informativa). La lista inicial cubre `/api/ingest` (Bearer de device), `/api/devices/[id]/blacklist` (Bearer de device), `/api/ingest/siem/poll` y `/api/ingest/siem/ack` (Bearer de device), `/api/ingest/control/poll` y `/api/ingest/control/ack` (Bearer de device), `/api/cron/cleanup` y `/api/ai/cron` (`CRON_SECRET`), `/api/auth/login`, `/api/auth/logout` y `/api/auth/guest-login` (públicos con rate limit) y `/api/csp-report` (público con rate limit). No se crea un archivo de exclusiones paralelo: el test lee esta extensión y falla si una ruta o método de `web/app/api/**/route.ts` no está en `paths` ni en `x-sc-internal-routes`, o si una exclusión no corresponde a una ruta existente.

**Archivos:** `docs/api/openapi.yaml` (nuevo), `web/app/api/openapi/route.ts` (nuevo), `web/app/docs/api/page.tsx` (nuevo), `web/lib/api/openapi.ts` (nuevo), `web/lib/security/headers.ts`, `web/package.json` si falta `yaml`; tests `web/lib/api/__tests__/openapi.test.ts` (nuevo) y `web/app/api/openapi/__tests__/route.test.ts` (nuevo).

**Pruebas:** el YAML valida como OpenAPI 3.1; cobertura de rutas contra `x-sc-internal-routes`: cada ruta/método de `web/app/api/**/route.ts` está en `paths` o en la exclusión con motivo, y ninguna exclusión queda huérfana; los esquemas de seguridad coinciden con `authorize`; el YAML público no contiene `x-sc-admin-secret` ni endpoints internos; `/docs/api` envía la cabecera CSP mínima; `/api/openapi` y `/docs/api` responden 403 a operator y guest, 200 a admin y al token legacy `sub='admin'`; el visor no hace requests externos.

**Gate:** `pnpm typecheck`; `pnpm lint`; `pnpm test -- web/lib/api web/app/api/openapi`; `pnpm build`; `curl -s -o /dev/null -w '%{http_code}'` contra admin, operator y guest; revisión de que no se publique ningún secreto ni endpoint interno. Salida esperada: 200/403/403, todas las rutas cubiertas, 0 requests externos. Si falla, no se mergea.

**Costo:** sin DB; build y bundle del visor.

**Rollback:** eliminar la ruta y el visor; el YAML es aditivo.

### Fase 12 — Release v0.1.18

**Objetivo:** publicar las once mejoras con evidencia verificable.

**Cambios (checklist):**

1. **Árbol limpio:** inventariar y publicar o descartar los cinco commits locales de la auditoría; no se despliega desde un árbol con commits sin empujar. `main` se congela durante la release. El inventario concreto de los cinco commits (SHA y alcance) se registra en `review-v0.1.18-2026-12-14/` o en el runbook de release antes del primer merge, con el criterio de publicarlos o descartarlos.
2. **Subida de versión:** actualizar de `0.1.17` a `0.1.18` todas las referencias que comprueba el gate: `agent/Cargo.toml`, `agent/Cargo.lock`, `web/package.json`, `web/lib/product-facts.ts`, `web/lib/releases.ts`, `README.md`, los runbooks de instalación `docs/runbooks/install-agent-windows.md`, `docs/runbooks/install-agent-linux.md` y `docs/runbooks/install-agent-linux-sensor.md`, y `docs/release/changelog.md` (más cualquier otro candidato que reporte el script). Si `package-release.ps1` reescribe runbooks, se ejecuta antes del gate o se actualizan las fuentes. Se mantiene `0.1.18` y se registra la excepción SemVer (once mejoras en una release) en `docs/release/versioning.md` y el changelog, con el mismo tratamiento que v0.1.16. Si el propietario prefiere `0.2.0`, se cambia antes del tag.
3. **Changelog:** sección 0.1.18 con alcance real, migraciones, retención y avisos de terceros.
4. **Ledger:** fila de 0.1.18 en `docs/release/published-versions.md` antes del tag.
5. **Docs:** `docs/README.md`, `/legal/privacy` con todas las tablas nuevas y los runbooks nuevos `docs/runbooks/release-v0.1.18.md` (procedimiento de despliegue con `main` congelada, worktree limpio, orden web→agente, migraciones aditivas, rollback por fase y regla de no mover tag), `docs/runbooks/siem.md`, `docs/runbooks/auto-update.md` y `docs/runbooks/retention.md`.
6. **Atlas:** regenerar `docs/atlas.html` y `docs/atlas.pdf`; verificar que el PDF abra.
7. **Gates:** Rust, web, contratos, migraciones, PowerShell y escaneo de secretos (solo conteos).
8. **Migraciones:** `0025`–`0028` ya están en producción; `0029_alert_rules.sql` y `0030_anomaly_candidates.sql` se prueban en una rama Neon (N3: dry-run, aplicación y ledger sin drift, tablas e índices verificados) y luego se aplican en producción con N3 y verificación posterior (ledger 31/31 sin drift, tablas e índices creados y `/api/cron/cleanup` responde 200) **antes** de desplegar la web, porque la limpieza ya consulta `alert_rule_state`, `anomaly_candidates` y `baseline_commands` aunque las banderas estén apagadas; rollback documentado.
9. **Commits y banderas:** un commit por bloque lógico (agente, web, docs/release); mensajes con alcance real. Verificar que todas las `FEATURE_*` estén apagadas por defecto y documentar cuáles se activan en esta release; el rollback es bandera + versión anterior.
10. **Tag y push:** tag anotado y push solo con N2. El workflow exige tag anotado y fila en el ledger; las notas salen del changelog del tag.
11. **Assets:** descargar los assets publicados, verificar SHA contra `SHA256SUMS.txt` y ejecutar `verify-agent.ps1` sobre el ZIP publicado, no sobre el local. Verificar que el workflow publicó `auto-update.json` y que `AUTO_UPDATE_MANIFEST_URL` apunta a la URL estable.
12. **Producción:** `curl` al contenido esperado y log de compilación con `Commit: <sha>`. No se afirma “publicado” sin esa comprobación.

**Datos y migración:** las migraciones aditivas `0025`–`0028` ya están en producción; `0029` y `0030` se aplican en rama Neon y luego en producción con N3 **antes** de desplegar la web (el cron de limpieza borra en `alert_rule_state`, `anomaly_candidates` y `baseline_commands` sin consultar banderas), con ledger, verificación posterior (sin drift, tablas e índices, cron de limpieza en 200) y rollback documentado; no se borran columnas ni tablas en la release.

**Orden de fallo:** primero los gates locales y la prueba de `0029`–`0030` en rama Neon (dry-run, aplicación y verificación); si falla uno, no se mergea y no se toca producción. Con la rama en verde, se aplican `0029` y `0030` en producción con N3 y se verifica (ledger sin drift, tablas e índices, `/api/cron/cleanup` en 200) **antes** de mergear y desplegar la web; si falla la migración en producción, no se despliega la web y se corrige antes de seguir. Después se mergea la web, se despliega, se publican los assets y se crea el tag. Si el gate falla después de migrar pero antes del tag, se mantiene la web con las banderas apagadas y se corrige en un commit nuevo; la migración aditiva no se revierte. Si falla después del tag, no se mueve el tag ni se reemplazan assets: se publica una versión nueva con el fix y se documenta la incidencia.

**Contrato:** el orden web→agente de las fases 4 y 10 se respeta; el rollback no vuelve a una web que rechace los campos nuevos.

**Pruebas:** gates completos; `0029`–`0030` en rama Neon y luego en producción con verificación posterior (ledger, tablas e índices y cron de limpieza) antes de la web; assets publicados; producción.

**Gate:** los doce ítems anteriores con evidencia, incluido `pwsh -File scripts/check-doc-versions.ps1` sin desfase simulado (ninguna referencia a `0.1.17` en los archivos del checklist). Si falla uno, no hay tag.

**Costo:** CI, previews y almacenamiento de artefactos; comparar con el presupuesto de fase 0.

**Rollback:** desplegar la versión anterior de la web; las migraciones son aditivas. Si el tag ya se publicó, no se mueve ni se reemplazan assets: se publica una versión nueva (0.1.19 o la que corresponda).

## Gobierno del programa

### 1. Presupuesto y costo

- **Umbral de revisión:** 70 % del límite mensual del plan gratuito de Neon (70 CU-horas) y de Vercel. Al llegar, se revisa el diseño antes de seguir, no se cambia de plan por defecto. El tope operativo del proyecto es 90 CU-horas (`settings.quota.compute_time_seconds = 324 000`); al alcanzarlo, el compute se suspende hasta el próximo ciclo.
- **Modelo medido (2026-12-16, fuente `review-v0.1.18-2026-12-14/phase0_report.md`):** el costo no depende del volumen de datos. Depende de la cantidad de despertares, porque Neon Free aplica scale-to-zero a los 5 min y no se puede desactivar. Cada despertar cuesta `max(5 min, duración activa) × CU`:
  - `costo_por_despertar = max(5, duración_min) × min_cu / 60` CU-horas.
  - A 0,25 CU, el piso de 5 min es **0,0208 CU-h** y el promedio medido de 6,43 min es **0,0268 CU-h**.
  - Pasar de 0,5 a 0,25 CU redujo a la mitad el costo por despertar; el endpoint quedó en `min_cu=0.25`, `max_cu=1` el 2026-12-15 06:52 UTC.
  - Un despertar extra por día cuesta ≈**0,6–0,8 CU-h/mes** (0,63 al piso de 5 min, 0,80 al promedio de 6,43 min).
- **Medición de 24 h (2026-12-15T04:10:45Z → 2026-12-16T04:10:45Z):** 70 `start_compute`, 7,50 h activas, despertar promedio 6,43 min (mín. 5,2; máx. 12,8), **≈2,22 CU-h**. La ventana mezcla 0,5 CU (11 despertares, 1,392 h → 0,696 CU-h) y 0,25 CU (59 despertares, 6,107 h → 1,527 CU-h). El acumulado del mes al corte es **74,89 CU-h** (269 609 CU-s), con ratio acumulado 0,4928; storage lógico 313,8 MB (límite 1 GB) y egress 173,4 MB (límite 5 GB) no son el cuello de botella.
- **Ritmo y proyección (estimado, con supuestos):** desde las 12:12 UTC del 2026-12-15, cuando ya estaba aplicada la reducción a 0,25 CU, el ritmo es **1,36–1,43 CU-h/día**. Eso equivale a **41–44 CU-h por 30 días** en estado estable, todavía por encima de lo esperado porque tras la acción 5 (`SC_SYNC_INTERVAL_SECS=3600`) persisten dos despertares por hora (`:00:33` sync del agente y `:24:50` sin identificar) más despertares sueltos. Al ritmo actual, el cierre del 2026-12-31 queda en **96,4–97,5 CU-h** y la cuota de 90 CU-h se alcanza entre el **2026-12-26 y el 2026-12-27**. Supuestos: se mantiene la cadencia y el mínimo de 0,25 CU; no se suma consumo de dashboard, pruebas o despliegues.
- **Presupuesto de v0.1.18 (estimado con el modelo medido):** techo mensual de trabajo **≤70 CU-h** y objetivo operable **≤45 CU-h/30 días (≤1,5 CU-h/día)**, para dejar ≥25 CU-h de margen antes del umbral y ≥45 CU-h antes de la cuota del proyecto. Con despertares diarios, el costo incremental de cada fase es:

| Fase | Despertares nuevos | Costo estimado | Supuesto |
|---|---|---|---|
| 1 RBAC | 0 | ≈0 CU-h/mes | Una columna; sin cómputo nuevo |
| 2 PDF | 0 | ≈0 CU-h/mes | CPU de Vercel; sin BD nueva |
| 3 Teams/Slack | 0 | ≈0 CU-h/mes | Se ejecuta dentro del sync del ingest |
| 4 Tendencias | 1/día (rollup) | ≈0,6–0,8 CU-h/mes | Si el rollup no se agrega a un despertar existente |
| 5 Multi-dispositivo | 0 | ≈0 CU-h/mes | Sin migración nueva (usa `0026`) |
| 6 SIEM | 0–1/día | 0–0,8 CU-h/mes | Drenaje dentro del sync del agente; extra si tiene poll propio |
| 7 Auto-update | 0 | ≈0 CU-h/mes | Manifiesto estático |
| 8 Alertas | 0 | ≈0 CU-h/mes | Evaluación dentro del ingest aceptado |
| 9 Planes | 0 | ≈0 CU-h/mes | Solo variables de entorno |
| 10 ML | 0 | ≈0 CU-h/mes | Candidatos dentro del ingest; el LLM no toca Neon |
| 11 OpenAPI | 0 | ≈0 CU-h/mes | Sin DB |
| 12 Release | Medir aparte | Medir antes/después | Migraciones en rama, previews y CI |

  Total incremental de fases 1–11: **≈1,4–2,4 CU-h/mes** si no se agregan disparadores horarios nuevos. Cada fase con tablas o cómputo diario se mide en rama Neon y en producción antes y después; no se abre una fase que empuje el ritmo por encima de 1,5 CU-h/día.
- **Criterio de salida de PD-16 (medible):** no se abre la fase 1 hasta que se cumplan los tres puntos: (1) medición de 7 días completos que confirme un ritmo ≤1,5 CU-h/día (proyección ≤45 CU-h/30 días); (2) presupuesto mensual ene-2027 proyectado ≤70 CU-h con los despertares nuevos de las fases; (3) aprobación del propietario del criterio y de la remedición. El acumulado de diciembre (74,89 CU-h) ya supera 70 CU-h y no puede bajar; el contador se reinicia el 2027-01-01 00:00 UTC. Ver la propuesta de reducción en la subsección siguiente.

- **Límites de Vercel Hobby (verificados 2026-12-15, `https://vercel.com/pricing`):** $0, 4 h de Fluid Active CPU/mes, 1M invocaciones, 100 GB de Fast Data Transfer, 1 GB de Blob, 200 CPU-min de CI y cron incluido; uso no comercial.
- **Horas por fase (estimado, no comprometido):** rangos con supuesto de un desarrollador senior, sin contar esperas de revisión ni ventanas de medición de 24 h/7 días. Se actualizan con el tiempo real si el propietario lo pide.

| Fase | Horas estimadas (rango) | Supuesto principal |
|---|---|---|
| 0 | 2–4 h | Gates y primera medición real |
| 1 | 8–12 h | RBAC, contrato y matriz de pruebas |
| 2 | 6–10 h | PDF JS puro y pruebas de límite |
| 3 | 6–10 h | Dos canales, migración y SSRF |
| 4 | 10–14 h | Contrato, rollup y pruebas de idempotencia |
| 5 | 8–12 h | Scope de devices y vistas agregadas |
| 6 | 10–16 h | Outbox, backpressure y syslog del agente |
| 7 | 14–20 h | Auto-update, backup y rollback en VM |
| 8 | 12–18 h | DSL, motor y CRUD de reglas |
| 9 | 4–6 h | Configuración validada y documentación |
| 10 | 16–24 h | Línea base SQLite, banco `sc-bench` y LLM acotado |
| 11 | 6–10 h | OpenAPI manual, visor y CSP |
| 12 | 6–10 h | Runbooks, assets, tag y verificación en producción |

- **Storage esperado (estimado, no medido):** base 313,8 MB al 2026-12-15. Incrementos por fase: fase 3 <1 MB; fase 4 (tendencias 90 días, 2–20 devices) 5–50 MB; fase 6 `siem_outbox` acotada a 50 MB; fase 8 reglas y estado 1–10 MB; fase 10 candidatos 30 días 5–50 MB. Total esperado al cierre: rango 325–475 MB, por debajo de 1 GB; cada fase lo vuelve a medir.
- **Medición por fase:** antes y después de cada fase con tablas o cómputo diario, registrar CU-horas, storage y tamaño de la base. Las cifras van en rangos con supuestos, nunca como un número único.
- **Costo de release:** el presupuesto incluye migraciones en rama Neon, previews de Vercel, ejecuciones de CI y el almacenamiento de artefactos. No incluye compras ni planes de pago.
- **Sin presupuesto no hay fase:** si una fase no puede medirse en el plan gratuito, se reduce el alcance o se difiere; no se asume que “va a entrar”.

### 1.1 Propuesta de reducción para cumplir PD-16 (sin ejecutar)

Nada de esta subsección se aplica hasta que el propietario lo autorice (N3 para Neon o servicios externos). Techo de referencia: 70 CU-h/mes; cuota del proyecto: 90 CU-h; cierre proyectado actual: 96,4–97,5 CU-h.

| # | Acción propuesta | Nivel | Efecto estimado | Reversión |
|---|---|---|---|---|
| R-1 | Identificar el despertar horario `:24:50` (probable job externo de 60 min a `/api/ai/cron`). Si es cron-job.org, desactivarlo, bajarlo a cada 6–12 h o alinearlo al minuto siguiente del sync del agente (`:00:33`) para compartir la ventana de 5 min. | N3 (externo, lo confirma y aplica el propietario) | −≈24 despertares/día → −0,64 CU-h/día | Restaurar la cadencia anterior |
| R-2 | Revisar los despertares sueltos (`13:37`, `01:28`, `01:43`, `02:28`, `03:28`, `03:37`, `03:46`): visitas al dashboard, health checks o workflow `ai-cron`. Mover el `schedule` de GitHub Actions a una vez al día y espaciar health checks. | N1 + N2 para el workflow | −3 a −7 despertares/día → −0,08 a −0,19 CU-h/día | Revertir el cambio |
| R-3 | Mantener `min_cu=0.25` y no subir la cadencia del sync por encima de 3600 s; no agregar crons nuevos en Vercel que consulten la base. | N3 | Evita volver a 0,5 CU o a la grilla de 15 min | Volver a la configuración anterior |

Resultado esperado si se aplican R-1 y R-2: **24–31 despertares/día → 0,64–0,83 CU-h/día → 19–25 CU-h/30 días**, por debajo de 45 CU-h y de 70 CU-h con margen amplio.

- **Diciembre de 2026:** desde 74,89 CU-h al corte y 15,83 días restantes, para no alcanzar la cuota de 90 CU-h el ritmo debe ser ≤**0,95 CU-h/día**. Con R-1 y R-2 (0,64–0,83 CU-h/día) el cierre queda en **≈85–88 CU-h**: por debajo de 90, pero aún por encima de 70. Sin R-1, la cuota de 90 se alcanza el 2026-12-26/27 y el proyecto queda suspendido hasta el 2027-01-01.
- **Enero de 2027 (reinicio del contador):** con el estado estable de 0,64–0,83 CU-h/día y el costo incremental de fases 1–11 (≈1,4–2,4 CU-h/mes), la proyección mensual queda en **≈21–27 CU-h**, muy por debajo de 70 CU-h.
- **Opción A (recomendada):** definir PD-16 con el criterio medible de esta sección (ritmo ≤1,5 CU-h/día durante 7 días + proyección mensual ≤70 CU-h + aprobación del propietario). Si la remedición a 7 días (ventana completa hasta 2026-12-24 04:17 UTC) confirma el ritmo, la fase 1 puede abrirse tras la aprobación del propietario.
- **Opción B:** mantener la lectura literal de PD-16 (acumulado mensual <70 CU-h) y abrir la fase 1 solo cuando el acumulado de enero esté medido y proyectado ≤70 CU-h. Esto agrega ≈1–2 semanas de espera a la fase 1, pero da la evidencia más directa.
- **Medición requerida antes de abrir la fase 1:** 7 días completos posteriores a R-1 y R-2 (ventana posterior a R-2: 2026-12-17 ~04:17 UTC → 2026-12-24 04:17 UTC): `compute_time_seconds`, `active_time_seconds`, despertares/día y ratio; la ventana de 24 h completas tras la acción 5 ya se midió el 2026-12-16 14:38 UTC (2026-12-15 12:36 UTC → 2026-12-16 12:36 UTC).

### 2. Dependencias y orden

- RBAC (fase 1) primero: cambia `authorize`, el layout y las rutas.
- Teams y Slack (fase 3) dependen solo de la fase 0 y pueden ir en paralelo desde el inicio; tendencias (fase 4) depende de RBAC. PDF (fase 2) no depende técnicamente de RBAC: si se adelanta, queda admin-only hasta que la fase 1 habilite operator; si se ejecuta después, usa la matriz de permisos.
- La fase 3 debe terminar antes que multi-dispositivo (fase 5) y alertas configurables (fase 8): ambas usan la migración `0026` y los canales por device creados en la fase 3. Por eso la fase 5 depende de `1, 3, 4` y la fase 8 de `1, 3, 4`, según la tabla de secuencia.
- Multi-dispositivo (fase 5) antes de SIEM (fase 6); planes (fase 9) no depende de multi-dispositivo porque la retención se aplica por device sin selector.
- Alertas configurables (fase 8) antes de ML (fase 10, que depende de `4, 8`): el LLM solo interpreta candidatos que ya pasaron el piso determinista.
- OpenAPI (fase 11) al final de las fases funcionales (`1`–`10`): si se genera antes, no incluye PDF, Teams, tendencias, SIEM ni planes.
- Release (fase 12) al final (`0`–`11`): espera todos los gates, las migraciones `0025`–`0030` probadas en rama Neon y `0029`–`0030` aplicadas y verificadas en producción antes de desplegar la web.

### 3. Riesgos y mitigaciones

| ID | Riesgo | Mitigación |
|---|---|---|
| R-01 | Release única con regresión acumulada | Gates por fase, commits por bloque, migraciones aditivas, rollback por fase y tag al final. |
| R-02 | Contrato web→agente roto por `additionalProperties: false` | Campo `totals` opcional, web tolerante primero, fixtures y regla de rollback; el agente se despliega después. |
| R-03 | Neon Free o Vercel Hobby superan el límite | Medición por fase, umbral 70 %, retención acotada y reducción de alcance antes de cambiar de plan. |
| R-04 | SIEM hacia red privada amplía la superficie | Allowlist, `SIEM_ALLOW_PRIVATE=1` explícito, revisión de seguridad y prueba en red aislada. |
| R-05 | Auto-update desde un origen comprometido | URL estable, HTTPS, SHA256, opt-in, backup/ACL, verificación del ZIP, health check y rollback; limitación documentada. |
| R-06 | RBAC sin revocación inmediata | El rol se lee de `operators.role` en cada request; el claim no autoriza por sí solo. |
| R-07 | Fuga de datos entre devices | `resolveDeviceScope`, guest aislado, pruebas de agregación y límite de 20 devices. |
| R-08 | ML con falsos positivos | Piso determinista primero, banco de pruebas, umbrales medidos y LLM solo sobre candidatos. |
| R-09 | Costo de tendencias y SIEM | Rollup de 7 días, retención 90/7 días, cola acotada y medición de CU-horas. |
| R-10 | Fechas y versiones mal citadas | Ficha única, IDs `PD-*`, sin citas a documentos no versionados y verificación en fase 0. |

### 4. Decisiones resueltas

Las decisiones se registran con IDs propios para no confundirlas con los `D1`–`D12` de `docs/roadmap.md`. Todas las de la tabla fueron aprobadas por el propietario el 2026-12-14; los ADR pendientes se indican en la columna Estado. La fase 0 las copia al roadmap con fecha y responsable. Ninguna se reabre sin una decisión nueva.

| ID | Decisión | Alternativa descartada | Consecuencia | Estado |
|---|---|---|---|---|
| PD-01 | Las once mejoras se publican en v0.1.18. | Repartirlas en v0.1.19 y v0.1.20. | Release única con fases internas y gates. | Aprobada |
| PD-02 | Operadores existentes `admin`; nuevos `operator`. | Todos `operator` desde la migración. | No se degrada el acceso actual; el mínimo privilegio aplica a cuentas nuevas. | Aprobada; ADR pendiente |
| PD-03 | Las sesiones previas sin `access` se resuelven con `operators.role` de la base. | Confiar en el claim o forzar re-login masivo. | Los existentes conservan admin por relleno inicial; un cambio de rol surte efecto en el siguiente request. | Aprobada; ADR pendiente |
| PD-04 | Matriz propuesta: operator alertas y lecturas; admin devices, trust, operadores, configuración y mutaciones de blacklist. | Operator con acceso pleno o solo lectura total. | El operador no administra dispositivos ni identidades. | Aprobada; ADR pendiente |
| PD-05 | Slack y Teams simultáneos, con dedup por canal. | Un solo canal activo. | Estado por canal en `security_alert_state`; un fallo no bloquea al otro. | Aprobada; ADR pendiente |
| PD-06 | Extender el contrato del agente con totales reales de bytes y paquetes. | Aceptar solo top hosts observados. | Campo `totals` opcional, migración nullable y despliegue web→agente. | Aprobada; ADR pendiente |
| PD-07 | Retención de tendencias: 90 días. | 365 o 180 días. | Menos storage; la serie no cubre un año. | Aprobada; ADR pendiente |
| PD-08 | OpenAPI con YAML, `GET /api/openapi` y visor `/docs/api` autoalojado. | Solo YAML o visor con CDN. | Ruta y visor admin-only hasta que exista consumidor externo; sin CDN. | Aprobada; ADR pendiente |
| PD-09 | Multi-dispositivo de un solo propietario, sin multi-tenant. | Cuentas y aislamiento por organización. | Selector y agregación para 2–20 devices. | Aprobada; ADR pendiente |
| PD-10 | Auto-update con URL estable del manifiesto y SHA256. | Firma offline con clave privada. | Sin gestión de claves; el origen comprometido sigue siendo un riesgo documentado. | Aprobada; ADR pendiente |
| PD-11 | SIEM por HTTPS y syslog TCP/TLS, con allowlist y excepción revisada para red privada. | Solo HTTPS o solo syslog. | Dos transportes y una variable explícita para red privada. | Aprobada; ADR pendiente |
| PD-12 | Motor híbrido: reglas deterministas locales y reglas configurables en la nube. | Solo nube o solo agente. | El piso local sigue funcionando sin presupuesto de nube. | Aprobada; ADR pendiente |
| PD-13 | Planes solo modelo de datos y enforcement de retención; sin cobro. | Integrar facturación. | Variables de entorno sobre `RETENTION_DAYS`; no hay tiers comerciales. | Aprobada; ADR pendiente |
| PD-14 | Línea base local; LLM en la nube solo sobre candidatos. | ML completamente local o LLM sobre datos crudos. | El LLM no ve clase C; sin presupuesto, la alerta determinista igual se emite. | Aprobada; ADR pendiente |
| PD-15 | PDF con librería JS pura de bajo nivel, sin Chromium. | Servicio externo o navegador headless. | Paquete y licencia se verifican antes de instalar. | Aprobada; ADR pendiente |

#### 4.1 Trazabilidad de ADR

| Decisión | ADR |
|---|---|
| Supersesión del alcance v1 (marco) | ADR-0028 |
| PD-02, PD-03, PD-04 (roles y RBAC) | ADR-0029 |
| PD-05 (alertas por canal y device) | ADR-0030 |
| PD-06 (totales reales) | ADR-0031 |
| PD-07 (retención de tendencias) | ADR-0032 |
| PD-08 (OpenAPI y visor) | ADR-0033 |
| PD-09 (multi-dispositivo) | ADR-0034 |
| PD-10 (confianza de auto-update) | ADR-0035 |
| PD-11 (SIEM) | ADR-0036 |
| PD-12 (motor de alertas) | ADR-0037 |
| PD-13, PD-14, PD-15 (planes, ML y PDF) | ADR-0038 |

#### 4.2 Equivalencia con el roadmap

Decisiones del roadmap `D1`–`D12` (`docs/roadmap.md` §1):

| D | Decisión del roadmap | Relación con el programa v0.1.18 |
|---|---|---|
| D1 | Sync a la nube cada 30 minutos. | No cambia el plan; el intervalo se configura por entorno y la fase 0 mide el consumo base. |
| D2 | Sin Resend ni email; alertas por webhook. | Se conserva; Teams y Slack de la fase 3 son webhooks, no email. |
| D3 | Sin exportar PCAP; replay interno. | Se conserva; PDF y SIEM exportan solo agregados clase A/B. |
| D4 | Fuera del roadmap: multi-tenant, macOS y móvil. | Se conserva; PD-09 es un solo propietario con varios devices, no multi-tenant. |
| D5 | `flush_on_critical_alert` por defecto. | Sin cambio; el agente sigue disparando sync fuera de ciclo. |
| D6 | M6 OT aprobado (Modbus TCP, S7comm, DNP3, IEC 60870-5-104). | No se reabre ni se modifica en v0.1.18. |
| D7 | Renombre del id de cruce IT→OT a `ot_it_zone_crossing`. | No se reabre ni se modifica en v0.1.18. |
| D8 | Fase 2 de instaladores aprobada. | No se reabre; la fase 7 reutiliza los scripts sin cambiar su contrato. |
| D9 | Retención de 90 días de `blacklist_managed_entries`. | No se toca; PD-07 crea una tabla nueva de tendencias con su propia retención. |
| D10 | Webhook de seguridad desde la nube. | Se conserva y se extiende con efectos por canal (PD-05); PD-11 agrega un destino SIEM distinto. |
| D11 | Sin licencia verificada para capturas DEFCON; solo pcaps sintéticos. | Se conserva; el banco de ML usa escenarios y fixtures sintéticos propios. |
| D12 | Piso de producción Neon en plan Free; revisar al 70 %. | Se conserva; el presupuesto se recalcula con la medición real y PD-16 condiciona la fase 1. |

Decisiones propias del programa (`PD-01`–`PD-15`; `PD-16` es la restricción de presupuesto registrada en el roadmap):

| ID del programa | Relación con `docs/roadmap.md` |
|---|---|
| PD-02, PD-03, PD-04 | No reemplazan ningún `D`; RBAC no estaba en el roadmap. |
| PD-07 | No es la retención de blacklist (`D9` del roadmap); es una tabla nueva. |
| PD-09 | No es multi-tenant (`D4` del roadmap); es un propietario con varios devices. |
| PD-11 | No es el webhook de alertas (`D10` del roadmap); es un destino SIEM distinto. |
| PD-12 | No cambia el piso Neon (`D12` del roadmap); es el motor de reglas. |
| PD-01, PD-05, PD-06, PD-08, PD-10, PD-13, PD-14, PD-15 | Sin equivalente en el roadmap; se registran como decisiones nuevas. |
| PD-16 | Restricción de presupuesto (reducir el consumo base de Neon antes de abrir la fase 1, 2026-12-15); registrada en `docs/roadmap.md` §1.1; `review-v0.1.18-2026-12-14/phase0_report.md` documenta la acción y la medición; no forma parte del alcance funcional de v0.1.18. |

### 5. Fuera de alcance

- Multi-tenant, macOS, móvil, exportación de PCAP y datos clase C; PWA ya queda fuera en [No objetivos](#no-objetivos).
- Cobro, facturación y planes comerciales.
- Firma offline del binario y rotación de claves de firma.
- Fechas comprometidas por fase y promesas de disponibilidad.
- Cualquier cambio que requiera N3 o N4 sin autorización explícita.

### 6. Criterios de salida

v0.1.18 se considera publicable solo si:

1. Los gates de las trece fases están en verde y registrados con comando y salida.
2. Las migraciones `0025`–`0030` se probaron en una rama de Neon, tienen rollback documentado y `0029`–`0030` se aplicaron y verificaron en producción antes de desplegar la web (ledger sin drift, tablas e índices y cron de limpieza en 200).
3. `/legal/privacy` incluye todas las tablas nuevas y sus plazos.
4. El contrato web→agente se desplegó en el orden correcto y el rollback conserva las ventanas.
5. Los assets publicados se verificaron por SHA y `verify-agent.ps1` se ejecutó sobre el ZIP publicado.
6. La producción se verificó con `curl` y el log de compilación muestra el commit esperado.
7. No quedan decisiones sin registro; los ADR pendientes están inventariados y no hay tablas sin retención.

## PARADA

Este documento es un plan. No autoriza cambios de código, despliegues, migraciones en producción ni operaciones sobre el servicio. Cada fase requiere la autorización del nivel correspondiente de `AGENTS.md` §3.
