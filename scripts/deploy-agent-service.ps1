# Despliega o revierte el binario del agente SC-Sentinel-Agent con spool persistido verificado.
#
# La carpeta de respaldo vive por defecto en C:\ProgramData\SC-Sentinel\backup,
# fuera del alcance de procesos no elevados: si no existe se crea con ACL solo
# para SYSTEM y Administradores (sin herencia) y, si existe, se comprueba dueno y
# ACL antes de usarla (26 = no segura, 27 = no se pudo asegurar, 28 = fallo la
# migracion del .bak heredado). Un -BackupDir explicito con ACL floja solo avisa,
# salvo con -StrictBackupAcl.
#
# Requiere consola elevada (Administrador) salvo con -DryRun, que solo lee.
# No toca el binPath del servicio, no lo reinstala, no toca el registro ni las ACL
# del sistema (solo las de su propia carpeta de respaldo) y no borra nada: la
# migracion desde %TEMP%\sc-rollback-agent copia, nunca mueve.
#
# Uso:
#   # Desplegar el binario recien compilado
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy-agent-service.ps1
#
#   # Volver al binario anterior (el .bak guardado por el ultimo Deploy)
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy-agent-service.ps1 -Mode Rollback
#
#   # Volver adelante despues de un rollback
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy-agent-service.ps1 `
#       -Mode Deploy -Source "C:\ProgramData\SC-Sentinel\backup\sc-sentinel-agent.exe.new"
#
#   # Ensenar el plan sin tocar el servicio (funciona sin elevacion)
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\deploy-agent-service.ps1 -DryRun
#
# Nota: los comandos elevados largos escritos en linea fallan en este equipo con
# "The elevated command never reported back"; este script va siempre en disco.

[CmdletBinding()]
param(
    [ValidateSet('Deploy', 'Rollback')]
    [string]$Mode = 'Deploy',
    [string]$Source = '',
    [string]$Target = 'C:\Program Files\SC-Sentinel\sc-sentinel-agent.exe',
    [string]$Service = 'SC-Sentinel-Agent',
    [string]$BackupDir = 'C:\ProgramData\SC-Sentinel\backup',
    [string]$LegacyBackupDir = (Join-Path $env:TEMP 'sc-rollback-agent'),
    [string]$LogPath = 'C:\ProgramData\SC-Sentinel\logs\agent.log',
    [int]$StopTimeoutSec = 45,
    [int]$StartTimeoutSec = 45,
    [int]$SyncTimeoutSec = 120,
    [string]$StatusAddr = '127.0.0.1:8387',
    [switch]$StrictBackupAcl,
    [switch]$DryRun,
    [switch]$ExportFunctions
)

$ErrorActionPreference = 'Stop'

# Las pruebas Pester cargan el script con SC_DEPLOY_TEST_MODE=1: no deben
# lanzar peticiones HTTP contra un agente real del equipo de pruebas.
$script:PermitirDisparoSync = ($env:SC_DEPLOY_TEST_MODE -ne '1')

# Igual que en install-agent.ps1: si powershell.exe 5.1 hereda el PSModulePath
# de pwsh 7, Microsoft.PowerShell.Security no carga y Get-Acl falla (el respaldo
# se marcaba inseguro). Se deja solo la ruta legacy.
function Reset-ScsPsModulePath {
    $rutas = @((Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\Modules'))
    if ($env:ProgramFiles) { $rutas += (Join-Path $env:ProgramFiles 'WindowsPowerShell\Modules') }
    if (${env:ProgramFiles(x86)}) { $rutas += (Join-Path ${env:ProgramFiles(x86)} 'WindowsPowerShell\Modules') }
    if ($env:USERPROFILE) { $rutas += (Join-Path $env:USERPROFILE 'Documents\WindowsPowerShell\Modules') }
    $rutas = @($rutas | Where-Object { Test-Path -LiteralPath $_ })
    $env:PSModulePath = ($rutas -join ';')
}
Reset-ScsPsModulePath
if (-not $Source) { $Source = Join-Path $PSScriptRoot '..\agent\target\release\sc-sentinel-agent.exe' }

$BakPath = Join-Path $BackupDir 'sc-sentinel-agent.exe.bak'
$BakShaPath = "$BakPath.sha256"
$NewPath = Join-Path $BackupDir 'sc-sentinel-agent.exe.new'
$Stamp = Get-Date -Format 'yyyyMMddHHmmss'

function Get-Sha([string]$path) {
    # Get-FileHash no existe en el powershell.exe 5.1 que lanza NSIS (run
    # 45258353232: getFileHash=False); el respaldo se calculaba con hash vacio
    # y la actualizacion abortaba (codigo 27). Hash propio, mayusculas como
    # antes para no invalidar los .sha256 ya escritos.
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $stream = [System.IO.File]::Open($path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
        try {
            return ([System.BitConverter]::ToString($sha.ComputeHash($stream)) -replace '-', '').ToUpperInvariant()
        } finally {
            $stream.Dispose()
        }
    } finally {
        $sha.Dispose()
    }
}

function Get-Bytes([string]$path) {
    return (Get-Item -LiteralPath $path).Length
}

function Get-LogTail([int]$lines = 80) {
    if (-not (Test-Path -LiteralPath $LogPath)) { return @() }
    return @(Get-Content -LiteralPath $LogPath -Tail $lines -ErrorAction Stop)
}

function Get-LineStamp([string]$line) {
    $m = [regex]::Match($line, '^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?)')
    if (-not $m.Success) { return $null }
    return [datetime]::Parse(
        $m.Groups[1].Value + 'Z',
        [Globalization.CultureInfo]::InvariantCulture,
        [Globalization.DateTimeStyles]::AdjustToUniversal
    )
}

# --- carpeta de respaldo: dueno y ACL --------------------------------------
# SIDs universales: no dependen del idioma de Windows.
$IdentidadesNoConfiables = @('S-1-5-32-545', 'S-1-5-11', 'S-1-1-0', 'S-1-5-4')
$DerechosEscritura = [int](
    [System.Security.AccessControl.FileSystemRights]::WriteData -bor
    [System.Security.AccessControl.FileSystemRights]::AppendData -bor
    [System.Security.AccessControl.FileSystemRights]::CreateFiles -bor
    [System.Security.AccessControl.FileSystemRights]::Delete -bor
    [System.Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor
    [System.Security.AccessControl.FileSystemRights]::TakeOwnership -bor
    [System.Security.AccessControl.FileSystemRights]::ChangePermissions)
$DerechosTotales = [int][System.Security.AccessControl.FileSystemRights]::FullControl

function Get-Sid($identity) {
    try { return $identity.Translate([System.Security.Principal.SecurityIdentifier]).Value }
    catch { return "$identity" }
}

# Devuelve si la carpeta existe, quien es el dueno y si deja escribir a terceros.
# Se ignoran las ACE de tipo Deny: no conceden nada.
function Test-BackupDirSecurity([string]$path) {
    $r = [pscustomobject]@{
        Existe  = (Test-Path -LiteralPath $path)
        Segura  = $true
        Dueno   = ''
        DuenoOk = $false
        Motivos = @()
    }
    if (-not $r.Existe) { return $r }
    try { $acl = Get-Acl -LiteralPath $path } catch {
        $r.Segura = $false
        $r.Motivos += "no se pudo leer la ACL: $($_.Exception.Message)"
        return $r
    }
    $r.Dueno = $acl.Owner
    $ownerSid = ''
    if ($acl.Owner) {
        $ownerSid = Get-Sid (New-Object System.Security.Principal.NTAccount($acl.Owner))
    }
    $r.DuenoOk = ($ownerSid -in @('S-1-5-18', 'S-1-5-32-544'))
    if (-not $r.DuenoOk) { $r.Motivos += "el dueno no es SYSTEM ni Administradores: $($acl.Owner)" }
    if ($acl.AreAccessRulesProtected -ne $true) { $r.Motivos += 'la carpeta conserva herencia de ACL' }
    foreach ($ace in $acl.Access) {
        if ($ace.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow) { continue }
        $sid = Get-Sid $ace.IdentityReference
        if ($sid -notin $IdentidadesNoConfiables) { continue }
        if (([int]$ace.FileSystemRights -band $DerechosEscritura) -ne 0) {
            $r.Motivos += ('{0} puede escribir ({1}){2}' -f $sid, $ace.FileSystemRights, $(if ($ace.IsInherited) { ', heredado' } else { '' }))
        }
    }
    $r.Segura = ($r.Motivos.Count -eq 0)
    return $r
}

# Crea la carpeta si falta y la deja solo para SYSTEM y Administradores, sin
# herencia; despues relee la ACL y exige exactamente eso.
function Initialize-BackupDir([string]$path) {
    if (-not (Test-Path -LiteralPath $path)) {
        New-Item -ItemType Directory -Force -Path $path | Out-Null
        icacls $path /inheritance:r /grant "*S-1-5-18:(OI)(CI)F" /grant "*S-1-5-32-544:(OI)(CI)F" | Out-Null
        icacls $path /setowner "*S-1-5-32-544" | Out-Null
    }
    $info = Test-BackupDirSecurity $path
    if (-not $info.Segura) { return $info }
    $acl = Get-Acl -LiteralPath $path
    $allow = @($acl.Access | Where-Object { $_.AccessControlType -eq [System.Security.AccessControl.AccessControlType]::Allow })
    $motivos = @()
    foreach ($ace in $allow) {
        $sid = Get-Sid $ace.IdentityReference
        if ($sid -notin @('S-1-5-18', 'S-1-5-32-544')) {
            $motivos += "ACE permitida a $sid ($($ace.FileSystemRights))"
        } elseif ($ace.IsInherited) {
            $motivos += "ACE heredada de $sid"
        }
    }
    foreach ($necesario in @('S-1-5-18', 'S-1-5-32-544')) {
        $conControl = @($allow | Where-Object {
            (Get-Sid $_.IdentityReference) -eq $necesario -and
            (([int]$_.FileSystemRights -band $DerechosTotales) -eq $DerechosTotales)
        })
        if ($conControl.Count -eq 0) { $motivos += "falta control total para $necesario" }
    }
    $info.Motivos = $motivos
    $info.Segura = ($motivos.Count -eq 0)
    return $info
}

function Show-State {
    $status = 'NO_EXISTE'
    try { $status = (Get-Service -Name $Service -ErrorAction Stop).Status } catch { }
    $sha = 'AUSENTE'
    if (Test-Path -LiteralPath $Target) { $sha = Get-Sha $Target }
    Write-Host "estado servicio : $status"
    Write-Host "sha instalado   : $sha"
}

function Wait-ServiceState([string]$want, [int]$seconds) {
    $deadline = (Get-Date).AddSeconds($seconds)
    do {
        Start-Sleep -Milliseconds 400
        $state = (Get-Service -Name $Service -ErrorAction SilentlyContinue).Status
    } while ("$state" -ne $want -and (Get-Date) -lt $deadline)
    return "$state"
}

function Wait-SpoolFlushed([datetime]$sinceUtc, [int]$seconds) {
    # Solo vale la linea escrita por ESTA parada: el log conserva las de paradas
    # anteriores y aceptar una vieja daria el drenaje por bueno sin comprobarlo.
    # Se recorre de la mas nueva a la mas vieja.
    # pending>0 NO es perdida de datos: main.rs consolida el WAL antes de emitir
    # spool_flushed y los batches retenidos se reenvian tras enrolar (ADR-0024).
    $deadline = (Get-Date).AddSeconds($seconds)
    do {
        $lines = Get-LogTail 60
        for ($i = $lines.Count - 1; $i -ge 0; $i--) {
            $line = $lines[$i]
            if ($line -notmatch 'spool_flushed' -or $line -notmatch 'pending=(\d+)') { continue }
            $stamp = Get-LineStamp $line
            if ($stamp -and $stamp -ge $sinceUtc) { return $line }
        }
        Start-Sleep -Milliseconds 500
    } while ((Get-Date) -lt $deadline)
    return $null
}

# Disparo manual de sync (`POST /sync-now`): el agente lo expone en el
# endpoint loopback para verificacion post-despliegue (SYNC-30). Devuelve el
# codigo HTTP (202 aceptado; 404/405 agente anterior sin endpoint; 401 token
# requerido) o 0 si el endpoint todavia no responde: el servidor de estado se
# abre unos segundos despues de que el SCM marca el servicio Running.
function Request-SyncNow([string]$addr) {
    try {
        $req = [System.Net.WebRequest]::Create("http://$addr/sync-now")
        $req.Method = 'POST'
        $req.ContentLength = 0
        $req.Timeout = 3000
        $resp = $req.GetResponse()
        $code = [int]$resp.StatusCode
        $resp.Close()
        return $code
    } catch [System.Net.WebException] {
        if ($_.Exception.Response) {
            $code = [int]$_.Exception.Response.StatusCode
            try { $_.Exception.Response.Close() } catch { }
            return $code
        }
        return 0
    } catch { return 0 }
}

# Intervalo de sync efectivo que publica el agente en /status (0 si no responde).
function Get-SyncIntervalSeconds([string]$addr) {
    try {
        $r = Invoke-WebRequest -UseBasicParsing -Uri "http://$addr/status" -TimeoutSec 3
        $snap = $r.Content | ConvertFrom-Json
        if ($snap -and $snap.sync_interval_seconds) { return [int]$snap.sync_interval_seconds }
    } catch { }
    return 0
}

function Wait-SyncAfter([datetime]$sinceUtc, [int]$seconds, [int]$SyncRetrySec = 15) {
    # Acepta sync_confirmed o la senal de enrolamiento requerido posterior al
    # arranque: el device se enrola DESPUES de instalar (ADR-0024). Cualquier
    # otro fallo de sync sigue sin contar como confirmation.
    #
    # El agente sincroniza cada 15 min por defecto, asi que esperar a ciegas
    # daba falsos negativos (codigo 19 con la actualizacion correcta). Se pide
    # un sync manual cada 15 s. Un fallo de conexion al arrancar (el endpoint
    # de estado todavia no escucha) NO desactiva el disparo: se reintenta. Solo
    # se abandona si el agente responde que no tiene el endpoint (404/405) o
    # que exige token (401); entonces el tope se amplia al intervalo publicado
    # en /status mas un margen.
    $startUtc = (Get-Date).ToUniversalTime()
    $deadline = $startUtc.AddSeconds($seconds)
    $ultimoDisparo = [datetime]::MinValue
    $disparoDisponible = $script:PermitirDisparoSync
    $ampliado = $false
    $reintento = if ($SyncRetrySec -lt 1) { 1 } else { $SyncRetrySec }
    do {
        foreach ($line in (Get-LogTail 60)) {
            if ($line -notmatch 'sync_confirmed' -and
                $line -notmatch 'el device necesita enrolarse|re-enrolar el device') { continue }
            $stamp = Get-LineStamp $line
            if ($stamp -and $stamp -ge $sinceUtc) { return $line }
        }
        if ($disparoDisponible -and ((Get-Date) - $ultimoDisparo).TotalSeconds -ge $reintento) {
            $ultimoDisparo = Get-Date
            $code = Request-SyncNow $StatusAddr
            if ($code -eq 404 -or $code -eq 405 -or $code -eq 401) {
                $disparoDisponible = $false
            }
        }
        if (-not $disparoDisponible -and -not $ampliado) {
            $ampliado = $true
            if ($script:PermitirDisparoSync) {
                $intervalo = Get-SyncIntervalSeconds $StatusAddr
                if ($intervalo -gt $seconds) {
                    $deadline = $startUtc.AddSeconds($intervalo + 120)
                    Write-Host "sync        : sin /sync-now; se espera al siguiente ciclo (intervalo ${intervalo}s)"
                }
            }
        }
        Start-Sleep -Seconds 2
    } while ((Get-Date).ToUniversalTime() -lt $deadline)
    return $null
}

function Write-ServiceStoppedNotice {
    Write-Host ''
    Write-Host 'SERVICIO DETENIDO: ejecutá sc start SC-Sentinel-Agent' -ForegroundColor Red
    Write-Host ''
}

# Un fallo despues de la parada no puede dejar el equipo sin agente: se vuelve a
# arrancar (con el binario que haya) antes de salir. El codigo de salida no
# cambia; solo el estado final del servicio.
function Start-ServiceAfterAbort([string]$Motivo) {
    Write-Host "reintento   : arranque tras el fallo ($Motivo)"
    # Un agente viejo puede quedar en StopPending y rechazar el start (1056).
    # Se fuerza la terminacion antes de reintentar el arranque.
    $st = (Get-Service -Name $Service -ErrorAction SilentlyContinue).Status
    if ($st -eq 'StopPending') {
        $procName = [System.IO.Path]::GetFileNameWithoutExtension($Target)
        $proc = Get-Process -Name $procName -ErrorAction SilentlyContinue
        if ($proc) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
        [void](Wait-ServiceState 'Stopped' 30)
    }
    sc.exe start $Service | Out-Null
    $state = Wait-ServiceState 'Running' 30
    if ($state -eq 'Running') {
        Write-Host 'servicio    : Running (se reintento el arranque tras el fallo)'
    } else {
        Write-ServiceStoppedNotice
    }
    Show-State
}

if ($ExportFunctions) { return }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)

# --------------------------------------- carpeta de respaldo (antes de todo)
# Va justo despues del chequeo de admin y antes del inventario: si la carpeta
# no es segura, se aborta sin haber leido nada del servicio ni parado nada.
if (-not $DryRun) {
    if (-not $isAdmin) {
        Write-Host 'ABORTA (2): ejecuta este script en una consola elevada (Administrador).'
        exit 2
    }

    $dirExistia = Test-Path -LiteralPath $BackupDir
    $aclInfo = Initialize-BackupDir $BackupDir
    if (-not $dirExistia) {
        if (-not $aclInfo.Segura) {
            Write-Host "ABORTA (27): la carpeta $BackupDir no quedo con ACL SYSTEM+Administradores sin herencia"
            foreach ($m in $aclInfo.Motivos) { Write-Host "  - $m" }
            exit 27
        }
        Write-Host "respaldo   : $BackupDir (creada con ACL SYSTEM+Administradores, sin herencia)"
    } elseif (-not $aclInfo.Segura) {
        $explicito = $PSBoundParameters.ContainsKey('BackupDir')
        $motivo = ($aclInfo.Motivos -join '; ')
        if ($explicito -and -not $StrictBackupAcl) {
            Write-Host "ADVERTENCIA: la carpeta de respaldo $BackupDir no es segura: $motivo"
            Write-Host '  un proceso no elevado del usuario podria escribir el .bak o su .sha256; usa -StrictBackupAcl para abortar'
        } else {
            Write-Host "ABORTA (26): la carpeta de respaldo $BackupDir no es segura: $motivo"
            Write-Host "  dueno actual: $($aclInfo.Dueno)"
            exit 26
        }
    } else {
        Write-Host "respaldo   : $BackupDir (ACL segura)"
    }

    # Migracion desde la carpeta heredada: solo el .bak vigente y solo si su SHA
    # coincide con el binario instalado. No se mueve ni se borra nada del origen
    # y no se escribe .sha256 de un fichero que no se pudo validar.
    if (-not (Test-Path -LiteralPath $BakPath) -and (Test-Path -LiteralPath $LegacyBackupDir)) {
        $legacyBak = Join-Path $LegacyBackupDir 'sc-sentinel-agent.exe.bak'
        if (Test-Path -LiteralPath $legacyBak) {
            $shaInstaladoProbe = $null
            try { $shaInstaladoProbe = Get-Sha $Target } catch { }
            if (-not $shaInstaladoProbe) {
                Write-Host 'ADVERTENCIA: no se puede leer el binario instalado; el .bak heredado se queda donde esta'
            } else {
                $shaLegacy = Get-Sha $legacyBak
                if ($shaLegacy -ne $shaInstaladoProbe) {
                    Write-Host "ADVERTENCIA: el .bak heredado (sha=$shaLegacy) no coincide con el instalado (sha=$shaInstaladoProbe); no se migra"
                    Write-Host "  el proximo Deploy creara un .bak nuevo en $BackupDir"
                } else {
                    Copy-Item -LiteralPath $legacyBak -Destination $BakPath -Force
                    $shaCopiadoProbe = Get-Sha $BakPath
                    if ($shaCopiadoProbe -ne $shaLegacy) {
                        Write-Host "ABORTA (28): la copia del .bak heredado no coincide (copiado=$shaCopiadoProbe origen=$shaLegacy)"
                        exit 28
                    }
                    [System.IO.File]::WriteAllText($BakShaPath, "$shaCopiadoProbe`r`n", [System.Text.UTF8Encoding]::new($false))
                    Write-Host "migracion  : .bak heredado copiado (sha=$shaCopiadoProbe) con su .sha256; el resto sigue en $LegacyBackupDir"
                }
            }
        }
    }
}

# ---------------------------------------------------------------- inventario
$shaInstalled = $null
$bytesInstalled = 0
if (Test-Path -LiteralPath $Target) {
    try {
        $shaInstalled = Get-Sha $Target
        $bytesInstalled = Get-Bytes $Target
    } catch {
        # Sin elevacion no se puede leer Program Files: DryRun lo informa.
        $shaInstalled = 'NO_LEGIBLE'
    }
}

$shaSource = $null
$bytesSource = 0
if (Test-Path -LiteralPath $Source) {
    try {
        $shaSource = Get-Sha $Source
        $bytesSource = Get-Bytes $Source
    } catch {
        $shaSource = 'NO_LEGIBLE'
    }
}

$logReadable = $false
$logLast = ''
if (Test-Path -LiteralPath $LogPath) {
    try {
        # La ultima linea fisica puede ser un fragmento sin marca: se informa la
        # ultima linea con timestamp, que es la que usan drenaje y sync.
        foreach ($line in (Get-LogTail 200)) {
            if (Get-LineStamp $line) {
                $logLast = $line
                if ($logLast.Length -gt 140) { $logLast = $logLast.Substring(0, 140) + '...' }
            }
        }
        $logReadable = $true
    } catch { $logReadable = $false }
}

$shaBakFile = $null
if (Test-Path -LiteralPath $BakShaPath) {
    $shaBakFile = ((Get-Content -LiteralPath $BakShaPath -TotalCount 1) -split '\s+')[0].Trim().ToUpper()
}
$shaBak = $null
if (Test-Path -LiteralPath $BakPath) {
    try { $shaBak = Get-Sha $BakPath } catch { $shaBak = 'NO_LEGIBLE' }
}

$rollbackCmd = "powershell -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Mode Rollback"

# El origen no puede ser el propio respaldo ni la copia para volver adelante:
# el Deploy los rota, y usarlos como origen confunde respaldo con binario nuevo.
$sourceFull = ''
if (Test-Path -LiteralPath $Source) { $sourceFull = (Resolve-Path -LiteralPath $Source).Path }
$artifactClash = $null
if ($Mode -eq 'Deploy' -and $sourceFull) {
    foreach ($candidate in @($BakPath, $NewPath)) {
        if ((Test-Path -LiteralPath $candidate) -and
            ((Resolve-Path -LiteralPath $candidate).Path -ieq $sourceFull)) {
            $artifactClash = $candidate
        }
    }
}

# ------------------------------------------------------------------- DryRun
if ($DryRun) {
    Write-Host "=== DryRun: $Mode (no se modifica nada) ==="
    Write-Host "elevado    : $(if ($isAdmin) { 'si' } else { 'no (la ejecucion real lo exige)' })"
    Write-Host "servicio   : $Service"
    Write-Host "instalado  : $Target"
    Write-Host "             sha=$shaInstalled bytes=$bytesInstalled"
    Write-Host "origen     : $Source"
    Write-Host "             sha=$shaSource bytes=$bytesSource"
    $aclDry = Test-BackupDirSecurity $BackupDir
    Write-Host "respaldo   : $BakPath"
    Write-Host "             sha=$shaBak sha_esperado=$shaBakFile"
    Write-Host "  carpeta  : $BackupDir"
    if (-not $aclDry.Existe) {
        Write-Host '  existe   : no (la crearia con ACL SYSTEM+Administradores, sin herencia)'
        Write-Host '  acl      : n/a'
    } else {
        Write-Host '  existe   : si'
        Write-Host "  dueno    : $($aclDry.Dueno) ($(if ($aclDry.DuenoOk) { 'aceptable' } else { 'NO aceptable' }))"
        Write-Host "  acl      : $(if ($aclDry.Segura) { 'segura' } else { 'NO SEGURA' })"
        foreach ($m in $aclDry.Motivos) { Write-Host "             - $m" }
    }
    $aclAbort = $null
    if ($aclDry.Existe -and -not $aclDry.Segura -and
        (-not $PSBoundParameters.ContainsKey('BackupDir') -or $StrictBackupAcl)) {
        $aclAbort = "ABORTA (26): la carpeta de respaldo $BackupDir no es segura: " + ($aclDry.Motivos -join '; ')
        Write-Host "  accion   : ABORTARIA (26); dueno actual: $($aclDry.Dueno)"
    } elseif ($aclDry.Existe -and -not $aclDry.Segura) {
        Write-Host '  accion   : seguiria con ADVERTENCIA (-BackupDir explicito, sin -StrictBackupAcl)'
    } else {
        Write-Host "  accion   : $(if ($aclDry.Existe) { 'ninguna (ya esta lista)' } else { 'crear y asegurar' })"
    }
    $legacyBakDry = Join-Path $LegacyBackupDir 'sc-sentinel-agent.exe.bak'
    if (Test-Path -LiteralPath $BakPath) {
        Write-Host '  migracion: nada (ya hay .bak en la carpeta de respaldo)'
    } elseif (Test-Path -LiteralPath $legacyBakDry) {
        $shaLegacyDry = $null
        try { $shaLegacyDry = Get-Sha $legacyBakDry } catch { }
        if ($shaLegacyDry -and $shaInstalled -and $shaLegacyDry -eq $shaInstalled) {
            Write-Host "  migracion: copiaria $legacyBakDry (sha=$shaLegacyDry) y recalcularea el .sha256 en destino"
        } elseif (-not $shaInstalled -or $shaInstalled -eq 'NO_LEGIBLE') {
            Write-Host '  migracion: no se puede decidir (binario instalado ilegible sin elevacion)'
        } else {
            Write-Host "  migracion: NO migraria; el .bak heredado (sha=$shaLegacyDry) no coincide con el instalado"
        }
    } else {
        Write-Host "  migracion: nada que migrar (no hay .bak en $LegacyBackupDir)"
    }
    Write-Host "copia new  : $NewPath"
    Write-Host "log        : $LogPath legible=$(if ($logReadable) { 'si' } else { 'NO' })"
    if ($logLast) { Write-Host "             ultima: $logLast" }
    Write-Host ""

    $abort = $null
    if ($aclAbort) {
        $abort = $aclAbort
        Write-Host 'PASO 0 carpeta de respaldo'
        Write-Host "  -> $abort"
    } elseif (-not (Test-Path -LiteralPath $Target)) {
        $abort = "ABORTA (11): no existe el binario instalado $Target"
        Write-Host "PASO 0 inventario"
        Write-Host "  -> $abort"
    } elseif (-not $logReadable) {
        $abort = "ABORTA (12): el log $LogPath no se puede leer; sin el no se verifica drenaje ni sync"
        Write-Host "PASO 0 inventario"
        Write-Host "  -> $abort"
    }

    if (-not $abort) {
        if ($Mode -eq 'Deploy') {
            if (-not (Test-Path -LiteralPath $Source)) {
                $abort = "ABORTA (10): no existe el binario de origen $Source"
            } elseif ($artifactClash) {
                $abort = "ABORTA (25): el origen es el propio artefacto de respaldo $artifactClash; compila el binario o apunta a la copia .new"
            } elseif ($shaSource -and $shaInstalled -and
                      $shaSource -ne 'NO_LEGIBLE' -and $shaInstalled -ne 'NO_LEGIBLE' -and
                      $shaSource -eq $shaInstalled) {
                Write-Host "PASO 0 inventario: sha origen == sha instalado ($shaInstalled)"
                Write-Host "  -> NADA QUE DESPLEGAR: saldria con codigo 0 sin parar el servicio"
                if (-not (Test-Path -LiteralPath $BakPath)) {
                    Write-Host "  -> aviso: no hay .bak; un rollback no estaria disponible"
                }
                Write-Host ""
                Write-Host 'VEREDICTO: no hay nada que desplegar'
                exit 0
            }

            if ($abort) {
                Write-Host ''
                Write-Host "VEREDICTO: la ejecucion real abortaria antes de tocar el servicio: $abort"
                exit 20
            }

            Write-Host "PASO 1 respaldo del instalado"
            Write-Host "  copiaria $Target -> $BakPath (sha=$shaInstalled)"
            if (Test-Path -LiteralPath $BakPath) {
                if ($shaBak -eq $shaInstalled) {
                    Write-Host "  .bak ya coincide con el instalado: se reutiliza"
                } else {
                    Write-Host "  .bak distinto (sha=$shaBak): se apartaria como .bak-$Stamp antes de pisarlo"
                }
            }
            Write-Host '  si falla -> ABORTA (13): no se pudo crear o verificar el respaldo'

            Write-Host "PASO 2 copia del nuevo y guia de ida y vuelta"
            Write-Host "  guardaria el origen como $NewPath (sha=$shaSource)"
            Write-Host '  si falla -> ABORTA (14): no se pudo preparar la copia para volver adelante'

            Write-Host "PASO 3 parada con drenaje (tope ${StopTimeoutSec}s)"
            Write-Host "  sc stop $Service; esperaria Stopped y 'spool_flushed' de ESTA parada (pending puede ser >0; se reenvia al enrolar, ADR-0024)"
            Write-Host '  si no para a tiempo -> fuerza la terminacion del proceso (agente viejo en StopPending) y continua'
            Write-Host '  si no hay spool_flushed -> avisa y continua con el spool en disco (no aborta)'

            Write-Host "PASO 4 copia, verificacion y arranque"
            Write-Host "  copiaria a $Target y exigiria sha=$shaSource"
            Write-Host '  si falla -> ABORTA (17): la copia no coincide con el origen (servicio detenido)'
            Write-Host "  sc start $Service; esperaria Running (tope ${StartTimeoutSec}s)"
            Write-Host '  si falla -> RESUMEN: binario nuevo instalado, servicio detenido + comando de rollback'
            Write-Host "  pediria un sync manual (POST http://$StatusAddr/sync-now) y esperaria sync_confirmed o senal de enrolamiento posterior al arranque (tope ${SyncTimeoutSec}s, ADR-0024)"
            Write-Host '  sin /sync-now, el tope se amplia al intervalo de sync publicado en /status (+120s)'
            Write-Host '  si falla -> ABORTA (19): arranco pero sin sync confirmado ni senal de enrolamiento'
        } else {
            if (-not (Test-Path -LiteralPath $BakPath)) {
                $abort = "ABORTA (20): no existe el respaldo $BakPath"
            } elseif (-not $shaBakFile) {
                $abort = "ABORTA (21): falta $BakShaPath; no se puede verificar el respaldo"
            } elseif ($shaBak -ne $shaBakFile) {
                $abort = "ABORTA (22): el .bak no coincide con su .sha256 (bak=$shaBak esperado=$shaBakFile)"
            }
            if ($abort) {
                Write-Host 'PASO 1 verificacion del respaldo'
                Write-Host "  -> $abort"
            } else {
                Write-Host "PASO 1 verificacion del respaldo"
                Write-Host "  .bak sha=$shaBak coincide con .sha256: continuaria"

                Write-Host "PASO 2 copia del binario actual antes de pisarlo"
                Write-Host "  guardaria $Target como $BackupDir\sc-sentinel-agent.exe.new-$Stamp (sha=$shaInstalled)"
                Write-Host '  si falla -> ABORTA (23): no se pudo guardar el binario actual'
                if (Test-Path -LiteralPath $NewPath) {
                    Write-Host "  $NewPath ya existe y no se toca (se usa la marca de tiempo)"
                }

                Write-Host "PASO 3 parada con drenaje (tope ${StopTimeoutSec}s)"
                Write-Host "  sc stop $Service; esperaria Stopped y 'spool_flushed' de ESTA parada (pending puede ser >0; se reenvia al enrolar, ADR-0024)"
                Write-Host '  si no para a tiempo -> fuerza la terminacion del proceso (agente viejo en StopPending) y continua'
                Write-Host '  si no hay spool_flushed -> avisa y continua con el spool en disco (no aborta)'

                Write-Host "PASO 4 restauracion, verificacion y arranque"
                Write-Host "  copiaria el .bak a $Target y exigiria sha=$shaBak"
                Write-Host '  si falla -> ABORTA (17): la copia no coincide con el respaldo (servicio detenido)'
                Write-Host "  sc start $Service; esperaria Running (tope ${StartTimeoutSec}s)"
                Write-Host '  si falla -> RESUMEN: binario restaurado instalado, servicio detenido + comando para volver adelante'
                Write-Host "  pediria un sync manual (POST http://$StatusAddr/sync-now) y esperaria sync_confirmed o senal de enrolamiento posterior al arranque (tope ${SyncTimeoutSec}s, ADR-0024)"
                Write-Host '  sin /sync-now, el tope se amplia al intervalo de sync publicado en /status (+120s)'
                Write-Host '  si falla -> ABORTA (19): arranco pero sin sync confirmado ni senal de enrolamiento'
            }
        }
    }

    Write-Host ""
    if ($abort) {
        Write-Host "VEREDICTO: la ejecucion real abortaria antes de tocar el servicio: $abort"
        exit 20
    }
    Write-Host "VEREDICTO: $Mode puede ejecutarse; ningun paso previo abortaria"
    if (-not $isAdmin) { Write-Host 'AVISO: la ejecucion real necesita consola elevada' }
    exit 0
}

# ------------------------------------------------------------------- ejecucion
# El chequeo de admin y la carpeta de respaldo ya se hicieron antes del
# inventario (y de cualquier sc stop).

if (-not (Test-Path -LiteralPath $Target)) {
    Write-Host "ABORTA (11): no existe el binario instalado $Target"
    Show-State
    exit 11
}
if ($shaInstalled -eq 'NO_LEGIBLE') {
    Write-Host "ABORTA (24): no se puede leer el binario instalado $Target; usa una consola elevada"
    Show-State
    exit 24
}
if (-not $logReadable) {
    Write-Host "ABORTA (12): el log $LogPath no se puede leer; sin el no se verifica drenaje ni sync"
    Show-State
    exit 12
}

if ($Mode -eq 'Deploy') {
    if (-not (Test-Path -LiteralPath $Source)) {
        Write-Host "ABORTA (10): no existe el binario de origen $Source"
        Show-State
        exit 10
    }
    if ($artifactClash) {
        Write-Host "ABORTA (25): el origen es el propio artefacto de respaldo $artifactClash"
        Write-Host 'compila el binario (cargo build --release) o apunta a la copia .new'
        Show-State
        exit 25
    }
    if ($shaSource -eq $shaInstalled) {
        Write-Host "NADA QUE DESPLEGAR: el binario instalado ya es el de origen (sha=$shaInstalled)"
        if (-not (Test-Path -LiteralPath $BakPath)) {
            Write-Host 'aviso: no hay .bak; un rollback no estaria disponible hasta el proximo Deploy'
        }
        exit 0
    }

    # Paso 1: respaldo del instalado (sin pisar un .bak anterior distinto).
    if ((Test-Path -LiteralPath $BakPath) -and $shaBak -ne $shaInstalled) {
        $rotated = "$BakPath-$Stamp"
        Copy-Item -LiteralPath $BakPath -Destination $rotated -Force
        Write-Host "respaldo anterior apartado: $rotated (sha=$shaBak)"
    }
    if (-not (Test-Path -LiteralPath $BakPath) -or (Get-Sha $BakPath) -ne $shaInstalled) {
        Copy-Item -LiteralPath $Target -Destination $BakPath -Force
    }
    $shaBakNow = Get-Sha $BakPath
    if ($shaBakNow -ne $shaInstalled) {
        Write-Host "ABORTA (13): el respaldo no coincide con el instalado (bak=$shaBakNow esperado=$shaInstalled)"
        Show-State
        exit 13
    }
    [System.IO.File]::WriteAllText($BakShaPath, "$shaBakNow`r`n", [System.Text.UTF8Encoding]::new($false))
    Write-Host "respaldo   : $BakPath (sha=$shaBakNow)"

    # Paso 2: copia del nuevo para poder volver adelante tras un rollback.
    if ((Test-Path -LiteralPath $NewPath) -and (Get-Sha $NewPath) -ne $shaSource) {
        Copy-Item -LiteralPath $NewPath -Destination "$NewPath-$Stamp" -Force
    }
    Copy-Item -LiteralPath $Source -Destination $NewPath -Force
    if ((Get-Sha $NewPath) -ne $shaSource) {
        Write-Host 'ABORTA (14): la copia para volver adelante no coincide con el origen'
        Show-State
        exit 14
    }

    $shaTarget = $shaSource
    $bytesTarget = $bytesSource
    $artifactToInstall = $Source
    $what = 'nuevo'
    $forwardHint = ''
} else {
    # Rollback: el respaldo se verifica contra su .sha256 antes de tocar nada.
    if (-not (Test-Path -LiteralPath $BakPath)) {
        Write-Host "ABORTA (20): no existe el respaldo $BakPath"
        Show-State
        exit 20
    }
    if (-not $shaBakFile) {
        Write-Host "ABORTA (21): falta $BakShaPath; no se puede verificar el respaldo"
        Show-State
        exit 21
    }
    if ($shaBak -ne $shaBakFile) {
        Write-Host "ABORTA (22): el .bak no coincide con su .sha256 (bak=$shaBak esperado=$shaBakFile)"
        Show-State
        exit 22
    }
    Write-Host "respaldo   : $BakPath (sha=$shaBak verificado contra .sha256)"

    # Paso 2: guardar el binario actual con marca de tiempo, sin pisar el .new.
    $currentCopy = "$NewPath-$Stamp"
    Copy-Item -LiteralPath $Target -Destination $currentCopy -Force
    if ((Get-Sha $currentCopy) -ne $shaInstalled) {
        Write-Host "ABORTA (23): no se pudo guardar el binario actual en $currentCopy"
        Show-State
        exit 23
    }
    Write-Host "copia actual: $currentCopy (sha=$shaInstalled)"

    $shaTarget = $shaBak
    $bytesTarget = (Get-Bytes $BakPath)
    $artifactToInstall = $BakPath
    $what = 'restaurado'
    $forwardHint = "powershell -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Mode Deploy -Source `"$currentCopy`""
}

