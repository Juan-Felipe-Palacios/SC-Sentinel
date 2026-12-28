#Requires -Version 5.1
<#
.SYNOPSIS
  Verifica que el agente SC-Sentinel funciona, en dos niveles independientes:

    1. PAQUETE  - el ZIP de la release: hash, contenido, sumas internas,
                   version, captura live compilada, higiene del binario y
                   arranque real con la base GeoLite2.
    2. SERVICIO - la instalacion Windows: estado del SCM, acciones de
                   recovery, clave HMAC, spool, variable SC_GEOIP_DB y log.

.DESCRIPTION
  No modifica nada del sistema, salvo un directorio temporal donde extrae el
  ZIP para poder ejecutarlo. El nivel SERVICIO solo LEE el estado instalado.

  Cada comprobacion imprime OK / FALLO / AVISO. El script termina con un
  resumen y un codigo de salida: 0 = todo correcto, 1 = hay algun fallo.

.PARAMETER ZipPath
  Ruta del ZIP de Windows a verificar. Por defecto, el mas reciente de
  dist\sc-sentinel-agent-v*-windows-x64.zip.

.PARAMETER Service
  Anade la verificacion de la instalacion del servicio Windows.

.PARAMETER SetupPath
  Instalador .exe a verificar (VersionInfo, LegalCopyright y version). Por
  defecto, el mas reciente de dist\*-windows-x64-setup.exe.

.PARAMETER SkipPackage
  Omite la verificacion del paquete y solo comprueba el servicio.

.EXAMPLE
  .\scripts\verify-agent.ps1
  .\scripts\verify-agent.ps1 -Service
  .\scripts\verify-agent.ps1 -ZipPath C:\descargas\sc-sentinel-agent-v0.1.17-windows-x64.zip
#>
[CmdletBinding()]
param(
  [string] $ZipPath,
  [string] $SetupPath,
  [switch] $Service,
  [switch] $SkipPackage
)

$ErrorActionPreference = 'Continue'
$script:Failures = 0
$script:Warnings = 0

function Write-Head {
  param([string] $Text)
  Write-Host ''
  Write-Host "== $Text " -ForegroundColor Cyan -NoNewline
  Write-Host ('=' * [Math]::Max(0, 60 - $Text.Length)) -ForegroundColor DarkCyan
}

function Write-Ok   { param([string] $Text) Write-Host "  [ OK ] $Text" -ForegroundColor Green }
function Write-Fail { param([string] $Text) Write-Host "  [FALLO] $Text" -ForegroundColor Red; $script:Failures++ }
function Write-Warn { param([string] $Text) Write-Host "  [AVISO] $Text" -ForegroundColor Yellow; $script:Warnings++ }
function Write-Info { param([string] $Text) Write-Host "  [INFO] $Text" -ForegroundColor DarkGray }

function Test-Expect {
  param([bool] $Condition, [string] $OkText, [string] $FailText)
  if ($Condition) { Write-Ok $OkText } else { Write-Fail $FailText }
}

# Lee un valor de HKLM en la vista de 64 bits (independiente de la bitness del
# proceso, que en un instalador NSIS es 32 bits).
function Get-Registry64Value {
  param([string] $SubKey, [string] $Name)
  $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
  try {
    $key = $base.OpenSubKey($SubKey)
    if (-not $key) { return $null }
    try { return $key.GetValue($Name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) } finally { $key.Close() }
  } finally { $base.Close() }
}

$repoRoot = Split-Path -Parent $PSScriptRoot

