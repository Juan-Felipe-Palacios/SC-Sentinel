# Runbook — Auto-update del agente (Fase 7)

Actualización opt-in del agente desde un manifiesto estático de la última
release. Por defecto está desactivada (`AUTO_UPDATE_ENABLED=false`).

## 1. Manifiesto

URL por defecto:
`https://github.com/Juan-Felipe-Palacios/SC-Sentinel/releases/latest/download/auto-update.json`.

```json
{
  "version": "0.1.18",
  "url": "https://github.com/.../sc-sentinel-agent-v0.1.18-windows-x64.zip",
  "sha256": "<hex>",
  "size": 12345678,
  "published_at": "2026-12-28T00:00:00Z"
}
```

Reglas: HTTPS obligatorio, sin campos desconocidos, `sha256` hex de 64 y
`size` coincidente. El agente rechaza manifiestos inválidos.

## 2. Configuración

```toml
[auto_update]
enabled = true
manifest_url = "https://github.com/Juan-Felipe-Palacios/SC-Sentinel/releases/latest/download/auto-update.json"
```

Variables: `AUTO_UPDATE_ENABLED`, `AUTO_UPDATE_MANIFEST_URL`. La web expone la
bandera `FEATURE_AUTO_UPDATE` (apagada por defecto) para la UI asociada.

## 3. Flujo seguro

1. Descarga el ZIP a temporal y verifica SHA-256 y tamaño.
2. Valida la estructura del ZIP antes de extraer.
3. Respalda el binario actual en la carpeta protegida
   (`C:\ProgramData\SC-Sentinel\backup`, ACL SYSTEM/Administradores) con su
   `.sha256`.
4. Detiene el servicio con drenaje verificado, reemplaza el binario y arranca.
5. Health check (`/status` y sync confirmado). Si falla, restaura el respaldo y
   vuelve a arrancar.

Scripts: `scripts/apply-agent-update.ps1` (y pruebas Pester en
`scripts/tests/apply-agent-update.Tests.ps1`) y
`scripts/deploy-agent-service.ps1` para despliegue manual con
`-Mode Rollback`.

## 4. Rollback y límites

- Rollback manual: `deploy-agent-service.ps1 -Mode Rollback` restaura el `.bak`
  firmado.
- Rollback masivo: `AUTO_UPDATE_ENABLED=false` (o `[auto_update] enabled=false`)
  y reiniciar el servicio.
- Limitación: la confianza depende del origen HTTPS de GitHub Releases y del
  SHA-256 publicado en el manifiesto; un origen comprometido puede firmar un
  manifiesto falso. Por eso el opt-in es explícito y el respaldo local se
  conserva antes de reemplazar.
