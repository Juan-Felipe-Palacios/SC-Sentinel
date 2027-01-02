# Documentación SC-Sentinel (índice)

**Producto:** Strategic Connex Anomaly Shield (SC-Sentinel) · **Propiedad:** Strategic Connex (software propietario) · **Dominio:** sc-sentinel.vercel.app (ADR-0012)

**Fuente de verdad:** [`superpowers/specs/SC-Sentinel-Spec-Completo-2026-11-03.md`](superpowers/specs/SC-Sentinel-Spec-Completo-2026-11-03.md) (v2.2, aprobada 2026-11-03; consolidación IA free-tier 2026-11-08). El resto de la documentación se deriva de él y se mantiene sincronizada por checklist (ver “Reglas de mantenimiento” abajo).

## Mapa

| Directorio | Contenido | Autoridad |
|---|---|---|
| `superpowers/specs/` | Spec completo v2.2 (fuente de verdad) + diseño de producto previo (superseded, histórico) | — |
| `superpowers/plans/` | 8 planes de ejecución: M0, M1, M2, M3, M4, M5 y Ruta B v1/v2 | spec §13 |
| `adr/` | 43 ADR aceptados (0001–0043) | spec §3 |
| `rfc/` | RFCs (propuestas): README + plantilla 0000; numeración 0001+ | proceso |
| `contracts/` | contratos `/api/ingest` v1, `/api/chat` v1 y `/api/devices/{id}/blacklist` v1 + 3 schemas JSON + 8 ejemplos en `examples/` | spec §5, §6 |
| `api/` | contrato OpenAPI 3.1 de la API de usuario (`openapi.yaml`, v0.1.18, Fase 11): se sirve en `/api/openapi` y se visualiza en `/docs/api` | spec §5, §6 |
| `diagrams/` | 12 mermaid en `mermaid/` + 4 drawio en `drawio/` + reglas de exports (`README.md` propio) | spec §17 |
| `architecture/` | C4 overview (L1–L3), data-flow (DFD), decisiones (atajo a `adr/`), bootstrap | spec §3, §17 |
| `designs/` | Diseños técnicos: batch-ingest (SYNC-30), installers, m6-passive-ot-identification, network-edges-contract, neon-query-performance, windows-installer, verificacion-instaladores-v0.1.12 + Stage 0 de sc-gui (con informe de cierre) | spec §3 |
| `plans/` | Backlog único de Etapa 2 (P0 de stall + hito Fase 1) + plan de blacklist bitwire (Fases 0–4) + plan de release v0.1.18 (once mejoras en una release) + registro único de deuda residual de seguridad y OT (`deuda-seguridad-ot.md`) | planificación |
| `OT/` | Ejecución OT: plan M6, tablero, protocolo, formato de export G1 y checklist de piloto | planificación |
| `OT/benchmarks/` | Informes JSON y Markdown reproducibles del banco sintético de detección | evidencia |
| `evidence/` | Evidencia de cierre por hito: diarios, métricas derivadas y tickets. Los `.log` crudos no se versionan | §7.8 |
| `roadmap.md` | Roadmap y decisiones del propietario (SYNC-30, webhooks) | planificación |
| `operations/` | deployment, alert-lifecycle, slo, observability (complementan `runbooks/`) | spec §8, §9, §12 |
| `tutorials/` | quickstart del agente y del dashboard | onboarding |
| `how-to/` | rotación de secretos, debug de ingest, backup/restore, reglas, upgrade | operación |
| `explanation/` | threat-model, privacidad/retención, IA determinista, caching | spec §3 |
| `governance/` | contribución, versionado | proceso |
| `reference/` | api-contracts, data-model (ERD), detection-rules | spec §5, §6 |
| `visuals/` | risk-score-calculation, multi-tenant-future | spec §17 |
| `runbooks/` | 26: local-dev, inst. Windows/Linux/Linux-sensor, troubleshoot pcap/sync, colector MikroTik, rotación token, cleanup DB, diagnóstico y retención, incident-response, rotación Trust Pages, export datasets grandes, DHCP refresh, habilitar OT, habilitar descubrimiento LAN, configurar blacklist, aplicar migraciones DB, npcap-install, re-enrolar device, rotación de secretos, tráfico sintético, SIEM, auto-update, release v0.1.18 | spec §8, §9, §12, §13 |
| `testing/` | 6 docs (test-plan, acceptance-criteria por hito, fixtures, release-checklist, throughput-benchmark, pcap-vs-flow) + `fixtures/` con capturas pcap/NetFlow/IPFIX | spec §14, §15 |
| `qa/` | 11 documentos de QA por hito (evidencia y criterios de aceptación) | spec §14, §15 |
| `mejoras/` | `Instaladores/` (10: 8 consolidados + 2 informes de resolve; EGM cerrado 2026-11-30) + `Neon_DB/` (2); los 3 documentos de trabajo (Triage Context ×2, mejoras OT) se versionaron en `93944cc` (2026-12-02) y siguen en el árbol | planificación |
| `ux/` | 6: landing-sitemap, dashboard-wireframes, design-tokens, copywriting, login-drone-show y prototipo M3.5 (HTML) | spec §18 |
| `legal/` | THIRD_PARTY_NOTICES, maxmind-notice, npcap-notice, privacidad (draft), términos (draft) | licencias §3 del spec |
| `release/` | versioning, changelog, signing, deployment | spec §15, §20 |
| `security/` | Auditorías de seguridad: hallazgos priorizados, parches y plan de ejecución | — |
| `ai-evals-metrics.md` | Definición de métricas de AI Evals (coste, latencia, tasa de éxito) | Ruta B v2 |
| `atlas.pdf` | Atlas de documentación completo en A4 vectorial (170 documentos de `docs/`) | visual docs |
| `diagrams/exports/*.dxf` | 12 diagramas en formato CAD (DXF) vectorial | visual docs |

