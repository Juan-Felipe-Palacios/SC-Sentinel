# Runbook — Configurar la blacklist del agente en Windows

**Fecha:** 2026-12-13
**Estado:** vigente
**Alcance:** nodo Windows con el servicio `SC-Sentinel-Agent` instalado. Solo lectura del
estado del servicio; la escritura del `config.toml` la hace `scripts/configure-blacklist.ps1`
y el reinicio del servicio es N3 (requiere autorización explícita).

## Qué hace el script

`scripts/configure-blacklist.ps1` edita la sección `[detection]` de
`C:\ProgramData\SC-Sentinel\config\config.toml` para fijar dos claves:

- `blacklist_url = "<URL>"`: feed de IPs que el agente descarga y cachea en el nodo.
- `blacklist_refresh_hours = <N>`: `0` = solo al arrancar; `>= 2` = refresco periódico.

El agente fusiona después las tres capas con precedencia `managed > upstream > local`
(ADR-0027 y `docs/plans/plan-blacklist-bitwire.md` §7.0). El script no descarga el feed ni
reinicia nada: solo deja la configuración escrita y verificada.

## Requisitos

- Windows PowerShell 5.1 o superior (`pwsh` 7 también sirve).
- Consola elevada si `-ConfigPath` apunta a `C:\ProgramData\...` y no se usa `-DryRun`.
- Resolución DNS del host de la URL (se valida antes de escribir).

## Parámetros

| Parámetro | Valor por defecto | Notas |
|---|---|---|
| `-ConfigPath` | `C:\ProgramData\SC-Sentinel\config\config.toml` | Ruta del `config.toml` del servicio. |
| `-BlacklistUrl` | `https://raw.githubusercontent.com/bitwire-it/ipblocklist/main/inbound.txt` | Solo HTTPS y destinos públicos. |
| `-RefreshHours` | `2` | Entero de 0 a 168; `1` se rechaza a propósito. |
| `-DryRun` | — | Muestra los cambios previstos sin respaldar ni escribir. |

## Uso

1. Ensayo sin escribir (N0/N1):

   ```powershell
   pwsh ./scripts/configure-blacklist.ps1 -DryRun
   ```

2. Aplicación real, en consola elevada (N3):

   ```powershell
   pwsh ./scripts/configure-blacklist.ps1
   ```

3. Cambiar de feed o de intervalo:

   ```powershell
   pwsh ./scripts/configure-blacklist.ps1 -BlacklistUrl 'https://ejemplo.example/lista.txt' -RefreshHours 6 -DryRun
   ```

## Qué valida antes de escribir

- `-RefreshHours` entero entre 0 y 168 y distinto de 1 (el refresco horario no está soportado
  por el diseño de sync; ver `docs/plans/plan-blacklist-bitwire.md` §7).
- URL absoluta y con esquema `https`.
- Rechazo de loopback y de rangos privados o reservados, tanto en IPv4 (0/8, 10/8, 127/8,
  169.254/16, 172.16/12, 192.168/16) como en IPv6 (fc00::/7, fe80::/10, ::1, ::).
- Existencia del archivo de configuración y de la sección `[detection]` (la crea si falta).

## Qué escribe

- Respaldo previo en la misma carpeta: `config.toml.bak-blacklist-<AAAAMMDDTHHMMSSZ>` (UTC).
- Reemplazo o inserción de las dos claves **solo dentro de** `[detection]`, conservando el
  resto de líneas, el fin de línea original (CRLF o LF) y el salto final.
- Escritura UTF-8 sin BOM.
- Verificación posterior releyendo el archivo: si las claves no quedan dentro de
  `[detection]`, termina con código 1 e indica el respaldo.

## Códigos de salida

| Código | Significado |
|---|---|
| 0 | Sin cambios o escritura y verificación correctas. |
| 1 | Fallo de verificación posterior (restaurar el respaldo indicado). |
| 2 | Parámetro inválido (horas, URL, esquema o destino no permitido). |

## Después de aplicar

```powershell
# N3: reiniciar el servicio
Restart-Service SC-Sentinel-Agent
# Verificación (solo lectura)
Invoke-RestMethod http://127.0.0.1:9998/status
```

En `/status` se comprueba que la blacklist informa entradas y que, tras el primer refresco,
no aparece `last_error` de blacklist. Si aparece `blacklist: <n> líneas descartadas`, el feed
trae líneas inválidas: el agente las descarta y lo reporta, no aborta.

## Qué queda abierto

- El reinicio del servicio es N3; este script no lo hace.
- El feed de `bitwire-it/ipblocklist` es dato externo con restricción de uso comercial y
  `CC BY-NC-SA 4.0`; la decisión del propietario está en ADR-0027. No se versiona el cache
  (`blacklist.cache*` está en `.gitignore`).
- El cache se escribe por defecto en `./blacklist.cache.txt`, relativo al directorio de
  trabajo del servicio, no junto al `config.toml`.

## Cómo re-verificar

```powershell
# Sintaxis del script
[System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path ./scripts/configure-blacklist.ps1), [ref]$null, [ref]$errores)
# Ensayo sin escritura
pwsh ./scripts/configure-blacklist.ps1 -DryRun
# Prueba de rechazo esperado (código 2)
pwsh ./scripts/configure-blacklist.ps1 -BlacklistUrl 'http://127.0.0.1/lista.txt' -DryRun
```
