# Registro único de deuda residual — seguridad y OT

**Creado:** 2026-12-31. **Dueño del registro:** el propietario.
**Alcance:** tres frentes — datos/secretos, web/CSP y OT — con una sola fila por ítem.
**Fuente original:** `docs/plans/etapa-2-backlog.md` (backlog de Etapa 2), `docs/security/audit-2026-11-09.md` y `docs/security/csp-nonce-plan.md`.
**Regla:** este registro no duplica el estado de otros tableros; si un ítem cambia de estado, se actualiza aquí y se enlaza desde su fuente. Los ítems bloqueados por el propietario o por un tercero no cuentan como cierre hasta que exista decisión y evidencia. Ningún ítem N2–N4 se ejecuta sin un «dale» explícito que nombre la acción (AGENTS.md §3).

## Frentes y filas

| ID | Frente | Ítem | Fuente | Dueño | Estado | Gate / nivel | Evidencia o próximo paso |
|---|---|---|---|---|---|---|---|
| D-01 | Datos/secretos | Rotación de `SC_HMAC_KEY` (B-028) | Backlog B-028; auditoría | Propietario | bloqueado | N4 | Decisión de ventana de corte y discontinuidad de `host_key`; runbook pendiente |
| D-02 | Datos/secretos | Decisión `anonymize_hosts` (B-029) | Backlog B-029 | Propietario | bloqueado | N1/N3 | Elegir privacidad vs. debug; históricos conservan `ip_display` hasta retención |
| D-03 | Datos/secretos | Política explícita de ruteo IA (B-030) | Backlog B-030 | Agente | pendiente | N1/N2 | `AI_PROVIDER` explícito y fallback logueado |
| D-04 | Datos/secretos | Status de proveedor en `chat_fallback`/`chat_stream_failed` (B-031) | Backlog B-031 | Agente | pendiente | N1/N2 | Medido en Preview; falta llevarlo a producción en el próximo release |
| D-05 | Datos/secretos | Host always-on y mantenimiento (B-008) | Backlog B-008 | Propietario / agente | pendiente | N1/N3 | Infra + `service_started_at`/`stopped_at` y UI |
| D-06 | Datos/secretos | `docs/qa/QA-2026-11-21.md` sin versionar (B-032) | Backlog B-032 | Propietario | pendiente | N1 | Autorización para versionar el remanente corregido |
| D-07 | Datos/secretos | Canon A/B/C y variables del agente (C-08) | Conceptos C-08; AGENTS.md §8; ADR-0026 | Agente | hecho | N1 | `docs/roadmap.md` §7 y `docs/reference/env-vars.md` actualizados el 2026-12-31 |
| W-01 | Web/CSP | Reporte CSP en enforcement (C-05) | Conceptos C-05; `csp-nonce-plan.md` | Agente | hecho | N1 | `headers.ts` y `middleware.ts` emiten `report-uri`/`report-to` y `Reporting-Endpoints` en ambos modos; tests en `headers.test.ts` |
| W-02 | Web/CSP | P3–P5 de CSP (corregir violaciones, preview 48 h, producción 48 h) | `docs/security/csp-nonce-plan.md` | Propietario / agente | pendiente | N3 | PR #8 retirado (CLOSED/draft); Analytics ya está en código; telemetría CSP con `window_start`/`violation_count`/`directives` en stdout (sin DB); requiere «dale» para preview y producción |
| W-03 | Web/CSP | M4 — rate limit en el borde con WAF Hobby | Auditoría M4; ADR-0040 | Propietario / agente | bloqueado | N3 | Límite por sesión en memoria en `/api/ai/analyze` (6/min, burst 3, sin DB); falta la regla WAF Rate Limiting Hobby (1M requests incluidas; candidata `/api/chat`) con «dale» |
| W-04 | Web/CSP | L2 — cookie de sesión `__Host-` | Auditoría L2 | Agente | hecho | N1 | `sessionCookieName()` usa `__Host-sc_session` en producción (Secure, Path=/, sin Domain) y `sc_session` en dev/test; corte simple, re-login una vez; despliegue N2/N3 pendiente |
| W-05 | Web/CSP | L4 - `admin_audit_log` para mutaciones admin | Auditoría L4 | Agente / propietario | hecho | N3 | Migración `0031_admin_audit_log.sql` aplicada el 2027-01-01 en rama Neon `br-old-bonus-bd5fbn98` y producción `br-lucky-dew-bdfak04s`; ledger de producción 32/32 sin drift. Código local: schema `adminAuditLog`, helper `recordAdminAudit` (IP anonimizada /24 IPv4 o /64 IPv6), cobertura de 13 rutas admin mutantes, retención 90 d, `/legal/privacy` y test `audit.test.ts`. El despliegue web se verifica tras el push a `main` |
| W-06 | Web/CSP | L1 — `clientIp` en Trust Page | Auditoría L1 | Agente | hecho | N1 | `clientIpFromHeaders` en `client-ip.ts`; Trust Page lo usa en `app/p/[token]/page.tsx`; tests en `client-ip.test.ts` |
| W-07 | Web/CSP | L3 — SSE `Cache-Control: no-store, no-transform` | Auditoría L3 | Agente | hecho | N1 | `app/api/chat/route.ts` emite `no-store, no-transform`; test en `app/api/chat/__tests__/guest.test.ts` |
| W-08 | Web/CSP | L5 — timeout de `reqwest` y permisos del spool | Auditoría L5 | Agente | hecho | N1 | `IngestClient` con timeout 30 s, connect_timeout 10 s y sin redirecciones; spool Unix 0700/0600; ACL Windows en `install-agent.ps1`; test Unix en `sc-sync`; despliegue de servicio pendiente N2/N3 |
| O-01 | OT | Reglas `ot_write_outside_hours`, `ot_it_zone_crossing`, `ot_program_download`, `ot_cpu_state_change` y baseline | ADR-0025; `docs/OT/seguimiento.md` | Propietario / agente | bloqueado | F1.5/F2 | No implementadas en F1; requieren banco sintético y métricas antes de anunciarse |
| O-02 | OT | Copy de landing y referencia de reglas | Conceptos C-07 | Agente | hecho | N1 | `OtSecuritySection.tsx` y `docs/reference/detection-rules.md` corregidos el 2026-12-31; solo `ot_new_master` se anuncia como implementada |
| O-03 | OT | Truncado determinista del bloque `ot` | Conceptos C-07; `sc-detect/src/ot.rs` | Agente | hecho | N1 | `build_ot_block` aplica topes 8 eventos / 6 protocolos / 16 endpoints y marca `truncated=true`; tests Rust; release pendiente N2/N3 |
| O-04 | OT | Piloto OT en red real, topología y allowlist operativa | `docs/OT/seguimiento.md`; AGENTS.md §10.6 | Propietario / dueño de red | bloqueado | Autorización | Sin red OT de producción sin autorización del dueño de la red |
| R-01 | Release | Ledger de `v0.1.19` y nota de corrección | `docs/release/published-versions.md`; `versioning.md` | Agente | hecho | N1 | Fila corregida con publicación real (`2026-12-31T11:35:48Z`, 6 assets); tag y assets intactos |

## Criterio de cierre

Un ítem pasa a `hecho` solo con decisión registrada, dueño identificado y evidencia verificable (comando, salida recortada y fecha). Un ítem `bloqueado` necesita una decisión del propietario o una autorización N3/N4; no se marca `hecho` por estar documentado.
