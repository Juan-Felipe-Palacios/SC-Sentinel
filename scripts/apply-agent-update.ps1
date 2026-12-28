#Requires -Version 5.1
<#
.SYNOPSIS
Aplica una actualización del agente SC-Sentinel solicitada por el propio agente.

.DESCRIPTION
Tarea one-shot ejecutada por SYSTEM (o Administradores) desde el Programador de
tareas. Lee `update-request.json`, verifica tamaño y SHA256 del ZIP, lo valida
otra vez con `verify-agent.ps1`, extrae el binario, respalda el actual con la
convención oficial `.bak` + `.bak.sha256`, detiene el servicio, lo sustituye,
arranca y comprueba `/status` (`capture_status` válido y `packets_seen`
creciente con captura activa; en modo solo colector basta el endpoint). Si el
arranque o el health check fallan, restaura el respaldo. Siempre escribe
`logs/update-result.json` y elimina la tarea programada.

No usa %TEMP%: extrae y respalda bajo ProgramData.
#>
[CmdletBinding()]
param(
    [string]$RequestPath = 'C:\ProgramData\SC-Sentinel\update-request.json',
    [string]$Service = 'SC-Sentinel-Agent',
    [string]$Target = 'C:\Program Files\SC-Sentinel\sc-sentinel-agent.exe',
    [string]$ResultPath = 'C:\ProgramData\SC-Sentinel\logs\update-result.json',
    [string]$BackupDir = 'C:\ProgramData\SC-Sentinel\backup',
    [string]$UpdatesDir = 'C:\ProgramData\SC-Sentinel\updates',
    [string]$StatusAddr = '127.0.0.1:8387',
    [int]$StopTimeoutSec = 45,
    [int]$StartTimeoutSec = 45,
    [int]$HealthTimeoutSec = 30,
    [int]$HealthPollSec = 2,
    [switch]$DryRun,
    [switch]$ExportFunctions
)

$ErrorActionPreference = 'Stop'

