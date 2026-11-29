# Plan preparado (sin ejecutar): rebuild + restart del agente — paso A

**Proyecto:** SC-Sentinel
**Autor:** agente (ingeniero senior SC-Sentinel)
**Fecha:** 2026-11-28
**Estado:** **ejecución intentada el 2026-11-28 y bloqueada** en el paso 3 (drenaje) por un device sin enrolar. Ver §8.
**Objetivo del paso A:** poner en ejecución el código ya en `main` (commit `879c9a6` y posteriores) que cambia `SYNC_INTERVAL` de 1 s a 900 s y drena todo el spool en cada sync, para que el compute de Neon pueda suspenderse entre syncs.

---

## 1. Qué ya está hecho (no requiere acción)

- Código en `main`: `agent/crates/sc-agent/src/main.rs`
  - `sync_interval()` devuelve 900 s por defecto, sobrescribible con `SC_SYNC_INTERVAL_SECS` (mínimo 60 s).
  - `sync_pass()` drena todo el spool en un bucle interno (`while` con `next_batch(10)` hasta vacío o error).
- Gates del código: `cargo fmt --check`, `clippy -D warnings`, `cargo test --workspace` (pendientes de correr en este árbol; el código ya pasó en CI/local según el plan).
- El **binario actualmente en ejecución** en Windows (si hay uno) fue compilado **antes** de este cambio → sigue sincronizando cada 1 s y mantiene el compute despierto. Por eso hay que rebuild + restart.

## 2. Precondiciones (verificar antes de ejecutar)

1. **Autorización explícita del propietario** ("dale" para N3): rebuild + restart del servicio Windows del agente. Sin eso, no ejecutar.
2. Estar en la máquina Windows del propietario, en la carpeta `agent/` del repo (`D:\ProyectosWeb\SC-Sentinel\agent`).
3. Npcap runtime instalado: `C:\Windows\System32\Npcap\wpcap.dll` debe existir. Si no, instalar desde https://npcap.com/#download (no se puede hacer en silencio).
4. Npcap SDK disponible en `agent\.tools\npcap-sdk` (el script lo descarga si falta).
5. `rustc`/`cargo` en `PATH` (o `%USERPROFILE%\.cargo\bin`).
6. Archivos de identidad del device presentes y con contenido:
   - `agent\config\.device-token` (una línea, sin comillas, empieza por `sc_`).
   - `agent\config\.device-id` (formato `dev_<uuid>`) **o** pasar `-DeviceId dev_<uuid>` la primera vez.
   - `agent\config\sc-agent.toml` (si no existe, el script lo copia desde el `.sample`).
7. No debe haber otra instancia del agente corriendo con más privilegios que la consola (el script se niega a arrancar otra si detecta una bloqueada). Verificar con `Get-Process sc-sentinel-agent`.
8. El device enrolado en el tenant (dashboard) y su token vigente. Si el token rotó, el agente falla con 401/403 y no sincroniza.

## 3. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Dos agentes sobre el mismo device duplican ventanas en el dashboard | El script detiene instancias del mismo árbol antes de compilar; si una corre como admin y no se puede parar, aborta sin arrancar otra. |
| Cierre forzado pierde la ventana en curso (<30 s) | Lo ya volcado al spool se envía al siguiente arranque; el drenaje final tiene tope de 5 s (`DRAIN_TIMEOUT`). |
| Cambio de clave HMAC rompe `host_key` del historial | No se toca `config/.host-key` ni `SC_HMAC_KEY`; conservar el archivo. |
| Build falla por SDK faltante | El script descarga el Npcap SDK si no está; si falla, aborta con mensaje claro. |
| `cargo` usa binario viejo por `mtime` (trampa documentada en README) | Si los tests fallan con código correcto en disco, forzar `cargo clean -p sc-config -p sc-geo -p sc-agent` antes de depurar. |

## 4. Pasos exactos (ejecutar en orden)

### 4.1 Verificación previa del código (gates Rust)

Desde `agent/`:

```powershell
# 1) Formato
cargo fmt --check

# 2) Lints (warnings son error)
cargo clippy --workspace -- -D warnings

# 3) Tests del workspace
cargo test --workspace
```

Criterio de éxito: los tres comandos con código de salida 0. Si alguno falla, **no continuar** hasta corregir (el problema sería de código, no de entorno).

