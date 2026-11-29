# Habilita la captura live en el servicio SC-Sentinel-Agent.
#
# El agente decide la captura por CLI (no hay sección [capture] en config.toml):
# el instalador arrancó el servicio con `--no-capture` (modo collector-only).
# Este script reescribe ImagePath sin ese flag y con `--interface` explícita.
# Por defecto reinicia el servicio y verifica /status; con -NoRestart solo
# actualiza el ImagePath y sale, para que el reinicio lo haga el deploy.
#
# Requiere consola elevada.
#
# Uso:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\enable-live-capture.ps1
#   ... -Interface "\Device\NPF_{5ED97C9D-...}"   # o se reusa la del ImagePath actual
#   ... -NoRestart                               # solo ImagePath, sin tocar el servicio

param(
    [string]$Service = "SC-Sentinel-Agent",
    [string]$Exe = "C:\Program Files\SC-Sentinel\sc-sentinel-agent.exe",
    [string]$Config = "C:\ProgramData\SC-Sentinel\config\config.toml",
    [string]$Interface,
    [string]$StatusUrl = "http://127.0.0.1:8387/status",
    [switch]$NoRestart
)

$ErrorActionPreference = "Stop"
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw "Ejecuta este script en una consola elevada (Administrador)."
}

Import-Module (Join-Path $PSScriptRoot "lib\agent-binpath.psm1") -Force

$key = "HKLM:\SYSTEM\CurrentControlSet\Services\$Service"
$current = (Get-ItemProperty -Path $key -Name ImagePath).ImagePath
Write-Host "ImagePath actual : $current"

# Conserva --config del valor actual si existe; si no, usa el de por defecto.
$configArg = $Config
if ($current -match '--config\s+"([^"]+)"') { $configArg = $Matches[1] }

# Reutiliza la interfaz ya configurada en el ImagePath; nunca un GUID hardcoded
# de un equipo concreto (§6.6: \Device\NPF_{GUID}, no nombre amigable).
$interfaceArg = $Interface
if ([string]::IsNullOrWhiteSpace($interfaceArg) -and $current -match '--interface\s+"([^"]+)"') {
    $interfaceArg = $Matches[1]
}
if ([string]::IsNullOrWhiteSpace($interfaceArg)) {
    throw 'Debe indicar -Interface con \Device\NPF_{GUID} o que el ImagePath actual ya contenga --interface.'
}
if ($interfaceArg -notmatch '^\\Device\\NPF_\{[0-9A-Fa-f-]{36}\}$') {
    throw "-Interface debe ser \\Device\\NPF_{GUID}; no el nombre amigable (§6.6). Valor: forma no válida (oculto)."
}

$newPath = Set-AgentImagePath -ServiceKey $key -BinPath $Exe `
    -ConfigFile $configArg -CaptureInterface $interfaceArg
Write-Host "ImagePath nuevo  : $newPath"

if ($NoRestart) {
    Write-Host "Modo -NoRestart  : ImagePath actualizado; el servicio no se detuvo."
    exit 0
}

# Reinicia para que el SCM relance con la línea nueva.
sc.exe stop $Service | Out-Null
try { (Get-Service -Name $Service).WaitForStatus('Stopped', [TimeSpan]::FromSeconds(20)) } catch { throw "no llegó a Stopped: $($_.Exception.Message)" }
sc.exe start $Service | Out-Null
try { (Get-Service -Name $Service).WaitForStatus('Running', [TimeSpan]::FromSeconds(20)) } catch { throw "no volvió a Running: $($_.Exception.Message)" }

Start-Sleep -Seconds 8
$first = Invoke-RestMethod -Uri $StatusUrl -TimeoutSec 5
Start-Sleep -Seconds 6
$second = Invoke-RestMethod -Uri $StatusUrl -TimeoutSec 5

Write-Host "capture_status    : $($first.capture_status)"
Write-Host "packets_seen      : $($first.packets_seen) -> $($second.packets_seen)"
Write-Host "interface         : $($second.interface)"
Write-Host "service_state     : $($second.service_state)"