### ADR del programa v0.1.18 y posteriores (0028–0043)

- [ADR-0028 — Supersesión del alcance v1 (marco)](adr/0028-supersesion-alcance-v1.md)
- [ADR-0029 — RBAC `admin`/`operator`](adr/0029-rbac-admin-operator.md)
- [ADR-0030 — Alertas por canal y device](adr/0030-alertas-por-canal-y-device.md)
- [ADR-0031 — Totales reales](adr/0031-totales-reales.md)
- [ADR-0032 — Retención de tendencias](adr/0032-retencion-tendencias.md)
- [ADR-0033 — OpenAPI y visor](adr/0033-openapi-y-visor.md)
- [ADR-0034 — Multi-dispositivo](adr/0034-multi-dispositivo.md)
- [ADR-0035 — Auto-update](adr/0035-auto-update.md)
- [ADR-0036 — SIEM](adr/0036-siem.md)
- [ADR-0037 — Motor de alertas](adr/0037-motor-de-alertas.md)
- [ADR-0038 — Planes, ML y PDF](adr/0038-planes-ml-pdf.md)
- [ADR-0039 — Ignore de RUSTSEC-2026-0724 (zbus) en el audit](adr/0039-rustsec-2026-0724-zbus.md)
- [ADR-0040 — Rate limit en el borde con la regla WAF de Vercel Hobby](adr/0040-rate-limit-borde-waf-hobby.md)
- [ADR-0041 — Descubrimiento de dispositivos con modo activo acotado](adr/0041-descubrimiento-modo-activo.md)
- [ADR-0042 — Registro OUI descargado en runtime en el nodo](adr/0042-registro-oui-runtime.md)
- [ADR-0043 — Divulgación de clase C del inventario de dispositivos](adr/0043-inventario-clase-c.md)

## Rutas de la aplicación

Verificado contra `web/app/` (páginas y handlers reales):

- **Páginas:** `/`, `/funcionalidades`, `/security`, `/contacto`, `/legal/privacy`, `/legal/terms`, `/legal/third-party-notices`, `/login`, `/p/[token]`, `/dashboard/overview`, `/dashboard/hosts`, `/dashboard/connections`, `/dashboard/alerts`, `/dashboard/evals`, `/dashboard/settings`, `/dashboard/admin/exports`, `/dashboard/admin/trust-access`, `/docs/api`, `/ot`.
- **Entradas especiales:** `/demo` (handler que crea la sesión de visitante y redirige al dashboard), `/dashboard` (redirige a `/demo` sin sesión).
- **APIs:** `/api/ingest`, `/api/query`, `/api/chat` y `/api/chat/history`, `/api/auth/{login,logout,guest-login}`, `/api/devices` y `/api/devices/{enroll,[id]}`, `/api/ai/{analyze,cron}`, `/api/cron/cleanup`, `/api/export` y `/api/export/stats`, `/api/trust` y `/api/trust/access`, `/api/openapi`.

Módulos que sostienen estas rutas: `web/lib/export`, `web/lib/ai/metrics.ts` y `web/lib/trust`.

## Reglas de mantenimiento