> Nota: si `cargo test` falla con un valor que sí está en el fichero, aplicar la trampa de `mtime` del README (`cargo clean -p sc-config -p sc-geo -p sc-agent` y reintentar) antes de depurar el código.

### 4.2 Rebuild + restart (vía script)

Desde `agent/` en PowerShell:

```powershell
# Primera vez (o si cambió el device id):
.\scripts\restart-agent.ps1 -DeviceId dev_<uuid>

# Arranques siguientes (device id y token ya guardados):
.\scripts\restart-agent.ps1

# Forzar otro adaptador o no recompilar:
.\scripts\restart-agent.ps1 -InterfaceName 'Ethernet'
.\scripts\restart-agent.ps1 -SkipBuild -WaitSeconds 40
```

El script hace, en orden:
1. Resuelve device id (parámetro / `config/.device-id` / `SC_SENTINEL_DEVICE_ID`) y token (`config/.device-token`); nunca imprime el token.
2. Detiene cualquier `sc-sentinel-agent.exe` del mismo árbol (libera el `.exe`).
3. Asegura el Npcap SDK en `.tools\npcap-sdk` y compila con `--features sc-capture/live` (`LIBPCAP_VER=1.0.0`, `LIBPCAP_LIBDIR=...Lib\x64`).
4. Detecta la interfaz de captura siguiendo la ruta por defecto (`0.0.0.0/0`).
5. Arranca el agente en segundo plano con logs en `logs/` y verifica que siga vivo y sincronizando.

### 4.3 Verificación manual post-restart

1. Confirmar que el proceso sigue vivo:
   ```powershell
   Get-Process sc-sentinel-agent
   ```
2. Revisar el log de arranque (ruta impresa por el script, `logs\sc-agent-<timestamp>.out.log`):
   - Debe aparecer `GeoIP: base GeoLite2 cargada` (o el aviso de `NoLookup`, aceptable).
   - No debe aparecer `InterfaceNotFound`, `necesita enrolarse`, `captura live no compilada`, `error de lectura`.
3. Comprobar el endpoint local de estado (si está activo): `http://127.0.0.1:8387/status` (o el puerto en `SC_STATUS_ADDR`); verificar que `sync` refleja el nuevo intervalo y que el spool drena (`pending=0` tras cada sync).
4. Verificar en el dashboard que las ventanas siguen llegando (con hasta 15 min de retraso) y que no hay duplicados.
5. Medir `active_time` en Neon API a los 7 días y al cierre del mes (objetivo ≤ 320 h/mes en el branch de producción).

### 4.4 Verificación del efecto sobre CU-horas (no inmediata)

- El efecto real sobre el consumo solo se mide con `active_time_seconds` del branch de producción vía Neon API, a los 7 y 30 días.
- Objetivo: ≤ 320 h/mes (80 CU-hr a 0,25 CU).
- Si a los 7 días el `active_time` no baja respecto al ciclo anterior, revisar que el binario en ejecución sea el nuevo (comparar `agent_version` en el dashboard / `CARGO_PKG_VERSION`) y que no haya otra instancia vieja corriendo.

## 5. Rollback

Si el nuevo comportamiento causa problemas (visibilidad en nube con >15 min de retraso inaceptable, spool que no drena, etc.):

1. Revertir el commit del cambio de `SYNC_INTERVAL` y del bucle de drenaje en `agent/crates/sc-agent/src/main.rs` (commits `879c9a6` y posteriores que toquen ese archivo).
2. Rebuild + restart con el mismo script (`.\scripts\restart-agent.ps1`).
3. El agente vuelve a sync cada 1 s (comportamiento anterior). El compute de Neon volverá a no suspenderse → consumo alto; considerar aplicar D (límite de consumo, ya aplicado) como red de seguridad.

Alternativa sin rebuild: fijar `SC_SYNC_INTERVAL_SECS=60` (mínimo) en el entorno del servicio para acortar el intervalo sin recompilar. No restaura el comportamiento original de 1 s, pero reduce el retraso.

## 6. Autorización y trazabilidad

