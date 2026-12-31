# Runbook — Auto-update del agente y de la GUI (Fase 7)

Actualización opt-in del agente y de `sc-gui.exe` desde un manifiesto estático
de la última release. Por defecto está desactivada
(`AUTO_UPDATE_ENABLED=false`). El botón «Buscar actualización» de Ajustes
(`sc-gui.exe`) puede disparar un ciclo manual aunque el opt-in esté apagado,
con las mismas verificaciones.

## 1. Manifiesto

URL por defecto:
`https://github.com/Juan-Felipe-Palacios/SC-Sentinel/releases/latest/download/auto-update.json`.

```json
{
  "version": "0.1.19",
  "url": "https://github.com/.../sc-sentinel-agent-v0.1.19-windows-x64.zip",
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
2. Valida la estructura del ZIP antes de extraer; debe contener
   `sc-sentinel-agent.exe` y `sc-gui.exe`.
3. Respalda ambos binarios actuales en la carpeta protegida
   (`%ProgramData%\SC-Sentinel\backup`, ACL SYSTEM/Administradores) con su
   `.sha256`: `sc-sentinel-agent.exe.bak` y `sc-gui.exe.bak` (si la GUI aún no
   existía, se registra que no había respaldo previo).
4. Espera a que `sc-gui.exe` esté cerrado (máximo 15 s; si sigue abierto,
   termina con código 18 sin tocar binarios ni servicio).
5. Detiene el servicio con drenaje verificado, reemplaza ambos binarios con
   staging y verificación SHA-256 y arranca.
6. Health check (`/status` y sync confirmado). Si la sustitución, el arranque o
   el health check fallan, restaura ambos respaldos (o quita la GUI nueva si
   antes no existía) y vuelve a arrancar.

Rutas: el helper deriva la carpeta de instalación de su propia ubicación
(`<InstallDir>\tools\apply-agent-update.ps1`), la GUI de
`<InstallDir>\sc-gui.exe`, los datos de `%ProgramData%\SC-Sentinel` y el
endpoint de `SC_STATUS_ADDR` (default `127.0.0.1:8387`). Solo se pasa
`-DataDir` si el agente usa un directorio de datos distinto del default. La
tarea `schtasks /ST` se calcula en hora **local** de Windows (no UTC) y se
lanza de inmediato con `/Run`.

Scripts: `scripts/apply-agent-update.ps1` (y pruebas Pester en
`scripts/tests/apply-agent-update.Tests.ps1`) y
`scripts/deploy-agent-service.ps1` para despliegue manual con
`-Mode Rollback`.

## 4. Botón «Buscar actualización» en `sc-gui.exe`

Ajustes → Servicio → **Buscar actualización**. La GUI envía
`POST /update-now` al endpoint loopback del agente (mismo `SC_STATUS_TOKEN`
opcional que `/sync-now`; 202 aceptado, 401 token incorrecto, 404 agente
anterior sin endpoint). El agente publica el progreso en `/status` con
`update_state` (`idle`, `checking`, `downloading`, `scheduled`, `up_to_date`,
`updated`, `failed`), `update_version` y `update_message`.

El ciclo manual hace exactamente las mismas validaciones que el periódico
(manifiesto HTTPS público, tamaño, SHA-256, `verify-agent.ps1` y helper
privilegiado) y funciona con `[auto_update] enabled = false`; el ticker
periódico de 24 h sigue siendo solo opt-in. Cuando el estado pasa a `scheduled`,
la GUI avisa y se cierra a los ~2 s para que el helper pueda reemplazar
`sc-gui.exe`; si sigue abierta a los 15 s, el helper falla con código 18.

## 5. Rollback y límites

- Rollback manual: `deploy-agent-service.ps1 -Mode Rollback` restaura el `.bak`
  firmado del agente; para la GUI, copiar `backup\sc-gui.exe.bak` sobre
  `<InstallDir>\sc-gui.exe` y comprobar su `.bak.sha256`.
- Rollback automático: el helper restaura ambos binarios desde su `.bak` y
  arranca el servicio; si eso falla, termina con código 17.
- Rollback masivo: `AUTO_UPDATE_ENABLED=false` (o `[auto_update] enabled=false`)
  y reiniciar el servicio; el botón manual de la GUI seguirá disponible.
- Limitación: la confianza depende del origen HTTPS de GitHub Releases y del
  SHA-256 publicado en el manifiesto; un origen comprometido puede firmar un
  manifiesto falso. Por eso el opt-in es explícito y el respaldo local de ambos
  binarios se conserva antes de reemplazar.