1. **Cambio de contrato** = tocar en el mismo PR: spec (si corresponde) + `contracts/*` (schema y ejemplos) + contratos zod↔serde en agent/web + fixtures de tests (ADR-0001). La CI de contratos (`contracts.yml`) falla si está desbalanceado.
2. **Decisión nueva** = ADR nuevo con número siguiente (0015, 0016… formato: número-nombre-kebab). Los ADRs no se editan retroactivamente salvo aclaración con nota.
3. **Cambio de retención/sizing/tokens** = actualizar spec + runbook/doc hijos que lo coticen, en el mismo PR.
4. Los drafts legales (privacidad, términos) NO se publican a producción sin revisión (M3, checklist propio del draft).
5. Idioma: español internacional profesional (la misma voz editorial de la landing y runbooks).
6. **Este índice es verificable:** todo directorio de `docs/` aparece en el mapa y los conteos coinciden con el árbol. Al crear, mover o borrar un documento, actualizar mapa y estado en el mismo PR.

## Estado de esta documentación

| Grupo | Estado | Alineado con hito |
|---|---|---|
| superpowers/specs/ | ✅ v2.2 (consolidación IA free-tier 2026-11-08) | base |
| superpowers/plans/ | ✅ 8 planes (M0–M5, Ruta B v1/v2) | M0–M5 |
| adr/ | ✅ 43 ADRs aceptados (0001–0043) | M0, M3.5, M4, M6, v0.2.0 |
| rfc/ | ✅ plantilla + índice + 7 RFCs (0001–0007) | proceso |
| contracts/ | ✅ v1 congelados (3 contratos + 3 schemas + 8 ejemplos) | M0, Fase 3 blacklist |
| api/ | ✅ OpenAPI 3.1 (v0.1.18, Fase 11): contrato manual, `/api/openapi` y visor `/docs/api` admin-only | v0.1.18 |
| diagrams/ | ✅ 17 fuentes (12 mermaid + 4 drawio + exports) | M0–M5 + visual docs |
| architecture/ | ✅ C4 + DFD + atajo ADRs | visual docs |
| operations/ | ✅ deployment + alert-lifecycle | visual docs |
| reference/ | ✅ api-contracts + data-model + detection-rules | visual docs |
| visuals/ | ✅ risk-score + multi-tenant-future | visual docs |
| tutorials/ | ✅ 2 quickstarts | onboarding |
| how-to/ | ✅ 5 guías | operación |
| explanation/ | ✅ 4 explicaciones | spec §3 |
| governance/ | ✅ contribución + versionado | proceso |
| runbooks/ | ✅ 26 escritos (verificados contra instalación real; pendiente el ciclo físico con el instalador curado; nuevos de v0.1.18: `release-v0.1.18`, `siem`, `auto-update`, `retention`; nuevo de v0.2.0: `habilitar-descubrimiento`) | M1–M5, v0.1.18, v0.2.0 |
| testing/ | ✅ 6 docs + fixtures binarios | M0–M5 |
| qa/ | ✅ 11 docs de QA por hito | M0–M6 |
| mejoras/ | ✅ `Instaladores/` (10, EGM cerrado) + `Neon_DB/` (2, versionados el 2026-11-30) + 3 documentos de trabajo versionados en `93944cc` (2026-12-02) y presentes en el árbol | planificación |
| ux/ | ✅ 6 (tokens de marca: valores definidos en la extracción M3) | M3, M3.5 |
| legal/ | ✅ 5 (2 drafts pendientes de revisión legal antes de M3) | M3 |
| release/ | ✅ 4 | M2–M5 |
| security/ | ✅ auditoría 2026-11-09 (altos H1–H7 y M1/M2/M5/M8 + M3/M6/M7 corregidos; M4 con decisión ADR-0040 pendiente de publicación N3; L2 y reporte CSP corregidos en N1; L1/L3/L5 y P3–P5 pendientes) + plan CSP nonce (P1–P2 desplegados como Report-Only en producción; P3–P5 pendientes) | transversal |
| designs/ | ✅ batch-ingest (SYNC-30) + installers + m6 passive OT identification + contrato de aristas IT/OT (borrador) + neon query performance + windows-installer + verificacion-instaladores-v0.1.12 + Stage 0 de sc-gui (informe de cierre) | planificación |
| plans/ | ✅ backlog de Etapa 2 (2026-11-20): P0 de stall + Fase 1; plan de blacklist bitwire (2026-12-09); plan de release v0.1.18 (2026-12-14); registro único de deuda residual de seguridad y OT (2026-12-31) | planificación |
| OT/ | ✅ plan de implementación M6 + tablero de 15 etapas (15 en `hecho`; F1 cerrado el 2026-11-29; checkpoint E2.0/E2 saltado por el propietario; siguen abiertos B-028, el artefacto 0.1.10 y la verificación contra Neon) | planificación |
| evidence/ | ✅ Stage 0 de sc-gui: diario, métricas derivadas y ticket contingente (log crudo fuera de git) | Stage 0 |
| roadmap.md | ✅ decisiones del propietario (2026-11-15) | planificación |