- **Nivel:** N1 (código, ya en `main`) + N3 (rebuild + restart del servicio Windows). El código está autorizado por el bundle A+B+C+D aprobado el 2026-11-28; el rebuild/restart requiere "dale" explícito del propietario en el momento de ejecutar.
- **No se ejecuta en este documento:** este archivo solo prepara el procedimiento. La ejecución queda pendiente de la autorización del propietario.
- **Commit asociado al código:** `879c9a6` (y posteriores) en `main`.
- **Relación con el plan:** `docs/mejoras/Neon_DB/plan-reduccion-cu-horas.md` §4.A, §5 (paso 4), §8, §9.

## 7. Checklist de ejecución (para marcar al correr)

- [x] Autorización explícita del propietario recibida ("dale" para N3, 2026-11-28).
- [x] Precondiciones §2 verificadas (cargo 1.99.1, Npcap runtime y SDK, `.device-token`/`.device-id`/`sc-agent.toml` presentes).
- [x] Gates Rust §4.1 en verde (fmt, clippy, test — ver §8).
- [ ] Rebuild + restart §4.2 completado sin errores → **bloqueado**: `ABORTA (16)` en el paso 3; el binario instalado no cambió.
- [ ] Verificación manual §4.3 OK (proceso vivo, log sin errores, spool drena) → **no**: el sync devuelve 401/403 (device sin enrolar) desde ≥ 2026-11-26.
- [ ] Medición de `active_time` a los 7 días registrada.
- [ ] Medición de `active_time` a los 30 días registrada; objetivo ≤ 320 h/mes confirmado.
- [ ] Entrada en el plan (`plan-reduccion-cu-horas.md` §4.A) actualizada de "código listo" a "ejecutado y verificado" con fechas.

---

## 8. Ejecución del 2026-11-28 — bloqueada

**Qué se hizo:**

1. `cargo fmt --check` → 0; `cargo clippy --workspace -- -D warnings` → 0; `cargo test --workspace` → 0 (todas las líneas `test result: ok`, 0 fallos, 1 ignorado).
2. Build de release con `--features sc-capture/live` vía `agent/scripts/restart-agent.ps1` → binario nuevo `sha256 FDEAB6EB…` (9 182 208 B, 2026-11-28T23:50Z).
3. `scripts/deploy-agent-service.ps1 -DryRun` (elevado) → `VEREDICTO: Deploy puede ejecutarse`: `.bak` verificado (`sha DD90ACDE…` = su `.sha256`), ACL de la carpeta segura (dueño BUILTIN\Administradores), instalado `sha 9E36512E…`.
4. `scripts/deploy-agent-service.ps1` (elevado, modo real) → **`ABORTA (16): el drenaje no confirmo spool_flushed pending=0; no se copio nada`**. El script reintentó el arranque: servicio `Running`, `sha instalado 9E36512E…` (sin cambios).

**Causa raíz (previa, no causada por este cambio):** el device no está enrolado. El log del servicio (`C:\ProgramData\SC-Sentinel\logs\agent.log`) repite `sync: el device necesita enrolarse; batches retenidos en el spool` desde al menos `2026-11-26T06:17:33Z`; en las últimas 4 000 líneas: 3 982 ocurrencias, 0 `sync_confirmed`. Sin drenaje posible, la compuerta `spool_flushed pending=0` del paso 3 nunca se cumple.

**Efecto lateral registrado:** el despliegue abortado rotó el respaldo: el `.bak` anterior (`sha DD90ACDE…`) quedó como `sc-sentinel-agent.exe.bak-20261128214020` y el nuevo `.bak` es el binario instalado (`sha 9E36512E…`, verificado). No se borró nada.

**Cómo desbloquear:** (1) el propietario enrola/re-enrola el device y aplica el token nuevo (GUI o dashboard; el token no viaja por chat, §5.5); (2) confirmar que el spool drena (`spool_flushed pending=0`); (3) repetir `deploy-agent-service.ps1 -DryRun` y luego el modo real; (4) medir `active_time` a los 7 y 30 días.

**Nota sobre el procedimiento:** `agent/scripts/restart-agent.ps1` arranca una instancia en modo usuario que choca con el servicio de Windows `SC-Sentinel-Agent` (dos agentes sobre el mismo device, puerto 8387 ocupado y token distinto). Para el servicio instalado, el camino oficial es `scripts/deploy-agent-service.ps1`.