# --------------------------------------------------------------------------
# NIVEL 1 - PAQUETE
# --------------------------------------------------------------------------
if (-not $SkipPackage) {
  Write-Head 'PAQUETE (artefacto publicado)'

  if (-not $ZipPath) {
    # Orden por version numerica, no por nombre: como texto "vX.Y.9" queda por
    # encima de "vX.Y.10" y el gate verificaria el ZIP viejo.
    $candidate = Get-ChildItem (Join-Path $repoRoot 'dist') -Filter 'sc-sentinel-agent-v*-windows-x64.zip' -ErrorAction SilentlyContinue |
                 ForEach-Object {
                   if ($_.Name -match 'v(\d+)\.(\d+)\.(\d+)-windows-x64\.zip$') {
                     [pscustomobject]@{ File = $_; Version = [version]"$($Matches[1]).$($Matches[2]).$($Matches[3])" }
                   }
                 } |
                 Sort-Object Version -Descending | Select-Object -First 1
    if ($candidate) { $ZipPath = $candidate.File.FullName }
  }

  if (-not $ZipPath -or -not (Test-Path $ZipPath)) {
    Write-Fail "No se encuentra el ZIP. Descarga la release o indica -ZipPath."
  } else {
    Write-Info "ZIP: $ZipPath"
    $zipHash = (Get-FileHash $ZipPath -Algorithm SHA256).Hash.ToLower()
    Write-Info "SHA256: $zipHash"

    # --- Contenido esperado ---
    $work = Join-Path $env:TEMP ("sc-sentinel-verify-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Path $work -Force | Out-Null
    try {
      Expand-Archive -Path $ZipPath -DestinationPath $work -Force

      $required = @(
        'sc-sentinel-agent.exe',
        'install-agent.ps1',
        'uninstall-agent.ps1',
        'deploy-agent-service.ps1',
        'instalar-sc-sentinel.bat',
        'desinstalar-sc-sentinel.bat',
        'abrir-gui.bat',
        'sc-gui.exe',
        'LEEME-INSTALACION.txt',
        'THIRD_PARTY_NOTICES.md',
        'licenses\sniffnet-LICENSE-MIT.txt',
        'licenses\sniffnet-LICENSE-APACHE.txt',
        'SHA256SUMS.txt',
        'geolite2\GeoLite2-Country.mmdb',
        'geolite2\GeoLite2-ASN.mmdb',
        'tools\apply-agent-update.ps1',
        'tools\verify-agent.ps1'
      )
      $missing = @()
      foreach ($r in $required) {
        if (-not (Test-Path (Join-Path $work $r))) { $missing += $r }
      }
      Test-Expect ($missing.Count -eq 0) `
        "Contenido completo: $($required.Count) ficheros esperados" `
        "Faltan ficheros en el paquete: $($missing -join ', ')"

      # --- Sumas internas ---
      $sumsFile = Join-Path $work 'SHA256SUMS.txt'
      if (Test-Path $sumsFile) {
        $ok = 0; $bad = 0
        foreach ($line in Get-Content $sumsFile) {
          if ($line -match '^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$') {
            $expected = $Matches[1].ToLower()
            $rel = $Matches[2] -replace '/', '\'
            $target = Join-Path $work $rel
            if (-not (Test-Path $target)) { $bad++; continue }
            if ((Get-FileHash $target -Algorithm SHA256).Hash.ToLower() -eq $expected) { $ok++ } else { $bad++ }
          }
        }
        Test-Expect ($bad -eq 0 -and $ok -gt 0) "Sumas internas verificadas: $ok correctas, $bad incorrectas" "Sumas internas: $ok correctas, $bad incorrectas"
      } else {
        Write-Warn 'El paquete no trae SHA256SUMS.txt'
      }

      # --- Version ---
      $exe = Join-Path $work 'sc-sentinel-agent.exe'
      if (Test-Path $exe) {
        $version = (& $exe --version 2>&1 | Out-String).Trim()
        Test-Expect ($version -match '^sc-sentinel-agent\s+\d+\.\d+\.\d+') "Version: $version" "Version inesperada: '$version'"
      } else {
        Write-Fail 'El paquete no contiene sc-sentinel-agent.exe'
      }

      # --- VERSIONINFO de los dos .exe del paquete (build.rs) ---
      # La version esperada sale del nombre del ZIP
      # (sc-sentinel-agent-vX.Y.Z-windows-x64.zip): es el unico dato del
      # paquete que lo ata a la release de la que salio. El gate del workflow
      # compara los .exe recien compilados contra el tag; esto comprueba los
      # .exe que viajan dentro del ZIP, que es el artefacto que se publica.
      if ($ZipPath -match 'sc-sentinel-agent-v([0-9]+\.[0-9]+\.[0-9]+)-') {
        $expectedInfo = $Matches[1]
        foreach ($name in @('sc-sentinel-agent.exe', 'sc-gui.exe')) {
          $bin = Join-Path $work $name
          if (-not (Test-Path $bin)) { continue }   # ausente ya se reporta arriba
          $vi = (Get-Item $bin).VersionInfo
          $fileVersion = $vi.FileVersion
          $productVersion = $vi.ProductVersion
          Write-Info "$name FileVersion=$fileVersion ProductVersion=$productVersion esperado=$expectedInfo"
          Test-Expect ($fileVersion -eq $expectedInfo -and $productVersion -eq $expectedInfo) `
            "$name declara $expectedInfo en FileVersion y ProductVersion" `
            "$name no coincide con el paquete ($expectedInfo): FileVersion '$fileVersion', ProductVersion '$productVersion'"
        }
      } else {
        Write-Warn 'El nombre del ZIP no incluye la version (vX.Y.Z): no se puede comprobar VERSIONINFO'
      }

      # --- GUI: hash y FileVersion del paquete (B-002) ---
      # El hash se guarda para compararlo con el sc-gui.exe instalado cuando se
      # pide -Service: un paquete con GUI distinta a la instalada es el defecto
      # B-002 (GUI vieja ejecutandose en silencio).
      $guiZip = Join-Path $work 'sc-gui.exe'
      if (Test-Path $guiZip) {
        $script:PackageGuiHash = (Get-FileHash $guiZip -Algorithm SHA256).Hash.ToLower()
        $guiFileVersion = (Get-Item $guiZip).VersionInfo.FileVersion
        Write-Info "sc-gui.exe SHA256 $($script:PackageGuiHash)"
        Test-Expect (-not [string]::IsNullOrWhiteSpace($guiFileVersion)) `
          "GUI del paquete declara FileVersion $guiFileVersion" `
          'sc-gui.exe no declara FileVersion: no se puede distinguir una GUI vieja'
      }

      # --- Npcap no se redistribuye (licencia free: 5 equipos, sin redistribucion) ---
      $npcapFiles = @(Get-ChildItem $work -Recurse -File | Where-Object { $_.Name -match '(?i)npcap' })
      Test-Expect ($npcapFiles.Count -eq 0) `
        'Npcap no se redistribuye en el paquete' `
        "El paquete incluye archivos de Npcap: $($npcapFiles.Name -join ', ')"

      # --- Captura live compilada (Defecto 1) ---
      if (Test-Path $exe) {
        $ifaces = (& $exe --list-interfaces 2>&1 | Out-String)
        $ifaceLines = @($ifaces -split "`r?`n" | Where-Object { $_.Trim() -ne '' })
        $compiled = ($ifaces -notmatch 'captura live no compilada')
        Test-Expect $compiled "Captura live compilada en el binario" "El binario responde 'captura live no compilada' (se publico sin --features sc-capture/live)"
        Test-Expect ($ifaceLines.Count -gt 0) "Interfaces detectadas: $($ifaceLines.Count)" "No se ha detectado ninguna interfaz (el runtime de Npcap no esta instalado: https://npcap.com/#download)"
        # Si la lista viene vacia, el crate pcap no ha encontrado dispositivos:
        # casi siempre es que falta el runtime de Npcap, no el binario.
        if ($ifaceLines.Count -eq 0) {
          Write-Warn 'Sin interfaces: revisa el runtime de Npcap (https://npcap.com/#download). El servicio NO lo necesita (arranca en modo colector)'
        } else {
          Write-Info 'Runtime de Npcap operativo (hay dispositivos enumerables)'
        }
      }

      # --- Higiene del binario (Defecto 2) ---
      if (Test-Path $exe) {
        $bytes = [System.IO.File]::ReadAllBytes($exe)
        $ascii = [System.Text.Encoding]::ASCII.GetString($bytes)
        # Cada ruta se busca con las dos barras: el binario puede llevar la
        # ruta tal como la genero rustc, o normalizada con '/' por el linker o
        # por un remapeo de rutas. El gate del workflow comprueba las dos.
        $leakGroups = [ordered]@{
          'captura live no compilada'  = @('captura live no compilada')
          'CARGO_MANIFEST_DIR'          = @('CARGO_MANIFEST_DIR')
          'ruta del workspace'          = @('D:\ProyectosWeb', 'D:/ProyectosWeb')
          'ruta del crate sc-geo'       = @('crates\sc-geo', 'crates/sc-geo')
          'ruta del registro de cargo'  = @('.cargo\registry', '.cargo/registry')
        }
        $leaks = @()
        foreach ($label in $leakGroups.Keys) {
          foreach ($pattern in $leakGroups[$label]) {
            if ($ascii.Contains($pattern)) { $leaks += "$label ($pattern)"; break }
          }
        }
        if ($leaks.Count -eq 0) {
          Write-Ok 'Higiene del binario: sin rutas de compilacion'
        } else {
          Write-Fail "El binario filtra: $($leaks -join ', ')"
        }
      }

      # --- Arranque real con GeoLite2 ---
      if (Test-Path $exe) {
        $outFile = Join-Path $work 'boot.out'
        $errFile = Join-Path $work 'boot.err'
        $env:SC_INGEST_TOKEN = 'sc_verify_dummy'
        $env:SC_INGEST_URL = 'http://127.0.0.1:1/api/ingest'
        $env:SC_SENTINEL_DEVICE_ID = 'dev_verify_0000'
        $proc = Start-Process -FilePath $exe -ArgumentList @('--no-capture', '--no-collector') `
                 -WorkingDirectory $work -NoNewWindow -PassThru `
                 -RedirectStandardOutput $outFile -RedirectStandardError $errFile
        $finished = $proc.WaitForExit(25000)
        if (-not $finished) { try { $proc.Kill() } catch { } }
        $boot = ((Get-Content $outFile -Raw -ErrorAction SilentlyContinue) + "`n" + (Get-Content $errFile -Raw -ErrorAction SilentlyContinue))

        Test-Expect ($boot -match 'GeoIP: base GeoLite2 Country cargada') `
          'Base GeoLite2 Country cargada en el arranque' `
          'El arranque no cargo la base GeoLite2 Country (los paises saldran vacios)'
        Test-Expect ($boot -match 'GeoIP: base GeoLite2 ASN cargada') `
          'Base GeoLite2 ASN cargada en el arranque' `
          'El arranque no cargo la base GeoLite2 ASN (los ASN saldran vacios)'
        Test-Expect ($boot -notmatch 'falta la variable de entorno SC_INGEST_TOKEN') `
          'Arranque completado con las variables de entorno' `
          'El agente no arranco (faltan variables de entorno)'
        Remove-Item Env:\SC_INGEST_TOKEN, Env:\SC_INGEST_URL, Env:\SC_SENTINEL_DEVICE_ID -ErrorAction SilentlyContinue
      }
    } finally {
      Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}

# --------------------------------------------------------------------------
# NIVEL 1b - INSTALADOR .EXE (NSIS)
# --------------------------------------------------------------------------
if (-not $SkipPackage) {
  Write-Head 'INSTALADOR (.exe NSIS)'

  if (-not $SetupPath) {
    $candidate = Get-ChildItem (Join-Path $repoRoot 'dist') -Filter '*-windows-x64-setup.exe' -ErrorAction SilentlyContinue |
                 Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($candidate) { $SetupPath = $candidate.FullName }
  }

  if ($SetupPath -and (Test-Path $SetupPath)) {
    $setupItem = Get-Item $SetupPath
    $setupHash = (Get-FileHash $setupItem.FullName -Algorithm SHA256).Hash.ToLower()
    Write-Info ("{0} ({1:N0} B)" -f $setupItem.Name, $setupItem.Length)
    Write-Info "SHA256: $setupHash"

    $vi = $setupItem.VersionInfo
    $expectedSetup = if ($setupItem.Name -match 'v(\d+\.\d+\.\d+)-windows-x64-setup') { $Matches[1] } else { $null }
    if ($expectedSetup) {
      Test-Expect ($vi.FileVersion -eq $expectedSetup -and $vi.ProductVersion -eq $expectedSetup) `
        "Setup declara $expectedSetup en FileVersion y ProductVersion" `
        "Setup no coincide con su nombre (${expectedSetup}): FileVersion '$($vi.FileVersion)', ProductVersion '$($vi.ProductVersion)'"
    } else {
      Write-Warn 'El nombre del setup no incluye la version (vX.Y.Z-windows-x64-setup)'
    }
    # Cierra el aviso 9100 de makensis: el recurso debe declarar el titular.
    Test-Expect (-not [string]::IsNullOrWhiteSpace($vi.LegalCopyright)) `
      "LegalCopyright: $($vi.LegalCopyright)" `
      'El setup no declara LegalCopyright (aviso 9100 de makensis)'
  } else {
    Write-Info 'No hay instalador .exe que verificar (se compila con scripts/build-installer.ps1)'
  }
}

# --------------------------------------------------------------------------
# NIVEL 2 - SERVICIO INSTALADO
# --------------------------------------------------------------------------
if ($Service) {
  Write-Head 'SERVICIO (instalacion Windows)'

  $svc = Get-Service -Name 'SC-Sentinel-Agent' -ErrorAction SilentlyContinue
  # Se inicializa aqui porque el bloque del log (mas abajo) la consulta incluso
  # cuando el servicio no existe.
  $credsPlaceholder = $false
  if (-not $svc) {
    Write-Fail 'El servicio SC-Sentinel-Agent no esta instalado'
  } else {
    Test-Expect ($svc.Status -eq 'Running') "Estado del servicio: $($svc.Status)" "El servicio esta $($svc.Status), deberia estar Running"

    $qfail = (sc.exe qfailure 'SC-Sentinel-Agent' 2>&1 | Out-String)
    # sc.exe localize los nombres de accion: "RESTART" en ingles, "REINICIAR" en castellano.
    $restart = ($qfail -match 'RESTART|REINICIAR')
    Test-Expect ($restart -and $qfail -match '5000' -and $qfail -match '10000' -and $qfail -match '30000') `
      'Acciones de recovery: restart 5 s / 10 s / 30 s' `
      "Acciones de recovery incompletas: $($qfail.Trim())"

    $binPath = (sc.exe qc 'SC-Sentinel-Agent' 2>&1 | Out-String)
    # Dos modos soportados: colector (`--no-capture`, el del instalador) y
    # captura live (`--interface`, via scripts/enable-live-capture.ps1). Exigir
    # solo `--no-capture` marcaba como fallo una instalacion live deliberada.
    $hasConfig = [bool]($binPath -match '--config')
    $hasNoCapture = [bool]($binPath -match '--no-capture')
    $hasInterface = [bool]($binPath -match '--interface')
    $modeText = if ($hasInterface) { 'binPath con --config y --interface (captura live)' } else { 'binPath con --config y --no-capture (modo colector)' }
    Test-Expect ($hasConfig -and ($hasNoCapture -or $hasInterface)) `
      $modeText `
      'El binPath no lleva --config, ni --no-capture, ni --interface'

    # El Environment es una PROPIEDAD de la clave del servicio (REG_MULTI_SZ),
    # no una subclave.
    $svcKey = 'HKLM:\SYSTEM\CurrentControlSet\Services\SC-Sentinel-Agent'
    $envVal = @((Get-ItemProperty -Path $svcKey -ErrorAction SilentlyContinue).Environment)
    $hasToken = [bool]($envVal -match '^SC_INGEST_TOKEN=.+')
    $hasGeo = [bool]($envVal -match '^SC_GEOIP_DB=.+')
    Test-Expect $hasToken 'SC_INGEST_TOKEN en el Environment del servicio' 'SC_INGEST_TOKEN no esta en el Environment del servicio'
    if ($hasGeo) { Write-Ok 'SC_GEOIP_DB en el Environment del servicio' }
    else { Write-Warn 'SC_GEOIP_DB no esta en el Environment: se usara la busqueda automatica junto al binario' }

    # Forma de las credenciales: el backend solo acepta un token real
    # (sc_dev_...) emparejado con su device_id (dev_...). Con credenciales de
    # prueba el sync SIEMPRE responde 401/403 y nunca hay drain: no es un
    # defecto del agente, asi que hay que distinguirlo antes de fallar.
    # Solo se comprueba la FORMA con `-like`; nunca se extrae ni se imprime el
    # valor (AGENTS.md §5: secretos fuera de logs, transcripciones y procesos).
    $tokenEntry = @($envVal | Where-Object { $_ -like 'SC_INGEST_TOKEN=*' })[0]
    $deviceEntry = @($envVal | Where-Object { $_ -like 'SC_SENTINEL_DEVICE_ID=*' })[0]
    $tokenShape = [bool]($tokenEntry -like 'SC_INGEST_TOKEN=sc_dev_*')
    $deviceShape = [bool]($deviceEntry -like 'SC_SENTINEL_DEVICE_ID=dev_*')
    $credsPlaceholder = -not ($tokenShape -and $deviceShape)
    if ($credsPlaceholder) {
      Write-Warn "Credenciales de PRUEBA instaladas (forma: token=$tokenShape, device_id=$deviceShape). Los valores no se muestran."
      Write-Info 'El backend solo acepta un token real (sc_dev_...) con su device_id (dev_...); con credenciales de prueba el sync responde 401/403 y por eso no hay drain ni sync.'
    } else {
      Write-Ok 'Credenciales con forma valida: device_id con prefijo dev_ (valor oculto)'
    }

    # El colector debe tener sockets UDP abiertos: prueba de que el servicio
    # no solo esta vivo, sino que escucha de verdad.
    $agentProc = Get-CimInstance Win32_Process -Filter "Name='sc-sentinel-agent.exe'" -ErrorAction SilentlyContinue |
      Select-Object -First 1
    if ($agentProc) {
      $udp = @(Get-NetUDPEndpoint -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -eq $agentProc.ProcessId })
      if ($udp.Count -gt 0) {
        $ports = ($udp | ForEach-Object { $_.LocalPort } | Sort-Object -Unique) -join ', '
        Write-Ok "El colector escucha en UDP $ports"
      } else {
        Write-Warn 'El proceso del agente no tiene sockets UDP abiertos: el colector no esta escuchando'
      }
    }
  }

  # B-002: la GUI instalada tiene que ser exactamente la del paquete y declarar
  # version. Sin esto, un upgrade podia dejar la GUI vieja en su sitio.
  $installDir = 'C:\Program Files\SC-Sentinel'
  $regInstallDir = Get-Registry64Value -SubKey 'Software\SC-Sentinel' -Name 'InstallDir'
  if ($regInstallDir) { $installDir = "$regInstallDir" }
  $installedGui = Join-Path $installDir 'sc-gui.exe'
  if (Test-Path $installedGui) {
    $igVersion = (Get-Item $installedGui).VersionInfo.FileVersion
    Test-Expect (-not [string]::IsNullOrWhiteSpace($igVersion)) `
      "GUI instalada declara FileVersion $igVersion" `
      'La GUI instalada no declara FileVersion'
    if ($script:PackageGuiHash) {
      $igHash = (Get-FileHash $installedGui -Algorithm SHA256).Hash.ToLower()
      Test-Expect ($igHash -eq $script:PackageGuiHash) `
        "GUI instalada == GUI del paquete (SHA256 $igHash)" `
        "GUI instalada distinta de la del paquete (paquete $($script:PackageGuiHash), instalada $igHash)"
    } else {
      Write-Info 'Sin paquete verificado en esta corrida: no se compara el hash de la GUI instalada'
    }
  } else {
    Write-Warn "No hay GUI instalada en $installDir"
  }

  # El instalador deja config/spool/logs solo para SYSTEM y Administradores,
  # asi que sin elevación no se pueden leer: se avisa en vez de fallar.
  $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $isAdmin) {
    Write-Warn 'Sin permisos de administrador: config/spool/logs no son legibles (el instalador los restringe a SYSTEM y Administradores).'
    Write-Info 'Para comprobarlo todo: ejecuta como administrador ->  Start-Process pwsh -Verb RunAs -ArgumentList "-NoProfile","-File","scripts\verify-agent.ps1","-Service"'
  }

  $dataDir = 'C:\ProgramData\SC-Sentinel'
  $hostKey = "$dataDir\config\.host-key"
  $spool = "$dataDir\spool\sc-spool.sqlite"
  $logFile = "$dataDir\logs\agent.log"

  $hostOk = $false
  try { $hostOk = Test-Path $hostKey -ErrorAction Stop } catch { }
  if ($hostOk) { Write-Ok 'Clave HMAC del host presente (config\.host-key)' }
  elseif (-not $isAdmin) { Write-Warn 'No se puede leer config\.host-key sin elevación' }
  else { Write-Fail 'Falta config\.host-key' }

  $spoolOk = $false
  try { $spoolOk = Test-Path $spool -ErrorAction Stop } catch { }
  if ($spoolOk) { Write-Ok 'Spool inicializado (spool\sc-spool.sqlite)' }
  elseif (-not $isAdmin) { Write-Warn 'No se puede leer spool\sc-spool.sqlite sin elevación' }
  else { Write-Fail 'Falta spool\sc-spool.sqlite' }
  if ($spoolOk) {
    try {
      $spoolSize = (Get-Item $spool -ErrorAction Stop).Length
      if ($spoolSize -gt 0) {
        Write-Info ("Spool con datos pendientes: {0:N0} bytes" -f $spoolSize)
      } else {
        Write-Info 'Spool vacio: el agente no tiene ventanas que enviar'
      }
    } catch { }
  }

  $log = $null
  try { $log = Get-Content $logFile -Tail 400 -ErrorAction Stop | Out-String } catch { }
  if ($log) {
    Write-Info "Log: $logFile"
    Test-Expect ($log -match 'GeoIP: base GeoLite2 (Country|ASN) cargada') 'El log registra la carga de GeoLite2' 'El log no registra la carga de GeoLite2'
    $hasSync = [bool]($log -match 'spool_flushed|sync_final_drain|sync_ok')
    # Los 401/403 anteriores al ultimo arranque no cuentan: tras re-enrolar, el
    # log conserva el historial del token viejo (un WARN cada 60 s) y durante
    # horas seguiria dentro del tail de 400 lineas. Solo importa el tramo del
    # proceso en curso.
    $starts = [regex]::Matches($log, '(?m)^.*collector_started.*$')
    $currentRun = if ($starts.Count -gt 0) { $log.Substring($starts[$starts.Count - 1].Index) } else { $log }
    $hasAuthError = [bool]($currentRun -match '(401|403)')
    if ($hasSync) {
      Write-Ok 'El log registra un drain/sync del spool'
    } elseif ($credsPlaceholder) {
      Write-Info 'Sin drain/sync: es lo esperado con credenciales de prueba (el backend rechaza el sync con 401/403).'
    } else {
      Write-Fail 'El log no registra ningun drain/sync'
    }
    if ($hasAuthError) {
      if ($credsPlaceholder) {
        Write-Warn 'El log muestra 401/403: coherente con las credenciales de prueba instaladas (no es un defecto del agente).'
      } else {
        Write-Fail 'El log muestra 401/403 con credenciales de forma valida: el backend rechaza el token, o el device_id no es el dueno del token.'
      }
    }
  } elseif (-not $isAdmin) {
    Write-Warn 'No se puede leer el log sin elevación'
  } else {
    Write-Fail "No existe el log $logFile"
  }
}

# --------------------------------------------------------------------------
Write-Head 'RESUMEN'
if ($script:Failures -eq 0) {
  Write-Host "  TODO CORRECTO ($($script:Warnings) aviso(s))" -ForegroundColor Green
  exit 0
} else {
  Write-Host "  $($script:Failures) FALLO(S), $($script:Warnings) aviso(s)" -ForegroundColor Red
  exit 1
}
