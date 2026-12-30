# Runbook — Release v0.1.18

Release única con once mejoras (fases 0–11). Fases 1–6 ya están en `origin/main`
(`b8ef73e`) y desplegadas. Este runbook cubre los commits locales pendientes
(fases 7–12, índice y correcciones de audit/atlas) y el cierre en producción.
Las migraciones nuevas son aditivas: `0025`–`0028` ya están en producción y
faltan `0029`–`0030`. En Vercel Production ya están activas `FEATURE_PDF`,
`FEATURE_TEAMS`, `FEATURE_TRENDS` y `FEATURE_MULTIDEVICE`; las demás
`FEATURE_*` siguen apagadas por defecto.

## 1. Inventario de commits locales (base `origin/main` = `b8ef73e`)

Criterio: se publican todos juntos en el push N2; no hay commits a descartar.

| Commit | Fase | Alcance |
|---|---|---|
| `b7e76be` | 7 | manifiesto y auto-update con verificación y rollback |
| `b4fdd76` | 8 | reglas de alerta configurables, motor y CRUD admin |
| `0cde908` | 9 | valida `RETENTION_*`/`EXPORT_*` al arrancar y los aplica |
| `e6a33b4` | 10 | línea base local, anomalías y control de baseline |
| `63795c4` | 11 | contrato OpenAPI 3.1, visor `/docs/api` y CSP mínima |
| `65b31b6` | 12 | versión 0.1.18, changelog, ledger, runbooks y atlas |
| `95f504d` | docs | índice `docs/README.md` (OpenAPI y runbooks) |
| (posteriores) | fix/docs | audit de Rust (ADR-0039), runbook y atlas; ver `git log origin/main..HEAD` |

`main` se congela durante la release. No se despliega desde un árbol con commits
sin empujar. Los cambios del propietario sin commit (`web/package.json`,
`web/pnpm-lock.yaml`, `web/app/(marketing)/page.tsx`, `web/app/globals.css`,
`BentoLanding.tsx`, archivos de `review-v0.1.18-2026-12-14/` y los archivos
`0.26.0`, `query`, `start`) no se stagean ni entran en la release.

## 2. Precondiciones

- Gates de la sección 5 en verde sobre `HEAD`.
- CI remoto en verde: Rust CI estaba en rojo por `cargo audit`; corregido al
  quitar `etherparse` (sin uso), subir `maxminddb` a 0.31.0 y documentar el
  ignore de `zbus` en ADR-0039.
- Migraciones: `0025`–`0028` ya están en producción. `0029_alert_rules.sql` y
  `0030_anomaly_candidates.sql` se prueban primero en una rama Neon (N3) y
  luego se aplican a producción con N3 explícito. No aplicar migraciones sin
  ese plan aprobado.
- Push, tag anotado y release requieren N2 («dale» explícito).

## 3. Orden de despliegue

1. **Migraciones en producción antes de la web nueva**: `0029` y `0030` son
   aditivas y la web actual (0.1.17) las ignora. Aplicarlas antes de desplegar
   evita que `/api/cron/cleanup` falle: borra en `alert_rule_state`,
   `anomaly_candidates` y `baseline_commands` sin consultar banderas. Ver
   `docs/operations/deployment.md` y `docs/runbooks/apply-db-migrations.md`.
2. **Web**: el push de `main` (N2) despliega la web con versión 0.1.18. Las
   banderas ya activas (`FEATURE_PDF`, `FEATURE_TEAMS`, `FEATURE_TRENDS`,
   `FEATURE_MULTIDEVICE`) se conservan.