**Última revisión del índice:** 2027-01-02 — Fase L del programa v0.2.0 (descubrimiento de dispositivos): ADR-0041 (modo activo acotado), ADR-0042 (registro OUI en runtime), ADR-0043 (inventario clase C) y runbook `runbooks/habilitar-descubrimiento.md` (26 runbooks); decisiones O-1 a O-5 en `roadmap.md`. Antes, 2026-12-31 — ADR-0040 (rate limit WAF Hobby), registro único `plans/deuda-seguridad-ot.md`, corrección del ledger v0.1.19, canon A/B/C y variables HMAC del agente; atlas regenerado. Antes, 2026-12-28 — ADR-0039 (ignore documentado de RUSTSEC-2026-0724 en `cargo audit`), runbook de release v0.1.18 corregido con el estado real de `origin/main`, banderas y migraciones, y atlas regenerado. Antes, 2026-12-28 — contrato OpenAPI 3.1 (`api/openapi.yaml`, visor `/docs/api`, `/api/openapi`) y runbooks nuevos de v0.1.18 (`release-v0.1.18`, `siem`, `auto-update`, `retention`) indexados; 25 runbooks en total. Antes, 2026-12-17 — Fase 0 del plan v0.1.18 publicada el 2026-12-17 (`08d14b3`, R-2); ventana de remedición abierta hasta el 2026-12-24 04:17 UTC. Antes, 2026-12-16 — Fase 0 del plan v0.1.18: ADR-0028…0038 creados (38 ADR aceptados) y enlazados en este índice; `web/lib/config/flags.ts` y su test. Antes, 2026-12-14 — plan de release v0.1.18 (once mejoras en una release) indexado; sin cambios de código. Antes, 2026-12-13 — runbook `runbooks/configure-blacklist.md` (21 runbooks), atlas regenerado con 170 documentos y corrección de la fila `mejoras/` (los documentos de trabajo siguen en el árbol). Antes, 2026-12-10 — Fase 3 del plan de blacklist: contrato `contracts/device-blacklist.v1.md` y segundo archivo en `plans/` indexados. Antes, 2026-12-09 — ADR-0027 aceptado (licencia de datos de bitwire, decisión A+B) y conteo corregido a 27 ADR aceptados; antes, 2026-12-07 — ADR-0026 aceptado (H0) y conteo corregido a 26 ADR aceptados; runbooks a 20 con `runbooks/habilitar-ot.md`; default de `ot.host_key_file` corregido a `./ot/.host-key`, relativo al directorio del `config.toml`. Antes, 2026-12-05 — ADR-0025 conserva el banco sintético aceptado. El commit `0d30064` del banco está local, separado del runtime y sin publicar. Antes, 2026-12-02 — runbooks a 19 con `runbooks/retention-diagnosis.md` (diagnóstico corregido de la retención en producción); la migración 0020 (FK en cascada de `host_stats` y `asn_stats` a `flow_windows`) quedó escrita, probada y aplicada a Neon el 2026-12-02 (ledger 21/21, huérfanos en 0). El mismo día se versionaron en git (`93944cc`) los tres documentos de trabajo de `mejoras/` (Triage Context ×2 y mejoras OT), que siguen en el árbol; los informes de revisión Goldfish del brief de seguimiento quedan como material de trabajo fuera del índice. Antes, 2026-11-30 — actualizado el conteo de ADRs a 24 tras ADR-0024 (enrolamiento posterior a la instalación) y archivados en git los documentos de trabajo de `mejoras/`; el mismo día se indexaron `designs/verificacion-instaladores-v0.1.12.md` y `mejoras/Instaladores/` (10 archivos; EGM cerrado); antes, 2026-11-29 — actualizada la fila `OT/` al cierre de F1 (15/15 etapas) y corregidos los conteos de contratos (3+8) y runbooks (18), agregadas las filas `qa/` (11) y `mejoras/` (5, cuatro sin versionar). Anteriormente, 2026-11-25 — indexados los diseños nuevos (installers, m6-passive-ot-identification, neon-query-performance, windows-installer), conteo de RFCs actualizado (7), agregado `OT/` con el plan ejecutable de M6 y su tablero, y E1/E1.5 cerradas con los ADR-0021/0022, la excepción de `ot_assets` en el runbook de cleanup, el ledger único documentado y el checker de drift. M6 aprobado el 2026-11-25 con F1 OT en allowlist y checkpoint E2.0/E2. Se planificaron las cards IT/OT (E8.1/E8.2) y la topología real quedó como gate de contrato (§8).
