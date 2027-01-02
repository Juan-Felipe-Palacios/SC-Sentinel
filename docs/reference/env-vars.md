# Referencia — variables de entorno

Consolidado desde `web/.env.example`, `docs/security/audit-2026-11-09.md` Anexo A y `agent/config/sc-agent.toml`. Los valores reales nunca se commitean (`.env*` en `.gitignore`).

## Web (Vercel)

| Variable | Obligatoria en prod | Uso |
|---|---|---|
| `DATABASE_URL` | sí | Neon Postgres (rol sin DDL en runtime) |
| `ADMIN_SECRET` | sí | contraseña del panel + bearer de tooling (≥24 chars) |
| `SC_SESSION_SECRET` | sí | firma HS256 de `__Host-sc_session` (producción) / `sc_session` (dev/test) y `sc_guest` (≥32 chars, distinto de ADMIN_SECRET) |
| `CRON_SECRET` | sí | `/api/cron/cleanup` y `/api/ai/cron` |
| `NEXT_PUBLIC_APP_URL` | sí | origen público de la app |
| `SC_GUEST_DEVICE_ID` | sí (H2) | device expuesto a la demo; sin allowlist no hay demo en prod |
| `DEFAULT_DEVICE_ID` | no | fallback si falta `SC_GUEST_DEVICE_ID` (solo dev) |
| `SC_INGEST_DEV_TOKEN` | no (dev) | token explícito para el fallback local de `/api/ingest`; sin valor por defecto y distinto de `sc-sentinel-dev-token` (nunca en prod) |
| `SC_DEV_AUTH` | no (dev) | habilita bypasses de admin locales (`SC_DEV_AUTH=1`); ya no habilita `/api/ingest` |
| `TRUST_PROXY` | no | `1` solo si la app está detrás de un proxy propio que sobrescribe `X-Forwarded-For`/`X-Real-IP`; sin esto la IP de rate limit es `unknown`. En Vercel se detecta con `VERCEL=1` |
| `CSP_ENFORCE` | no | `1` aplica la CSP con nonce (`Content-Security-Policy`) en el entorno donde se defina; sin la variable, fuera de desarrollo solo se emite `Content-Security-Policy-Report-Only` hacia `/api/csp-report` (P2). Ver `docs/security/csp-nonce-plan.md` |
| `OPENROUTER_API_KEY` / `GEMINI_API_KEY` / `GROQ_API_KEY` | recomendada ≥1 | cadena IA (Gemini → OpenRouter → Groq) |
| `AI_PROVIDER` | no | proveedor primario (`openrouter`\|`gemini`\|`groq`) |
| `AI_MODELS` | no | modelos del primario (coma-separados) |
| `AI_DAILY_CALL_BUDGET` | no | filas/día en `ai_insights` (0 = sin límite) |
| `TRUST_ALERT_WEBHOOK_URL` | no | alerta de fuga de Trust Page (HTTPS) |
| `INGEST_ALERT_WEBHOOK_URL` | no | aviso de silencio del ingest, uno por episodio (solo HTTPS; sin loopback, privadas ni link-local). Lo dispara el cron de IA (`/api/ai/cron`) |
| `SECURITY_ALERT_WEBHOOK_URL` | no | alertas de seguridad desde la nube tras el sync (§3, D10): `auth_failure_burst`, `device_reenrollment_required`, `spool_overflow`. Mismas guardas que el resto de webhooks; URL secreta |

## Agente (nodo del cliente)