3. **Banderas restantes**: activar una a una y verificar salud:
   `FEATURE_RBAC`, `FEATURE_SIEM`, `FEATURE_AUTO_UPDATE`,
   `FEATURE_ALERT_RULES`, `FEATURE_PLANS`, `FEATURE_ML`, `FEATURE_OPENAPI`.
   Antes de activar: ver la foto verificada y los requisitos por bandera en la
   sección 8; en resumen, `FEATURE_RBAC` requiere `SC_GUEST_DEVICE_ID` (sin
   ella el guest recibe 404), `FEATURE_SIEM` requiere `SIEM_WEBHOOK_URL`,
   `FEATURE_ALERT_RULES` requiere `0029` en producción y `FEATURE_ML` requiere
   `0030` (usa `OPENROUTER_API_KEY`, ya presente). `RETENTION_*` y `EXPORT_*`
   tienen valores por defecto válidos.
4. **Agente después**: publicar el tag `v0.1.18` (sección 4) y actualizar
   agentes con `scripts/deploy-agent-service.ps1` o auto-update opt-in.

## 4. Tag y push

```bash
# Solo con N2:
git push origin main
git tag -a v0.1.18 -m "SC-Sentinel v0.1.18"
git push origin v0.1.18
```

Un tag publicado no se mueve y sus assets no se reemplazan. Si la release sale
mal, se publica 0.1.19.

## 5. Gates

```bash
cd agent && cargo fmt --all --check && cargo clippy --workspace --all-targets --offline -- -D warnings && cargo test --workspace --offline
cd agent && cargo audit --ignore RUSTSEC-2026-0257 --ignore RUSTSEC-2026-0724 && cargo deny check licenses
cd web && pnpm typecheck && pnpm lint && pnpm test && pnpm build
node scripts/check-migrations-journal.mjs
node scripts/validate-contracts.js
pwsh -File scripts/check-doc-versions.ps1
pwsh -File scripts/tests/apply-agent-update.Tests.ps1
pwsh -File scripts/build-atlas.ps1 -SkipPdf && git diff --exit-code -- docs/atlas.html
```

## 6. Rollback

| Bloque | Rollback |
|---|---|
| Web | Redeploy de la versión anterior; las migraciones aditivas se conservan. |
| Banderas | `FEATURE_*=0`; no requiere deploy. |
| ML / anomalías | `FEATURE_ML=0` y `[ml] enabled=false`; retención limpia las tablas en 30 días. |
| SIEM | `FEATURE_SIEM=0` y quitar `SIEM_SYSLOG_HOST`; `siem_outbox` se poda en 7 días. |
| Auto-update | `AUTO_UPDATE_ENABLED=false` o `[auto_update] enabled=false`; volver al binario anterior con `deploy-agent-service.ps1 -Mode Rollback`. |
| Base de datos | `0029`–`0030` son aditivas; no requieren down. Si hiciera falta, borrar solo tras N4. |

## 7. Post-publicación

- Confirmar en Vercel el log de compilación con el commit esperado y verificar
  la producción con `curl`.
- Descargar los 6 assets publicados (ZIP Windows, instalador `.exe`, tar.gz de
  Linux, tar.gz del sensor, `SHA256SUMS.txt` y `auto-update.json`), comprobar
  sus SHA contra `SHA256SUMS.txt` y correr `verify-agent.ps1` sobre el ZIP
  publicado.
- El ledger `docs/release/published-versions.md` ya tiene la fila `v0.1.18`; el
  workflow de release falla si el tag no es anotado o la fila no existe.

## 8. Estado de las banderas en Vercel Production (revisión 2026-12-28)

Revisión de solo lectura sobre el proyecto `sc-sentinel-qxd8` (equipo
`scteam1`). No se activó, cambió ni borró ninguna variable.

- `vercel env ls production`: 12 variables; 4 son `FEATURE_*` y 7 de las 11
  banderas no existen en Production (ausente = apagada por defecto).
- Las 4 presentes son de tipo `Secret`: Vercel no muestra su valor (`Hidden` en
  `env ls`; `"[SENSITIVE]"` al descargar). Según los checklists de fase, se
  cargaron con valor `1`.
- Producción está en `origin/main` = `b8ef73e` (fases 0–6). Las fases 7–12
  siguen solo en commits locales; sus rutas responden 404 HTML en producción
  porque el código aún no está desplegado.