function Write-TextNoBom {
    param([string]$Path, [string]$Text)
    $dir = Split-Path -Parent $Path
    if ($dir -and -not (Test-Path -LiteralPath $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    $encoding = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Text, $encoding)
}

function Get-ShaHex {
    param([string]$Path)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $stream = [System.IO.File]::OpenRead($Path)
    try {
        $bytes = $sha.ComputeHash($stream)
    } finally {
        $stream.Dispose()
        $sha.Dispose()
    }
    return ([System.BitConverter]::ToString($bytes) -replace '-', '').ToUpperInvariant()
}

function Test-IsAdministrator {
    try {
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = New-Object Security.Principal.WindowsPrincipal($identity)
        return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch {
        return $false
    }
}

function Test-SemVerText {
    param([string]$Version)
    if ([string]::IsNullOrWhiteSpace($Version)) { return $false }
    return ($Version -match '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$')
}

function Test-UpdateRequestShape {
    param($Request)
    if ($null -eq $Request) { return $false }
    $names = @($Request.PSObject.Properties.Name)
    foreach ($required in @('version', 'zip_path', 'sha256', 'size')) {
        if ($names -notcontains $required) { return $false }
    }
    if (-not (Test-SemVerText ([string]$Request.version))) { return $false }
    if ([string]::IsNullOrWhiteSpace([string]$Request.zip_path)) { return $false }
    if ([string]$Request.sha256 -notmatch '^[0-9a-fA-F]{64}$') { return $false }
    $size = 0L
    if (-not [int64]::TryParse([string]$Request.size, [ref]$size)) { return $false }
    if ($size -lt 1) { return $false }
    return $true
}

function Read-UpdateRequest {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        throw "request_not_found: $Path"
    }
    $raw = Get-Content -LiteralPath $Path -Raw -Encoding UTF8
    $request = $raw | ConvertFrom-Json
    if (-not (Test-UpdateRequestShape $request)) {
        throw "request_invalid: esquema de update-request.json inválido"
    }
    return $request
}

function Test-UpdateArtifact {
    param([string]$ZipPath, [string]$ExpectedSha256, [int64]$ExpectedSize)
    if (-not (Test-Path -LiteralPath $ZipPath -PathType Leaf)) {
        return @{ ok = $false; reason = 'zip_ausente' }
    }
    $length = (Get-Item -LiteralPath $ZipPath).Length
    if ($length -ne $ExpectedSize) {
        return @{ ok = $false; reason = "size_invalido: esperado=$ExpectedSize actual=$length" }
    }
    $actual = Get-ShaHex $ZipPath
    if ($actual -ne $ExpectedSha256.ToUpperInvariant()) {
        return @{ ok = $false; reason = "sha256_invalido: esperado=$($ExpectedSha256.ToLowerInvariant()) actual=$($actual.ToLowerInvariant())" }
    }
    return @{ ok = $true; reason = 'ok' }
}

function Expand-UpdatePackage {
    param([string]$ZipPath, [string]$Destination)
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $destFull = [System.IO.Path]::GetFullPath($Destination)
    if (-not $destFull.EndsWith([System.IO.Path]::DirectorySeparatorChar)) {
        $destFull = $destFull + [System.IO.Path]::DirectorySeparatorChar
    }
    if (Test-Path -LiteralPath $Destination) {
        Remove-Item -LiteralPath $Destination -Recurse -Force
    }
    New-Item -ItemType Directory -Path $Destination -Force | Out-Null
    $archive = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
    try {
        foreach ($entry in $archive.Entries) {
            $relative = $entry.FullName -replace '/', '\'
            if ([string]::IsNullOrWhiteSpace($relative)) { continue }
            $candidate = [System.IO.Path]::GetFullPath((Join-Path $Destination $relative))
            if (-not $candidate.StartsWith($destFull, [System.StringComparison]::OrdinalIgnoreCase)) {
                throw "zip_invalido: entrada fuera del destino ($($entry.FullName))"
            }
            if ($relative.EndsWith('\')) {
                New-Item -ItemType Directory -Path $candidate -Force | Out-Null
                continue
            }
            $parent = Split-Path -Parent $candidate
            if ($parent -and -not (Test-Path -LiteralPath $parent)) {
                New-Item -ItemType Directory -Path $parent -Force | Out-Null
            }
            [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $candidate, $true)
        }
    } finally {
        $archive.Dispose()
    }
    $exe = Get-ChildItem -LiteralPath $Destination -Recurse -File -Filter 'sc-sentinel-agent.exe' |
        Select-Object -First 1
    if ($null -eq $exe) {
        throw 'zip_invalido: no contiene sc-sentinel-agent.exe'
    }
    return $exe.FullName
}

function Initialize-PrivateDirectory {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        New-Item -ItemType Directory -Path $Path -Force | Out-Null
    }
    $grant = & icacls.exe $Path /inheritance:r /grant '*S-1-5-18:(OI)(CI)F' /grant '*S-1-5-32-544:(OI)(CI)F' 2>&1
    if ($LASTEXITCODE -ne 0) { throw "icacls grant falló en $Path`: $grant" }
    $owner = & icacls.exe $Path /setowner '*S-1-5-32-544' 2>&1
    if ($LASTEXITCODE -ne 0) { throw "icacls setowner falló en $Path`: $owner" }
}

function Backup-AgentBinary {
    param([string]$TargetPath, [string]$BackupDirectory)
    if (-not (Test-Path -LiteralPath $TargetPath -PathType Leaf)) {
        throw "target_ausente: $TargetPath"
    }
    $bak = Join-Path $BackupDirectory 'sc-sentinel-agent.exe.bak'
    $bakSha = "$bak.sha256"
    $tmp = Join-Path $BackupDirectory 'sc-sentinel-agent.exe.bak.tmp'
    Copy-Item -LiteralPath $TargetPath -Destination $tmp -Force
    $sourceSha = Get-ShaHex $TargetPath
    $copySha = Get-ShaHex $tmp
    if ($sourceSha -ne $copySha) {
        Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
        throw 'backup_invalido: el respaldo temporal no coincide con el binario instalado'
    }
    Move-Item -LiteralPath $tmp -Destination $bak -Force
    Write-TextNoBom -Path $bakSha -Text ("$sourceSha`r`n")
    return @{ path = $bak; sha256 = $sourceSha; sha_file = $bakSha }
}

function Stop-AgentService {
    param([string]$ServiceName, [int]$TimeoutSec)
    & sc.exe stop $ServiceName | Out-Null
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        $state = (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue).Status
        if ($null -eq $state -or [string]$state -eq 'Stopped') { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

function Start-AgentService {
    param([string]$ServiceName, [int]$TimeoutSec)
    & sc.exe start $ServiceName | Out-Null
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        $state = (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue).Status
        if ([string]$state -eq 'Running') { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

function Get-AgentStatusPayload {
    param([string]$Addr, [int]$TimeoutSec = 3)
    $url = "http://$Addr/status"
    $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec $TimeoutSec
    return ($response.Content | ConvertFrom-Json)
}

function Test-StatusPayloadShape {
    param($Status)
    if ($null -eq $Status) { return $false }
    $names = @($Status.PSObject.Properties.Name)
    if ($names -notcontains 'capture_status') { return $false }
    if ($names -notcontains 'packets_seen') { return $false }
    if ([string]::IsNullOrWhiteSpace([string]$Status.capture_status)) { return $false }
    if ([string]$Status.capture_status -notin @('ok', 'degraded', 'disabled')) { return $false }
    $packets = 0L
    if (-not [int64]::TryParse([string]$Status.packets_seen, [ref]$packets)) { return $false }
    if ($packets -lt 0) { return $false }
    return $true
}

function Test-HealthEndpoint {
    param(
        [string]$Addr,
        [int]$TimeoutSec,
        [int]$PollSec = 2
    )
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    $baseline = $null
    while ((Get-Date) -lt $deadline) {
        try {
            $status = Get-AgentStatusPayload -Addr $Addr
            if (Test-StatusPayloadShape $status) {
                # En modo solo colector (capture_status=disabled) el agente no
                # captura paquetes y packets_seen queda en 0: basta con que
                # /status responda con el esquema válido.
                if ([string]$status.capture_status -eq 'disabled') {
                    return $true
                }
                $packets = [int64]$status.packets_seen
                if ($null -eq $baseline) {
                    $baseline = $packets
                } elseif ($packets -gt $baseline) {
                    return $true
                }
            }
        } catch {
            # El servicio puede tardar en abrir el puerto de estado.
        }
        Start-Sleep -Seconds ([Math]::Max(1, $PollSec))
    }
    return $false
}

function Restore-AgentBackup {
    param(
        [string]$BackupPath,
        [string]$ShaPath,
        [string]$TargetPath,
        [string]$ServiceName,
        [int]$StartTimeoutSec
    )
    if (-not (Test-Path -LiteralPath $BackupPath -PathType Leaf)) {
        throw 'rollback_invalido: falta el respaldo'
    }
    if (-not (Test-Path -LiteralPath $ShaPath -PathType Leaf)) {
        throw 'rollback_invalido: falta .bak.sha256'
    }
    $expected = (Get-Content -LiteralPath $ShaPath -Raw).Trim().ToUpperInvariant()
    $actual = Get-ShaHex $BackupPath
    if ($expected -ne $actual) {
        throw 'rollback_invalido: el respaldo no coincide con .bak.sha256'
    }
    Copy-Item -LiteralPath $BackupPath -Destination $TargetPath -Force
    if ((Get-ShaHex $TargetPath) -ne $expected) {
        throw 'rollback_invalido: la copia restaurada no coincide'
    }
    if (-not (Start-AgentService -ServiceName $ServiceName -TimeoutSec $StartTimeoutSec)) {
        throw 'rollback_invalido: el servicio no arranco tras restaurar el respaldo'
    }
}

function Remove-ScheduledUpdateTask {
    param([string]$Version)
    $taskName = "SC-Sentinel-Agent-Update-$Version"
    & schtasks.exe /Delete /TN $taskName /F 2>&1 | Out-Null
}

function Write-UpdateResult {
    param([string]$Path, [string]$Version, [int]$ExitCode, [bool]$RolledBack)
    $payload = [ordered]@{
        version     = $Version
        exit_code   = $ExitCode
        rolled_back = $RolledBack
    }
    $json = $payload | ConvertTo-Json -Compress
    Write-TextNoBom -Path $Path -Text $json
}

if ($ExportFunctions) { return }

$version = ''
$rolledBack = $false
$exitCode = 0

try {
    if (-not $DryRun -and -not (Test-IsAdministrator)) {
        $exitCode = 2
        throw 'requiere_administrador: ejecutar como SYSTEM o Administrador'
    }

    try {
        $request = Read-UpdateRequest -Path $RequestPath
    } catch {
        $exitCode = 10
        throw
    }
    $version = [string]$request.version
    if (-not (Test-SemVerText $version) -or $version -match '[\\/]') {
        $exitCode = 10
        throw "version_invalida: $version"
    }

    $zipFull = [System.IO.Path]::GetFullPath([string]$request.zip_path)
    $expectedSize = [int64]$request.size
    $artifact = Test-UpdateArtifact -ZipPath $zipFull -ExpectedSha256 ([string]$request.sha256) -ExpectedSize $expectedSize
    if (-not $artifact.ok) {
        $exitCode = 11
        throw "artifact_invalido: $($artifact.reason)"
    }

    if ($DryRun) {
        Write-Host "DryRun OK: version=$version zip=$zipFull size=$expectedSize"
        Write-Host "DryRun: se extraería en $UpdatesDir\$version\extracted y se aplicaría sobre $Target (sin tocar servicio)"
        exit 0
    }

    # ADR-0035: el helper vuelve a validar el paquete con verify-agent.ps1
    # antes de tocar el servicio o el binario. El agente ya lo hizo al
    # descargar; esta es la comprobación de la ruta privilegiada.
    $verifyScript = Join-Path (Split-Path -Parent $Target) 'tools\verify-agent.ps1'
    if (-not (Test-Path -LiteralPath $verifyScript -PathType Leaf)) {
        $exitCode = 12
        throw "verify_agent_ausente: $verifyScript"
    }
    $previousPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $verifyOutput = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $verifyScript -ZipPath $zipFull 2>&1
        $verifyExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previousPref
    }
    if ($verifyExit -ne 0) {
        $exitCode = 12
        $tail = ($verifyOutput | Select-Object -Last 5) -join ' | '
        throw "verify_agent_fallido: $tail"
    }

    $extractDir = Join-Path (Join-Path $UpdatesDir $version) 'extracted'
    try {
        $sourceExe = Expand-UpdatePackage -ZipPath $zipFull -Destination $extractDir
    } catch {
        $exitCode = 12
        throw
    }

    Initialize-PrivateDirectory -Path $BackupDir
    Initialize-PrivateDirectory -Path (Split-Path -Parent $ResultPath)
    try {
        $backup = Backup-AgentBinary -TargetPath $Target -BackupDirectory $BackupDir
    } catch {
        $exitCode = 13
        throw
    }

    if (-not (Stop-AgentService -ServiceName $Service -TimeoutSec $StopTimeoutSec)) {
        $exitCode = 14
        throw "no_se_pudo_detener_el_servicio: $Service"
    }

    $sourceSha = Get-ShaHex $sourceExe
    $staging = "$Target.new"
    try {
        $installDir = Split-Path -Parent $Target
        if ($installDir -and -not (Test-Path -LiteralPath $installDir)) {
            New-Item -ItemType Directory -Path $installDir -Force | Out-Null
        }
        Copy-Item -LiteralPath $sourceExe -Destination $staging -Force
        if ((Get-ShaHex $staging) -ne $sourceSha) {
            throw 'copia_invalida: el binario preparado no coincide con el extraído'
        }
        Move-Item -LiteralPath $staging -Destination $Target -Force
        if ((Get-ShaHex $Target) -ne $sourceSha) {
            throw 'copia_invalida: el binario instalado no coincide con el extraído'
        }
    } catch {
        $exitCode = 15
        throw
    }

    $healthy = $false
    try {
        if (-not (Start-AgentService -ServiceName $Service -TimeoutSec $StartTimeoutSec)) {
            throw "servicio_no_arranco: $Service"
        }
        $healthy = Test-HealthEndpoint -Addr $StatusAddr -TimeoutSec $HealthTimeoutSec -PollSec $HealthPollSec
        if (-not $healthy) {
            throw "health_check_fallido: /status no respondió sano en ${HealthTimeoutSec}s"
        }
    } catch {
        $exitCode = 16
        throw
    }

    $exitCode = 0
} catch {
    $message = $_.Exception.Message
    if ($exitCode -eq 0) { $exitCode = 1 }
    Write-Error $message -ErrorAction Continue
    if (-not $DryRun -and $version -and (Get-Command Restore-AgentBackup -ErrorAction SilentlyContinue)) {
        $bak = Join-Path $BackupDir 'sc-sentinel-agent.exe.bak'
        $bakSha = "$bak.sha256"
        # Solo tras sustituir el binario (15) o al fallar arranque/health (16) se
        # restaura el respaldo. En 12-14 el binario instalado no se reemplazó.
        $needsRollback = ($exitCode -in @(15, 16)) -and (Test-Path -LiteralPath $Target)
        if ($needsRollback) {
            try {
                if (-not (Stop-AgentService -ServiceName $Service -TimeoutSec $StopTimeoutSec)) {
                    throw "no se pudo detener el servicio $Service para restaurar"
                }
                Restore-AgentBackup -BackupPath $bak -ShaPath $bakSha -TargetPath $Target -ServiceName $Service -StartTimeoutSec $StartTimeoutSec
                $rolledBack = $true
                Write-Host "Rollback aplicado desde $bak"
            } catch {
                $rolledBack = $false
                $exitCode = 17
                Write-Error "rollback_fallido: $($_.Exception.Message)" -ErrorAction Continue
            }
        }
    }
} finally {
    if (-not $DryRun -and $version) {
        Remove-ScheduledUpdateTask -Version $version
        try {
            Write-UpdateResult -Path $ResultPath -Version $version -ExitCode $exitCode -RolledBack ([bool]$rolledBack)
        } catch {
            Write-Error "no_se_pudo_escribir_resultado: $($_.Exception.Message)" -ErrorAction Continue
        }
    }
}

exit $exitCode