Write-Host "sha antes  : $shaInstalled ($bytesInstalled bytes)"
Write-Host "sha destino: $shaTarget ($bytesTarget bytes)"

# Paso 3: parada con drenaje.
$stateBefore = (Get-Service -Name $Service -ErrorAction SilentlyContinue).Status
$wasActive = $null -ne $stateBefore -and $stateBefore -ne 'Stopped'
$forced = $false
$stopUtc = (Get-Date).ToUniversalTime()
sc.exe stop $Service | Out-Null
$state = Wait-ServiceState 'Stopped' $StopTimeoutSec
if ($state -ne 'Stopped') {
    # Un agente viejo (0.1.15) puede quedarse en StopPending y no emitir
    # spool_flushed. Como el binario se reemplaza igual, se fuerza la
    # terminacion: no se deja el servicio colgado ni se exige recuperacion
    # manual. El spool queda en disco y el binario nuevo lo consolida.
    Write-Host "aviso      : el servicio no paro en ${StopTimeoutSec}s (estado=$state); forzando terminacion"
    $procName = [System.IO.Path]::GetFileNameWithoutExtension($Target)
    $proc = Get-Process -Name $procName -ErrorAction SilentlyContinue
    if ($proc) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
    $state = Wait-ServiceState 'Stopped' 30
    $forced = $true
}
if ($state -ne 'Stopped') {
    Write-Host "ABORTA (15): el servicio no paro (estado=$state); no se copio nada"
    Show-State
    exit 15
}
$drain = $null
if ($wasActive -and -not $forced) { $drain = Wait-SpoolFlushed $stopUtc 15 }
if (-not $drain) {
    if ($forced) {
        Write-Host 'aviso      : parada forzada; no hay spool_flushed de esta parada; se continua con el spool en disco'
    } elseif ($wasActive) {
        Write-Host 'aviso      : no se confirmo spool_flushed de esta parada; se continua con el spool en disco'
    } else {
        Write-Host 'drenaje    : el servicio ya estaba detenido; no hay spool_flushed de esta parada'
    }
} else {
    $drainPending = ''
    if ($drain -match 'pending=(\d+)') { $drainPending = $Matches[1] }
    Write-Host "drenaje    : $drain"
    if ($drainPending -ne '0') {
        Write-Host "nota       : spool persistido con pending=$drainPending; los batches se reenvian al enrolar (ADR-0024)"
    }
}