| Bandera | En Vercel Production | Estado efectivo / evidencia | Requisito antes de activar |
|---|---|---|---|
| `FEATURE_PDF` | Presente (Secret) | Activa (`1`, checklist Fase 2); PDF real verificado el 2026-12-28 | — |
| `FEATURE_TEAMS` | Presente (Secret) | Activa (`1`, checklist Fase 3); webhooks reales de Slack/Teams sin prueba | URLs de webhook no configuradas |
| `FEATURE_TRENDS` | Presente (Secret) | Activa (`1`, checklist Fase 4); `/api/trends` verificado con admin y guest | — |
| `FEATURE_MULTIDEVICE` | Presente (Secret) | Activa (`1`, checklist Fase 5); API con dos devices verificada; falta inspección visual del selector | — |
| `FEATURE_RBAC` | Ausente | Apagada por defecto (código de Fase 1 desplegado) | `SC_GUEST_DEVICE_ID` ausente en Production; sin ella el guest recibe 404 |
| `FEATURE_SIEM` | Ausente | Apagada; sonda GET `/api/ingest/siem/poll` → 404 `feature: FEATURE_SIEM` | `SIEM_WEBHOOK_URL` ausente en Production |
| `FEATURE_AUTO_UPDATE` | Ausente | Apagada; sin consumidor web en el código desplegado | Fase 7 aún no desplegada (solo commit local) |
| `FEATURE_ALERT_RULES` | Ausente | Apagada; ruta de Fase 8 aún no desplegada | 0029 aplicada en producción y Fase 8 desplegada (N2) |
| `FEATURE_PLANS` | Ausente | Apagada; solo figura en `web/lib/config/flags.ts`, sin consumidor web en `HEAD` | Definir su consumidor antes de activarla; no activar a ciegas |
| `FEATURE_ML` | Ausente | Apagada; rutas de Fase 10 aún no desplegadas | 0030 aplicada en producción y Fase 10 desplegada (N2); `OPENROUTER_API_KEY` ya presente |
| `FEATURE_OPENAPI` | Ausente | Apagada; rutas de Fase 11 aún no desplegadas | Fase 11 desplegada (N2) |

Otras variables ausentes relevantes en Production: `SC_GUEST_DEVICE_ID`,
`SIEM_WEBHOOK_URL`, `SIEM_SYSLOG_HOST`, `AUTO_UPDATE_ENABLED`,
`AUTO_UPDATE_MANIFEST_URL`; `RETENTION_*` y `EXPORT_*` usan sus valores por
defecto válidos.

Sondas GET de solo lectura del 2026-12-28 contra `https://sc-sentinel.vercel.app`:
`/api/ingest/siem/poll` → 404 JSON de `FEATURE_SIEM`; `/api/trends` → 401
(la autenticación evalúa antes de la bandera); `/api/openapi`, `/docs/api`,
`/api/alert-rules`, `/api/anomalies` y `/api/ingest/control/poll` → 404 HTML
(esas rutas no están desplegadas todavía).

Orden operativo para las restantes: primero push N2 del código de la fase y
migraciones en producción cuando aplique; después variables prerrequisito;
activar una bandera por vez con `FEATURE_*` en `1` y verificar salud; el
rollback es volver la bandera a `0` (sin deploy).

## 9. Prueba local real de webhooks/LLM y términos consultados (2026-12-29)

Prueba local con PGlite aislado (`SC_DEV_DB=pglite`, `SC_DEV_DB_DIR` en
temporal, `SC_DEV_AUTH=1`, `FEATURE_TEAMS=1`, `FEATURE_ML=1`), sin tocar Neon
ni leer valores de `.env.local`. Datos sintéticos clase A/B: 320.000 bytes y
700 paquetes en `w_local_0001`; sin IP, host real ni datos clase C.

