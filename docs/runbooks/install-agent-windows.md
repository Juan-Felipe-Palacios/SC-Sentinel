# Runbook — Instalación del agente en Windows (servicio SCM)

**Requisitos:** Windows 10/11 o Server 2016+ · permisos de administrador · 1 vez: enrollment desde el dashboard.
Npcap **solo** si además se va a usar captura en vivo; el servicio arranca en modo colector y no lo necesita.

**Qué instala:** binario + config + servicio con recovery + log por archivo + token en el entorno del servicio (nunca plano en disco). El binario implementa el control del SCM (`windows-service`): Stop drena ventana (30 s máx), sync y spool antes de marcar `Stopped` con el código real.

## 0. ENROLLMENT (antes de todo)

1. Ingresar a `https://sc-sentinel.vercel.app/dashboard/settings` (cookie admin).
2. Pulsar **«Enrolar nuevo dispositivo»**. La pantalla devuelve dos valores:
   - `device_id` con formato `dev_…` (copiar tal cual).
   - `token` con formato `sc_dev_…` (**se muestra UNA sola vez**, ADR-0010).
3. Guardarlos en un lugar seguro para el paso de instalación. Si se pierde el token, hay que eliminar el device y enrolar otro (`docs/runbooks/rotate-device-token.md`).

> El `device_id` y el token deben **corresponder**: si el `device.id` del payload no es el dueño del token, `/api/ingest` responde `403`.

### 0.1 Re-enrolar un servicio ya instalado

El enrollment del dashboard solo crea el device y devuelve su token: **no toca la máquina**. Para que un servicio ya instalado deje de responder `401/403` hay que sustituir el par `device_id` + token del `Environment` del servicio. Eso lo hace `scripts/re-enroll-device.ps1` (detiene con drenaje, escribe las dos claves conservando `SC_GEOIP_DB`, arranca y exige al menos un `sync_confirmed` en `agent.log`):

```powershell
# PowerShell como administrador, en la raíz del repo
# El token no viaja por argv: se pasa por entorno o por -IngestTokenFile.
$env:SC_ENROLL_TOKEN = 'sc_dev_…'
.\scripts\re-enroll-device.ps1 -DeviceId dev_…
```

Devuelve `0` solo si el backend aceptó una ventana. Un `1` con `401/403` en el log significa que el token no pertenece a ese `device_id`, está rotado o el device se eliminó. Los batches que quedaron retenidos en el spool se reasignan al device nuevo (`rebase_device_id`) y se drenan solos.

## 1. Instalación

Hay tres vías equivalentes. La **1.1** es la recomendada: es el único archivo que hay que descargar y no requiere conocimientos de informática.

### 1.1 Instalador `.exe` (recomendado)

1. Descargar `sc-sentinel-agent-v0.1.15-windows-x64-setup.exe` de la release y verificar su SHA256 contra `SHA256SUMS.txt`:

   ```powershell
   Get-FileHash .\sc-sentinel-agent-v0.1.15-windows-x64-setup.exe -Algorithm SHA256
   ```

2. Doble clic. Windows pide permisos de administrador: pulsar «Sí».
3. Elegir la carpeta de instalación (la que viene, `C:\Program Files\SC-Sentinel`, es la recomendada) y pulsar «Siguiente».
4. Pegar el `device_id` (`dev_…`) y el token (`sc_dev_…`) del paso 0. El token se escribe enmascarado y se entrega al instalador por un archivo temporal con ACL restringida: no viaja por la línea de comandos y el instalador lo borra al leerlo.
5. «Instalar». El asistente copia binario, GUI y bases GeoLite2, genera `config.toml`, crea el servicio con recovery y lo arranca. Al final ofrece abrir la GUI.
6. En «Aplicaciones instaladas» aparece «SC-Sentinel Agent» con su versión; se desinstala desde ahí y conserva `C:\ProgramData\SC-Sentinel`.