# Paso 4: copia verificada, arranque y sync.
Copy-Item -LiteralPath $artifactToInstall -Destination $Target -Force
$shaCopied = Get-Sha $Target
if ($shaCopied -ne $shaTarget) {
    Write-Host "ABORTA (17): la copia no coincide (copiado=$shaCopied esperado=$shaTarget); servicio detenido"
    Start-ServiceAfterAbort 'copia no verificada'
    exit 17
}

$startUtc = (Get-Date).ToUniversalTime()
sc.exe start $Service | Out-Null
$state = Wait-ServiceState 'Running' $StartTimeoutSec
if ($state -ne 'Running') {
    Write-Host "RESUMEN: binario $what instalado, servicio detenido (estado=$state)"
    Write-Host "sha instalado : $shaCopied"
    if ($Mode -eq 'Deploy') {
        Write-Host "rollback      : $rollbackCmd"
    } else {
        Write-Host "volver adelante: $forwardHint"
    }
    Write-ServiceStoppedNotice
    Show-State
    exit 18
}

$sync = Wait-SyncAfter $startUtc $SyncTimeoutSec
if (-not $sync) {
    Write-Host "ABORTA (19): el servicio arranco pero no hubo sync_confirmed ni senal de enrolamiento en ${SyncTimeoutSec}s"
    Show-State
    Write-Host "log         : $LogPath"
    exit 19
}

Write-Host "servicio    : Running"
Write-Host "sha despues : $shaCopied"
Write-Host "sync        : $sync"
if ($sync -match 'enrolarse|re-enrolar') {
    Write-Host "nota        : dispositivo pendiente de enrolamiento; el sync se reanuda al enrolar (ADR-0024)"
}
Write-Host "OK: $Mode completado ($what)."
exit 0