- Webhooks: 3 `POST /api/ingest` sin token devolvieron 401; el tercero disparó
  `auth_failure_burst`. Logs: `security_alert_webhook` con `outcome=sent`,
  `attempts=1` en canales `generic` y `teams`. Estado persistido en
  `security_alert_state` (`auth_failure_burst`, `global`, ambos canales
  `sent`).
- LLM: `POST /api/ai/analyze` devolvió 200 `status=ok`; Gemini
  `gemini-3.6-flash` y `gemini-3.5-flash` respondieron 503 y la cadena cayó a
  Groq `openai/gpt-oss-120b` (`ai_provider_fallback`).
- Diagnóstico del 503 (sonda directa al SDK, 2026-12-29): `ApiError status=503`
  con `{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}`
  en ambos modelos: saturación temporal de Google, no un fallo del código. Para
  resolverlo se agregó `gemini-3.5-flash-lite` como tercer respaldo dentro de
  Gemini (respondió JSON válido en las mismas condiciones). Medido: 725 tokens de
  entrada, 1.212 de salida, 2.277 ms, `risk_level=high`, `cost_usd=0`; fila en
  `ai_insights` para `dev_local_ot`. Encabezados de cuota observados:
  `x-ratelimit-limit-requests=100`, `remaining=97`,
  `x-ratelimit-limit-tokens=8000`, `remaining=6556`.

Términos y límites consultados en fuentes oficiales el 2026-12-29:

| Proveedor | URLs consultadas | Hallazgo relevante |
|---|---|---|
| Gemini API | `https://ai.google.dev/gemini-api/terms` (redirige a `https://aistudio.google.com/docs/terms`) | En *Unpaid Services*, Google usa prompts/respuestas para mejorar productos y revisión humana; no enviar información sensible, confidencial ni personal. Solo se enviaron agregados sintéticos A/B. |
| OpenRouter | `https://openrouter.ai/terms`, `https://openrouter.ai/docs/guides/privacy/provider-logging` | Retención, registro y entrenamiento dependen del proveedor de cada endpoint; los modelos gratuitos tienen un ajuste separado. Solo apto para datos A/B no sensibles. |
| Groq | `https://console.groq.com/docs/legal`, `https://console.groq.com/docs/legal/services-agreement`, `https://console.groq.com/docs/legal/ai-policy` | Groq Services Agreement: no permite usar Inputs/Outputs para entrenar o ajustar modelos salvo permiso o instrucción explícita; el índice legal enlaza los Service Specific Terms. Los términos del sitio (`https://groq.com/terms-of-use`) son distintos del contrato de API. |
| Slack | `https://api.slack.com/main-services-agreement`, `https://docs.slack.dev/apis/web-api/rate-limits/` | Límite documentado: ~1 mensaje/segundo por canal, ráfagas cortas y `Retry-After` ante 429. La prueba local entregó por canal `generic` (no se detectó host Slack), así que los términos de Slack no se ejercitaron en esa prueba. |
| Microsoft Teams / Workflows | `https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook`, `https://learn.microsoft.com/en-us/power-automate/limits-and-config` | Conectores entrantes clásicos retirados en mayo de 2026; usar Workflows. Límite >4 req/s con backoff; no se usó conector personalizado ni licencia prémium. La prueba local entregó por el canal `teams`. |

Estado: la prueba real se hizo solo en local; la entrega real desde Vercel
Production no se verificó en esta fecha y las URLs de webhook no están
configuradas allí.

## 10. Publicación verificada (2026-12-29)

- **Neon:** `scripts/apply-migrations.mjs --dry-run` y
  `scripts/verify-migration-ledger.mjs` dieron `pendientes: 0` y sin drift;
  `0029_alert_rules.sql` y `0030_anomaly_candidates.sql` ya estaban aplicadas
  en producción desde el 2026-12-28T21:04Z.
