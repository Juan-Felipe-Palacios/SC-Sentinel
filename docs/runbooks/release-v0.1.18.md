# Runbook — Release v0.1.18

Release única con once mejoras (fases 0–11). Todas las migraciones son aditivas
(`0025`–`0030`) y todas las banderas `FEATURE_*` de la web quedan apagadas por
defecto. El rollback es bandera apagada + versión anterior de la web.

## 1. Inventario de commits locales (base `origin/main` = `60aeb7a`)

Criterio: se publican todos juntos en el push N2; no hay commits a descartar.

| Commit | Fase | Alcance |
|---|---|---|
| `3b293ea` | 5 | `resolveDeviceScope`, baja con `daily_trends` y bandera |
| `847473e` | 6 | cola SIEM, drenaje y poll/ack tras `FEATURE_SIEM` |
| `d17d4d7` | 5 | propagación de `device_id` en UI/API, selector y agregados |
| `b8ef73e` | 6 | topes SIEM, productores, ownership y agente syslog |
| `b7e76be` | 7 | manifiesto y auto-update con verificación y rollback |
| `b4fdd76` | 8 | reglas de alerta configurables, motor y CRUD admin |
| `0cde908` | 9 | valida `RETENTION_*`/`EXPORT_*` al arrancar y los aplica |
| `e6a33b4` | 10 | línea base local, anomalías y control de baseline |
| `2e07a8d` | 11 | contrato OpenAPI 3.1, visor `/docs/api` y CSP mínima |
| (este commit) | 12 | versión 0.1.18, changelog, ledger, runbooks y atlas |

`main` se congela durante la release. No se despliega desde un árbol con commits
sin empujar.

## 2. Precondiciones

- Gates de la sección 5 en verde.
- Migraciones `0025`–`0030` aplicadas primero en una rama Neon (N3) y luego en
  producción con N3 explícito. No aplicar migraciones sin ese plan aprobado.
- Push, tag anotado y release requieren N2 («dale» explícito).

## 3. Orden de despliegue

1. **Web primero** (tolerante): desplegar la web con las banderas apagadas.
   Aplicar migraciones aditivas `0025`–`0030` según el procedimiento de
   `docs/operations/deployment.md`; `0028` ya está en producción.
2. **Banderas**: activar una a una y verificar salud:
   `FEATURE_RBAC`, `FEATURE_PDF`, `FEATURE_TEAMS`, `FEATURE_TRENDS`,
   `FEATURE_MULTIDEVICE`, `FEATURE_SIEM`, `FEATURE_AUTO_UPDATE`,
   `FEATURE_ALERT_RULES`, `FEATURE_PLANS`, `FEATURE_ML`, `FEATURE_OPENAPI`.
3. **Agente después**: publicar `v0.1.18` y actualizar agentes con
   `scripts/deploy-agent-service.ps1` o auto-update opt-in.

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
cd web && pnpm typecheck && pnpm lint && pnpm test && pnpm build
node scripts/check-migrations-journal.mjs
node scripts/validate-contracts.js
pwsh -File scripts/check-doc-versions.ps1
pwsh -File scripts/tests/apply-agent-update.Tests.ps1
```

## 6. Rollback

| Bloque | Rollback |
|---|---|
| Web | Redeploy de la versión anterior; las migraciones aditivas se conservan. |
| Banderas | `FEATURE_*=0`; no requiere deploy. |
| ML / anomalías | `FEATURE_ML=0` y `[ml] enabled=false`; retención limpia las tablas en 30 días. |
| SIEM | `FEATURE_SIEM=0` y quitar `SIEM_SYSLOG_HOST`; `siem_outbox` se poda en 7 días. |
| Auto-update | `AUTO_UPDATE_ENABLED=false` o `[auto_update] enabled=false`; volver al binario anterior con `deploy-agent-service.ps1 -Mode Rollback`. |
| Base de datos | `0025`–`0030` son aditivas; no requieren down. Si hiciera falta, borrar solo tras N4. |