| Variable | Uso |
|---|---|
| `SC_INGEST_TOKEN` | Bearer para `/api/ingest` (SHA-256 en DB) |
| `SC_INGEST_URL` | override de `ingest.url` |
| `SC_SPOOL_PATH` | override de `spool.path` |
| `SC_SPOOL_MAX_BYTES` | override de `spool.max_bytes` |
| `SC_LOG` | override de `log.level` |
| `SC_HMAC_KEY` | clave HMAC de `host_mark` (precedencia sobre `privacy.hmac_key_file`; si falta, se usa el archivo o se genera y persiste en el primer arranque) |
| `SC_OT_HMAC_KEY` | clave HMAC separada para `host_key` OT (precedencia sobre `ot.host_key_file`; nunca reutilizar `SC_HMAC_KEY`) |
| `SC_ANONYMIZE_HOSTS` | override booleano de `privacy.anonymize_hosts` (`true` oculta `ip_display`; `false` por defecto) |
| `SC_DISCOVERY_ENABLED` | override booleano de `discovery.enabled` (`true`/`false`; `false` por defecto) |
| `SC_DISCOVERY_MODE` | override de `discovery.mode` (`passive` o `active`) |
| `SC_DISCOVERY_INTERFACES` | lista separada por coma de interfaces `\Device\NPF_{GUID}`; vacía ⇒ descubrimiento deshabilitado |
| `SC_DISCOVERY_ACTIVE_SUBNETS` | lista separada por coma de subredes IT permitidas para `mode = active` |
| `SC_DISCOVERY_OUI_CACHE` | override de `discovery.oui_cache` |
| `SC_DISCOVERY_HOST_KEY_FILE` | override de `discovery.host_key_file` (clave HMAC propia; nunca reutiliza `SC_HMAC_KEY` ni `SC_OT_HMAC_KEY`) |
| `SC_DISCOVERY_LOCAL_DB` | override de `discovery.local_db` (SQLite local del inventario) |
| `SC_DISCOVERY_MAX_DEVICES` | override de `discovery.max_devices` (1–2048) |
| `SC_DISCOVERY_ADVERT_REPORT_HOURS` | override de `discovery.advert_report_hours` (horas entre re-anuncios) |
| `SC_DISCOVERY_HMAC_KEY` | clave HMAC propia del dominio de descubrimiento (precedencia sobre `discovery.host_key_file`; nunca reutilizar `SC_HMAC_KEY` ni `SC_OT_HMAC_KEY`) |

### Claves TOML del agente (`config/sc-agent.toml`)

Las rutas relativas se resuelven respecto del directorio del `config.toml`.

| Clave | Default | Uso |
|---|---|---|
| `privacy.anonymize_hosts` | `false` | `true` oculta la IP real del host (`ip_display = null`); `SC_ANONYMIZE_HOSTS` la sobrescribe |
| `privacy.hmac_key_env` | `SC_HMAC_KEY` | nombre de la variable de entorno con la clave HMAC de `host_mark` |
| `privacy.hmac_key_file` | `./.host-key` | archivo de respaldo de la clave HMAC; no versionar |
| `ot.host_key_env` | `SC_OT_HMAC_KEY` | nombre de la variable de entorno con la clave HMAC OT |
| `ot.host_key_file` | `./ot/.host-key` | archivo de respaldo de la clave HMAC OT; no versionar |
| `discovery.enabled` | `false` | opt-in del descubrimiento de dispositivos LAN |
| `discovery.mode` | `passive` | `passive` o `active` (`active` exige `active_subnets` no vacía y ADR-0041) |
| `discovery.interfaces` | `[]` | interfaces `\Device\NPF_{GUID}`; vacío ⇒ `enabled=false` con aviso, nunca «todas» |
| `discovery.active_subnets` | `[]` | allowlist IT explícita para `mode = "active"` |
| `discovery.host_key_env` | `SC_DISCOVERY_HMAC_KEY` | variable de entorno con la clave HMAC propia de descubrimiento |
| `discovery.host_key_file` | `./discovery/.host-key` | archivo de respaldo de la clave HMAC de descubrimiento; no versionar |
| `discovery.local_db` | `C:/ProgramData/SC-Sentinel/discovery/devices.sqlite` | SQLite local del inventario (clase C completa en el nodo) |
| `discovery.max_devices` | `2048` | techo duro de dispositivos |
| `discovery.advert_report_hours` | `24` | horas entre re-anuncios de un dispositivo al sync |

Precedencia de claves HMAC: variable de entorno indicada por `*_key_env` → archivo
indicado por `*_key_file` → clave nueva generada y persistida en el primer arranque.
Cambiar la clave rompe la continuidad de los `host_key` históricos. Los valores reales
nunca se commitean ni se imprimen.

## Rotación

Rotar invalida sesiones/tokens según el caso. Ver `docs/runbooks/rotate-device-token.md` y `docs/security/audit-2026-11-09.md` Anexo A. Generar valores con `openssl rand -base64 48`.