- **Web:** `main` en `9d1c2a4`; Vercel Production sirvió el commit `9d1c2a4` en
  `sc-sentinel.vercel.app`. Banderas activas: `FEATURE_ALERT_RULES`,
  `FEATURE_ML`, `FEATURE_OPENAPI` (más las previas `PDF`, `TEAMS`, `TRENDS`,
  `MULTIDEVICE`). Sin `FEATURE_RBAC`, `FEATURE_SIEM`, `FEATURE_AUTO_UPDATE`
  ni `FEATURE_PLANS` por falta de prerrequisitos o secretos.
- **Release:** tag anotado `v0.1.18` (objeto `5c49184` sobre el commit
  `3355c68`) publicado con `workflow_dispatch` corregido en `9d1c2a4` tras
  corregir la verificación del ledger (backticks y unión de líneas en
  PowerShell). Release no borrador ni prerrequisito, publicada el
  2026-12-29T11:16:34Z, con 6 assets. SHA-256 de los 6 assets contra
  `SHA256SUMS.txt`: 0 discrepancias. `verify-agent.ps1` sobre el ZIP y el
  setup publicados: TODO CORRECTO (0 avisos). Setup Windows:
  `0364a540d40c4bcc4256f260ad67f2216c5c770249b5fb01d97ac1e424938e12`.
- **Pruebas reales en producción pendientes:** webhooks y LLM desde Vercel
  Production no se probaron en esta fecha. El LLM se verificó el 2026-12-30
  (sección 11); los webhooks siguen pendientes porque las URLs no están
  configuradas en Vercel Production.

## 11. Llamadas reales de IA en producción (2026-12-30)

- **Despliegue:** `main` y `origin/main` en `3f80fd8`; Vercel Production
  `sc-sentinel.vercel.app` sirvió el deployment
  `sc-sentinel-qxd8-7a6v74x6j-scteam1.vercel.app`
  (`dpl_2xc4hN7GKsGLs7kq9G9GXGvsMpKj`) con `Commit: 3f80fd8`.
- **Chat real (`POST /api/chat`):** sesión guest obtenida con
  `POST /api/auth/guest-login {}` (200, `role=guest`, cookie `sc_guest`); chat
  `200 text/event-stream` con eventos `meta`, 3 `token` y `done` en 6.986 ms.
  `meta` anunció `gemini-3.6-flash`; el log registró
  `ai_rate_limited target=gemini:gemini-3.6-flash cooldown_ms=60000` y el
  stream terminó con `gemini-3.5-flash` (`tokens_used=1000`,
  `execution_time_ms=5268`). El fallback por modelo funcionó dentro del mismo
  proveedor.
- **Análisis real (`POST /api/ai/analyze?lang=en`):** autenticado con header
  `x-sc-admin-secret` (valor leído en memoria, nunca impreso); `200`,
  `status=ok`, `model=gemini-3.5-flash-lite`, `language=en`,
  `risk_level=medium`, `summary_len=514`, `findings_count=3`, 2.646 ms. Logs
  del request: `ai_rate_limited target=gemini:gemini-3.5-flash cooldown_ms=60000`,
  `ai_call provider=gemini model=gemini-3.5-flash-lite ok=true input_tokens=1155
  output_tokens=371 latency_ms=1799` y `admin_secret_used outcome=allowed`.
- **Medido / no medido:** las llamadas reales confirman el fallback automático
  por modelo ante 429 en producción. La apertura del circuit breaker por dos
  fallos de disponibilidad consecutivos y el half-open se verificaron con
  tests unitarios y una sonda local de dos llamadas; no se forzó un fallo real
  de dos intentos en producción.
- **Sigue pendiente:** configurar `SECURITY_ALERT_WEBHOOK_URL` y
  `SECURITY_ALERT_TEAMS_WEBHOOK_URL` en Vercel Production y probar la alerta
  real; activar `FEATURE_RBAC`, `FEATURE_SIEM`, `FEATURE_AUTO_UPDATE` o
  `FEATURE_PLANS` requiere sus prerrequisitos. El tag `v0.1.18` permanece en
  `3355c68`; estos commits web viven en `main`.