El instalador valida la carpeta antes de escribir: rechaza raíces de unidad (`C:\`), `C:\Windows` y todo lo que hay debajo, `System32`, las carpetas del usuario (Escritorio, Documentos, Descargas), rutas UNC o relativas y las raíces de `Program Files`/`ProgramData`.

Si la carpeta ya tiene archivos que **no** son de SC-Sentinel y no hay servicio ni rastro del producto, el asistente muestra los primeros cinco nombres y ofrece **«Sí: elegir otra carpeta»** o **«No: cancelar»**; no borra ni pisa nada. En modo `/S` termina con **3** sin escribir.

Si ya hay una instalación —servicio `SC-Sentinel-Agent` en marcha, marcador del instalador o una carpeta que solo contiene archivos del producto (el caso de las instalaciones hechas con `scripts\install-agent.ps1`, que no tienen desinstalador)— el asistente entra en **modo actualización**: muestra la versión detectada, la carpeta fija del servicio y qué se conserva (`config.toml`, `.host-key`, el token del equipo, el spool, los logs y los respaldos). No vuelve a pedir Device ID ni token y no recrea el servicio.

Con un servicio instalado la carpeta **no se puede cambiar** desde el asistente: reapuntar un servicio en marcha no es una operación del instalador. Para mover la instalación hay que desinstalar (conservando datos) y volver a instalar en la carpeta nueva.

Antes de actualizar hay que **cerrar la GUI**: si `sc-gui.exe` está en ejecución el instalador se detiene con código **4**, no modifica nada y pide cerrarla. No se mata el proceso ni se deja la versión vieja en silencio. Cada binario copiado se compara por SHA256 con el del paquete y, si no coincide, se restaura el anterior y la instalación se corta. El agente se reemplaza con el procedimiento de `scripts\deploy-agent-service.ps1`: respaldo `.bak` con su `.sha256` en `C:\ProgramData\SC-Sentinel\backup`, parada con spool persistido (`spool_flushed` de esa parada, `pending` puede ser >0), copia verificada por SHA, arranque y espera de un `sync_confirmed` **o** de la señal de enrolamiento requerido (ADR-0024, 2026-11-30). Si en el tiempo de espera no aparece ninguna de las dos señales, el instalador **no falla**: avisa en la página final, el agente queda en ejecución y el spool reintenta solo; en `/S` termina con código **19**. Ese código no significa «sin red»: también sale con proxy/firewall que bloquea la salida, cuota agotada o backend caído. Un device desenrolado (401/403) ya **no** bloquea la actualización: el enrolamiento se hace después de instalar y los batches retenidos se reenvían al enrolar.

El instalador **nunca reescribe `config.toml`**: si ya existe, lo conserva y, cuando la versión nueva generaría otra configuración, deja `C:\ProgramData\SC-Sentinel\config\config.toml.nuevo` (+ `.sha256`) para que la revises. Antes de cualquier cambio en `ProgramData` deja un respaldo verificado en `C:\ProgramData\SC-Sentinel\backup`. Si la versión instalada es **más nueva** que la del instalador, advierte y pide confirmación; en `/S` se niega con código **7**.

Los respaldos antiguos `sc-sentinel-agent.exe.bak-<marca>` de la carpeta de instalación se pueden **archivar** (casilla desmarcada por defecto, o `SCS_INSTALL_ARCHIVE_BAKS=1` en modo `/S`): se **mueven** a `C:\ProgramData\SC-Sentinel\backup\legacy`, con ACL solo para SYSTEM y Administradores. Nunca se borra un respaldo.

Códigos de salida: `0` correcto, `1` fallo del servicio, `2` faltan credenciales, `3` carpeta inválida o con archivos ajenos, `4` GUI abierta o hash distinto, `5` fallo de la actualización (respaldo, drenaje o arranque), `7` la versión instalada es más nueva y `/S` no degrada sin confirmación, `19` actualización aplicada pero sin `sync_confirmed` en 30 s (servicio en ejecución; el spool reintenta).

Antes de actualizar hay que **cerrar la GUI**: si `sc-gui.exe` está en ejecución el instalador se detiene con código **4**, no modifica nada y pide cerrarla. No se mata el proceso ni se deja la versión vieja en silencio. Cada binario copiado se compara por SHA256 con el del paquete y, si no coincide, se restaura el anterior y la instalación se corta.

Modo desatendido (GPO, Intune), sin UI:

```powershell
$env:SCS_INSTALL_DEVICE_ID = 'dev_2f1c…'
$env:SCS_INSTALL_TOKEN     = 'sc_dev_9a04…'   # el token va por entorno y el instalador lo borra al leerlo
.\sc-sentinel-agent-v0.1.15-windows-x64-setup.exe /S /D=C:\Program Files\SC-Sentinel
Remove-Item Env:SCS_INSTALL_TOKEN, Env:SCS_INSTALL_DEVICE_ID
```

`/D=` debe ser el último parámetro y sin comillas (regla de NSIS). El `.exe` lo compila el CI con NSIS 3.x a partir del contenido ya verificado del ZIP (`scripts/build-installer.ps1`).

### 1.2 Instalador de un clic (ZIP de la release)

1. Descargar el paquete de la release: `https://github.com/Juan-Felipe-Palacios/SC-Sentinel/releases/download/v0.1.15/sc-sentinel-agent-v0.1.15-windows-x64.zip` (la última versión siempre está en <https://github.com/Juan-Felipe-Palacios/SC-Sentinel/releases/latest>).
2. Verificar el hash del artefacto contra `SHA256SUMS.txt` (mismo directorio en la release):

   ```powershell
   Get-FileHash .\sc-sentinel-agent-v0.1.15-windows-x64.zip -Algorithm SHA256
   ```

3. Descomprimir **todo** el ZIP en una carpeta (no solo el `.exe`).
4. Preparar el token **antes** de abrir el instalador: el `.bat` ya no lo pide por teclado, ni lo acepta por argumento, ni lo lee del entorno. Crea `%TEMP%\sc-sentinel-ingest.token` con el Bloc de notas (solo el token, `sc_dev_…`, sin líneas vacías) y restringe el archivo:

   ```cmd
   icacls "%TEMP%\sc-sentinel-ingest.token" /inheritance:r /grant "*S-1-5-18:(F)" /grant "*S-1-5-32-544:(F)"
   ```

   `install-agent.ps1` verifica esa ACL antes de leer, lee el token y borra el archivo; si la ACL no coincide, falla cerrado y **también** lo borra.
5. Doble clic en **`instalar-sc-sentinel.bat`**. Windows pedirá permisos de administrador: pulsar «Sí». Pega el `device_id` (`dev_…`) cuando lo pida. El instalador no escribe el token en disco ni en el log: solo pasa la ruta con `-IngestTokenFile`.
6. Al terminar, el servicio «SC Sentinel Network Agent» queda **En ejecución** y el instalador ofrece abrir la lista de servicios.
7. Para ver el estado, abre **`abrir-gui.bat`** (o `C:\Program Files\SC-Sentinel\sc-gui.exe`): lee el agente por el endpoint loopback y el SCM, así que no pide permisos de administrador.

Modo desatendido (equipos con automatización, p. ej. GPO o Intune): el token va siempre en el archivo con ACL, nunca por argumento, entorno ni teclado. Con el `device_id` como argumento, el `.bat` no pide nada por teclado ni espera una tecla al final.

```cmd
:: preparación del token, una sola vez (se escribe con el editor, no con set ni echo)
icacls "%TEMP%\sc-sentinel-ingest.token" /inheritance:r /grant "*S-1-5-18:(F)" /grant "*S-1-5-32-544:(F)"

instalar-sc-sentinel.bat dev_2f1c…                            :: puertos por defecto: 2055 y 4739
instalar-sc-sentinel.bat dev_2f1c… 2056,4739                  :: puertos alternativos
```

Si el `.bat` tiene que elevarse, se relanza solo con el `device_id` y los puertos; la ruta del token se resuelve en el proceso elevado (`%TEMP%` del mismo usuario) y el archivo se borra al leerse.

Contenido del ZIP:

| Fichero | Para qué sirve |
|---|---|
| `sc-sentinel-agent.exe` | El agente. |
| `sc-gui.exe` | La interfaz gráfica (estado, estadísticas, ajustes, enrolamiento). Se instala en `C:\Program Files\SC-Sentinel\`. |
| `abrir-gui.bat` | Lanzador de la GUI: la abre desde la instalación o desde el paquete. |
| `geolite2/GeoLite2-Country.mmdb` | Base de geolocalización de países (MaxMind GeoLite2). Sin ella el agente arranca igual, pero los países de los snapshots salen vacíos. |
| `instalar-sc-sentinel.bat` | Instalador de un clic (pide el device id, se auto-eleva). El token entra por un archivo con ACL restringida (`-IngestTokenFile`), nunca por teclado, entorno ni argumentos. |
| `desinstalar-sc-sentinel.bat` | Desinstalador de un clic (pregunta si se borran los datos). |
| `install-agent.ps1` / `uninstall-agent.ps1` | Los instaladores en PowerShell que usa el `.bat`. |
| `LEEME-INSTALACION.txt` | Guía en lenguaje llano para usuarios sin conocimientos de informática. |
| `SHA256SUMS.txt` | Hash de todos los ficheros del paquete para verificar la integridad. |

### 1.3 Instalador en PowerShell (desde el repo)

Desde un PowerShell **como administrador**, en la raíz del repo:

```powershell
# El agente publicado se compila con la captura live: sin esto el binario no
# puede capturar (ver docs/runbooks/npcap-install.md para el SDK de Npcap).
$env:LIBPCAP_VER = "1.0.0"
$env:LIBPCAP_LIBDIR = "C:\npcap-sdk-1.13\Lib\x64"
cargo build --release -p sc-agent --features sc-capture/live   # → agent\target\release\sc-sentinel-agent.exe

# El token va por entorno (o por -IngestTokenFile), nunca por argv: en la lista
# de procesos lo veria cualquier usuario del equipo (B-014).
$env:SCS_INSTALL_TOKEN = "sc_dev_9a04…"
.\scripts\install-agent.ps1 -DeviceId "dev_2f1c…"
Remove-Item Env:SCS_INSTALL_TOKEN
```

Parámetros: `-DeviceId` (obligatorio), `-IngestTokenFile` o la variable `SCS_INSTALL_TOKEN` (el token es obligatorio, pero no se acepta como parámetro), `-ConfigPath`, `-BinaryPath`, `-CollectorPorts` (por defecto `2055, 4739`), `-GeoIpDbPath` (base GeoLite2; si se omite se autodetecta en el paquete o en `agent/resources/geolite2/`), `-PurgeData`.

El instalador (`scripts/install-agent.ps1`):

1. Detiene y borra el servicio previo si existe, y espera a que el SCM libere el nombre.
2. Antes de tocar nada, comprueba que `sc-gui.exe` no esté en ejecución y corta con código 4 si lo está.
3. Copia el binario a `C:\Program Files\SC-Sentinel\` **verificando el hash SHA256**; si no coincide, restaura el `.bak` y corta con código 4 (si el destino existe, fija antes los permisos: un binario instalado con ACL sin herencia bloqueaba la copia en silencio). Hace lo mismo con la GUI: hash y `FileVersion` del ejemplar instalado contra el del paquete, con rollback al `.bak`.
4. Copia la base GeoLite2 a `C:\Program Files\SC-Sentinel\geolite2\GeoLite2-Country.mmdb` **verificando el hash SHA256**; si no la encuentra, avisa y el agente sigue funcionando sin geolocalización.
5. Crea `C:\ProgramData\SC-Sentinel\{config,spool,logs}` y escribe `config.toml` con las claves reales de `sc-config` (`[ingest] url/token_env/compression`, `[privacy] hmac_key_file`, `[spool] path/max_bytes/max_age_days`, `[log] level/file`, `[collector] enabled/bind_addr/listeners`).
6. Restringe permisos: `icacls` sin herencia, solo SYSTEM + Administradores en el directorio de datos y en config/spool/logs, Usuarios solo lectura/ejecución en la carpeta de instalación, y solo lectura (SYSTEM + Administradores) sobre la base GeoLite2.
7. Guarda `SC_INGEST_TOKEN`, `SC_SENTINEL_DEVICE_ID` y `SC_GEOIP_DB` en `HKLM\SYSTEM\CurrentControlSet\Services\SC-Sentinel-Agent\Environment` (entorno del servicio, no un archivo plano) y deja `DataDir` en `HKLM\Software\SC-Sentinel` para que el desinstalador borre la ruta real.
8. `sc.exe create ... binPath= "\"C:\...\sc-sentinel-agent.exe\" --config \"C:\...\config.toml\" --no-capture" start= auto` + **failure actions** `restart 5 s / 10 s / 30 s` con `reset= 86400` (recovery ante caída y ante reboot/reinicio del servidor).

> **Por qué `--no-capture`:** el servicio arranca en modo **collector-only**. La fuente de datos del daemon es el colector UDP (fuente exclusiva por segmento, ver `docs/testing/pcap-vs-flow.md` §7). Sin ese flag el agente exigiría una interfaz de captura y abortaría con código 2.

> **Desviación de producción (2026-11-14, decisión del propietario):** el host de producción no tiene exportador NetFlow/IPFIX, así que el servicio se reconfiguró a **captura local** con Npcap (ya instalado): `ImagePath` con `--interface "<descripción NDIS del adaptador>"` en lugar de `--no-capture` (p. ej. `--interface "Intel(R) Wireless-AC 9560 160MHz"`). Dos notas operativas: (1) `--interface` matchea contra el **nombre de dispositivo pcap** (`\Device\Npcap_{GUID}`) o la **descripción**, no contra el nombre amistoso de Windows ("Wi-Fi" aborta con exit 1); (2) editar `ImagePath` directo en el registro (`HKLM\...\Services\SC-Sentinel-Agent`) es la vía fiable — `sc.exe config binPath=` falla con 1639 si PowerShell 5.1 manglea las comillas incrustadas. La descripción se obtiene con `Get-NetAdapter | Where-Object Status -eq 'Up'`. Si el host gana un exportador de flujos, volver a collector-only para respetar la fuente exclusiva por segmento (`source_overlap`).

> **`-CaptureInterface` en el instalador (2026-11-14):** `scripts/install-agent.ps1` acepta `-CaptureInterface "<descripción NDIS | nombre pcap>"` y crea el servicio con `--interface` (captura local) en vez de `--no-capture` (collector-only, el default). La construcción del binPath vive en `scripts/lib/agent-binpath.psm1` y se verifica con `pwsh -File scripts/test-install-agent-binpath.ps1` (exit 0; cubre default, captura local y comillas con espacios). El parámetro NO matchea el nombre amigable ("Wi-Fi"): el agente matchea contra el nombre de dispositivo pcap o la descripción NDIS (ver nota de desviación arriba). Desplegar en producción requiere reinstalación explícita del servicio (aún pendiente de decisión).

> **`-NoRestart` (2026-11-15):** `scripts/enable-live-capture.ps1 -NoRestart` reescribe el `ImagePath` y sale **sin** detener ni arrancar el servicio. Se usa antes de `deploy-agent-service.ps1` para que el deploy haga la única parada y el arranque ya tome el `--interface`. La ruta se arma con `Get-AgentBinPath`/`Set-AgentImagePath` del módulo, sin concatenar comillas a mano. Pruebas: `pwsh -File scripts/test-enable-live-capture.ps1` (clave temporal HKCU, no toca el servicio). No usar `-NoRestart` solo: el cambio no surte efecto hasta el próximo arranque.

Desinstalación simétrica: `.\scripts\uninstall-agent.ps1` (usa `-PurgeData` para borrar además spool y `.host-key`).

## 2. Instalación manual (sin instalador)

```powershell
Invoke-WebRequest -Uri "https://github.com/Juan-Felipe-Palacios/SC-Sentinel/releases/download/v0.1.15/sc-sentinel-agent-v0.1.15-windows-x64.zip" -OutFile agent.zip
Expand-Archive agent.zip -DestinationPath ".\sc-sentinel" -Force

New-Item -ItemType Directory -Path "C:\ProgramData\SC-Sentinel\{config,spool,logs}" -Force
# El config.toml lo genera install-agent.ps1 (incluido en el ZIP). Si se copia a mano,
# el esquema real esta en docs/runbooks/install-agent-linux.md (seccion "Configuracion").
# El sample usa rutas RELATIVAS que se resuelven contra el directorio del
# propio config.toml: "./.host-key" -> C:\ProgramData\SC-Sentinel\config\.host-key
# y "../spool/sc-spool.sqlite" -> C:\ProgramData\SC-Sentinel\spool\sc-spool.sqlite.
# No hay que editar rutas a mano.
Copy-Item ".\agent\config\sc-agent.toml.sample" "C:\ProgramData\SC-Sentinel\config\config.toml"
icacls "C:\ProgramData\SC-Sentinel\config\config.toml" /inheritance:r /grant "SYSTEM:F" /grant "Administrators:F"

# Binario y base GeoLite2 (opcional: sin ella los países salen vacíos).
Copy-Item ".\sc-sentinel\sc-sentinel-agent.exe" "C:\Program Files\SC-Sentinel\" -Force
New-Item -ItemType Directory -Path "C:\Program Files\SC-Sentinel\geolite2" -Force
Copy-Item ".\sc-sentinel\geolite2\GeoLite2-Country.mmdb" "C:\Program Files\SC-Sentinel\geolite2\" -Force

sc.exe create "SC-Sentinel-Agent" binPath= "\"C:\Program Files\SC-Sentinel\sc-sentinel-agent.exe\" --config \"C:\ProgramData\SC-Sentinel\config\config.toml\" --no-capture" start= auto
sc.exe failure "SC-Sentinel-Agent" reset= 86400 actions= restart/5000/restart/10000/restart/30000
sc.exe start "SC-Sentinel-Agent"
```

Y el token (PowerShell como admin):

```powershell
New-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Services\SC-Sentinel-Agent\Environment" -Name "SC_INGEST_TOKEN" -Value "sc_dev_…" -PropertyType String -Force
New-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Services\SC-Sentinel-Agent\Environment" -Name "SC_SENTINEL_DEVICE_ID" -Value "dev_…" -PropertyType String -Force
# Ruta absoluta de la base GeoLite2 (opcional: el agente tambien la busca en
# <dir del binario>\geolite2\ y en <dir del binario>\resources\geolite2\).
New-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Services\SC-Sentinel-Agent\Environment" -Name "SC_GEOIP_DB" -Value "C:\Program Files\SC-Sentinel\geolite2\GeoLite2-Country.mmdb" -PropertyType String -Force
```

## 3. Verificación post-instalación

Lo más rápido es el script de verificación, que hace las comprobaciones de este
apartado y devuelve 0 si todo está correcto:

```powershell
.\scripts\verify-agent.ps1            # verifica el paquete (dist\*.zip o -ZipPath)
.\scripts\verify-agent.ps1 -Service   # ademas verifica la instalacion del servicio
```

> El nivel `-Service` necesita **permisos de administrador** para leer
> `config\`, `spool\` y `logs\` (el instalador los restringe a SYSTEM y
> Administradores). Sin elevación el script lo avisa, pero no falla.

Equivalente a mano:

```powershell
sc.exe query "SC-Sentinel-Agent"                 # RUNNING (No se requiere reinicio)
sc.exe qfailure "SC-Sentinel-Agent"              # FAILURE_ACTIONS: RESTART 5000/10000/30000, RESET 86400
Get-Content "C:\ProgramData\SC-Sentinel\logs\agent.log" -Tail 50
```

Checklist:
- [ ] `sc.exe query` RUNNING y `sc.exe qfailure` muestra las 3 acciones de recovery.
- [ ] Log por archivo activo: la config del servicio no define stdout; las líneas aparecen en `agent.log` con `collector_started` o captura activa (sin datos sensibles: el log lleva evento/claves contractuales, no tokens ni payloads; §9.3).
- [ ] `C:\ProgramData\SC-Sentinel\config\.host-key` existe (clave HMAC persistida del host) y el spool `spool\sc-spool.sqlite` está inicializado.
- [ ] El log muestra `GeoIP: base GeoLite2 Country cargada` y `GeoIP: base GeoLite2 ASN cargada` (si no aparecen, la geolocalización de países o ASN está vacía: ver §7).
- [ ] El proceso del agente **escucha en UDP** los puertos del colector (`2055` y `4739` por defecto). El script lo comprueba mirando los sockets del proceso; a mano:
      ```powershell
      Get-NetUDPEndpoint -OwningProcess (Get-Process sc-sentinel-agent).Id | Select-Object LocalAddress,LocalPort
      ```
- [ ] El `Environment` del servicio contiene un par **real** `SC_INGEST_TOKEN=sc_dev_…` + `SC_SENTINEL_DEVICE_ID=dev_…`:
      ```powershell
      (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\SC-Sentinel-Agent').Environment
      ```
      Con un token de prueba (`local-eval-token`) el backend responde **401/403** y nunca hay drain: es un problema de credenciales, no del agente.
- [ ] Dashboard → Settings muestra el device con "último sync exitoso" reciente.
- [ ] Dashboard → Overview tiene datos de ventanas.
- [ ] `sc.exe failure` tras un `/ping` de red caída: el SCM reinicia el daemon (se ve en el log un arranque nuevo con el mismo spool).

## 4. Recovery comprobado

| Disparador | Mecanismo | Qué verificar |
|---|---|---|
| Daemon crashea (panic, exit != 0) | `failure actions restart 5/10/30 s, reset 86400` | log nuevo arranque + `spool_pending` "quedan batches para el próximo arranque" + sync de lo pendiente |
| Reinicio del servidor | `start= auto` | el daemon vuelve arriba con el spool persistente y el seq no retrocede (§9.2: la secuencia vive en el spool) |
| Stop del SCM (upgrade/redeploy) | handler del binario: Stop → drain 15 s máx → Stopped | `sc.exe stop` tarda ≤ 30 s y deja el spool flushed (`event = spool_flushed`) |

Nota: para probar el recovery por caída sin bajar el backend, matar el proceso (`taskkill /PID <pid> /F`) y verificar con `sc.exe qfailure` que el SCM lo relanza (el log del nuevo arranque tiene `online` y el mismo downtime < 30 s).

## 5. Upgrade de versión

```powershell
sc.exe stop "SC-Sentinel-Agent"
Copy-Item ".\agent\target\release\sc-sentinel-agent.exe" "C:\Program Files\SC-Sentinel\" -Force
sc.exe start "SC-Sentinel-Agent"
```

El spool en `C:\ProgramData\SC-Sentinel\spool\sc-spool.sqlite` persiste entre upgrades (no eliminarlo: contiene ventanas pendientes de sync y la secuencia global ≥9.2).

## 6. Desinstalación limpia

Desde el ZIP (un clic):

```text
desinstalar-sc-sentinel.bat          # pregunta: ¿borrar también los datos?
desinstalar-sc-sentinel.bat S        # desatendido: S = borrar datos, N = conservarlos
```

Desde el repo:

```powershell
.\scripts\uninstall-agent.ps1            # conserva spool/logs/.host-key
.\scripts\uninstall-agent.ps1 -PurgeData # borra también los datos
```

El manual equivale a: `sc.exe stop` + `sc.exe delete` + borrar key `HKLM\...\Services\SC-Sentinel-Agent` (incluye `Environment` con el token) + `Remove-Item` de los dos directorios. Residuos a chequear: nada en `C:\Program Files`, nada en `C:\ProgramData`, `sc.exe query` devuelve `1060`.

## 7. Troubleshooting

| Síntoma | Causa | Acción |
|---|---|---|
| `sc.exe start` → error 2 / 1063 en el log | binPath mal citado (comillas duplicadas si la ruta tiene espacios) | copiar la línea EXACTA de §2 (el patrón `binPath= "\"...\" --config \"...\" --no-capture"` es obligatorio) |
| El servicio arranca y muere con exit 2 sin escribir log | el `binPath` no incluye `--no-capture` ni el agente no encuentra su config | el servicio usa `--config` explícito o, por defecto, `C:\ProgramData\SC-Sentinel\config\config.toml`; sin fuente de captura arranca en modo collector-only |
| Log vacío | binario anterior sin soporte SCM o `log.file` sin permisos | `icacls` logs para SYSTEM + Administrators (control total) y actualizar binario |
| `sync` siempre fallando: `401` | token no llegó al Environment del servicio | re-crear con el paso de token (0/§1) y `sc.exe stop/start` |
| `sync` siempre fallando: `403` | el `device_id` no es el dueño del token | re-enrolar con el par correcto sin reinstalar: `scripts/re-enroll-device.ps1` (§0.1) |
| El colector no recibe exportadores | firewall UDP 2055/4739 | regla inbound + revisar `[collector] enabled = true` en config |
| En log: `source_overlap` | captura pcap vivo + colector a la vez en el mismo segmento | cf. docs/testing/pcap-vs-flow.md §7: elegir UNA fuente por segmento (`--no-capture` o `--no-collector`) |
| El instalador dice «no se encuentra `sc-sentinel-agent.exe`» | se descomprimió solo una parte del ZIP | descomprimir el ZIP completo en una carpeta y volver a ejecutar |
| Los países de los snapshots salen vacíos | falta la base GeoLite2 | copiar `geolite2\GeoLite2-Country.mmdb` a `C:\Program Files\SC-Sentinel\geolite2\` o fijar `SC_GEOIP_DB`/`SC_GEOIP_ASN_DB`; el log debe mostrar `GeoIP: base GeoLite2 Country cargada` y `GeoIP: base GeoLite2 ASN cargada` |
| `sc-sentinel-agent --list-interfaces` responde «captura live no compilada» | binario compilado sin `--features sc-capture/live` | recompilar con la feature (§1.2) y con el SDK de Npcap (`docs/runbooks/npcap-install.md`) |
| `sc-sentinel-agent --list-interfaces` no lista dispositivos | falta el runtime de Npcap | instalarlo desde https://npcap.com/#download (§Requisitos y `docs/runbooks/npcap-install.md`) |
| El instalador se queda colgado esperando teclado | se lanzó sin `device_id` y lo espera por teclado | modo desatendido: `instalar-sc-sentinel.bat <device_id> [puertos]` (el token va siempre en el archivo con ACL) |
| «Falta el archivo del token» | no existe `%TEMP%\sc-sentinel-ingest.token` | prepararlo (§1, paso 4) y volver a ejecutar el `.bat` |
| «El archivo de token no tiene la ACL esperada» | la ACL del archivo incluye otros principales o permisos parciales | recrear el archivo y aplicar el `icacls /inheritance:r` del §1, paso 4; el token no se leyó y el archivo ya se borró |
| Log del instalador | traza sin secretos | `%TEMP%\sc-sentinel-instalador.log` (instalación) y `%TEMP%\sc-sentinel-instalador-ps.log` (salida de `install-agent.ps1`) |

### 7.1 Captura live y colector en el mismo host

El servicio puede correr con captura pcap **y** con colector NetFlow/IPFIX a la
vez (`--interface` + `[collector] enabled = true`). Es una configuración válida
para validar el pipeline, pero **no** para medir: el mismo flujo que entra por
pcap y llega exportado desde un router se cuenta dos veces. El agente lo detecta
y lo deja en el log como `source_overlap`.

Regla: **una sola fuente por segmento**.

- Solo captura: `--interface \Device\NPF_{...}` y `[collector] enabled = false`.
- Solo exportadores: `--no-capture` y los puertos del colector abiertos.
- Si necesitas las dos cosas, sepáralas en hosts distintos (o al menos en
devices distintos), nunca en el mismo device.

Los números de `packets_seen` y de `host_stats` de un device con
`source_overlap` no sirven como evidencia de tráfico real: son una cota superior.
