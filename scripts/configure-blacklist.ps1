#Requires -Version 5.1
<#
.SYNOPSIS
    Configura la blacklist por URL del servicio SC-Sentinel-Agent.

.DESCRIPTION
    Escribe `blacklist_url` y `blacklist_refresh_hours` en la sección
    `[detection]` del config.toml del agente. Es idempotente: si los valores ya
    coinciden, no toca el archivo. Antes de escribir guarda un respaldo con
    marca de tiempo, y escribe UTF-8 sin BOM conservando el fin de línea del
    archivo original.

    Nunca imprime el contenido del config: solo rutas, nombres de clave y
    valores no secretos de la blacklist.

    No reinicia el servicio: para aplicar los cambios, reiniciar el servicio es
    una acción N3 y se hace con los scripts oficiales (ver el runbook).

.PARAMETER ConfigPath
    Ruta del config.toml. Por defecto, la del servicio instalado.

.PARAMETER BlacklistUrl
    URL HTTPS del feed. Debe ser pública: se rechazan loopback, direcciones
    privadas, link-local y esquemas distintos de HTTPS (AGENTS.md §8.3).

.PARAMETER RefreshHours
    0 = solo al arrancar; 2..168 = refresco periódico en horas. El agente
    rechaza valores entre 1 y 2.

.PARAMETER DryRun
    Muestra qué cambiaría y termina sin escribir ni respaldar nada.

.EXAMPLE
    pwsh ./scripts/configure-blacklist.ps1 -DryRun

.EXAMPLE
    pwsh ./scripts/configure-blacklist.ps1 -RefreshHours 6
#>
[CmdletBinding()]
param(
    [string]$ConfigPath = 'C:\ProgramData\SC-Sentinel\config\config.toml',

    [string]$BlacklistUrl = 'https://raw.githubusercontent.com/bitwire-it/ipblocklist/main/inbound.txt',

    [ValidateRange(0, 168)]
    [int]$RefreshHours = 2,

    [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Exit-WithError {
    param([string]$Message, [int]$Code = 1)
    [Console]::Error.WriteLine("configure-blacklist: $Message")
    exit $Code
}

# --- Validación de parámetros ------------------------------------------------

if ($RefreshHours -eq 1) {
    Exit-WithError 'RefreshHours=1 no es válido: usar 0 (solo al arrancar) o 2..168.' 2
}

$parsedUri = $null
if (-not [uri]::TryCreate($BlacklistUrl, [System.UriKind]::Absolute, [ref]$parsedUri)) {
    Exit-WithError "BlacklistUrl no es una URL absoluta válida." 2
}
if ($parsedUri.Scheme -ne 'https') {
    Exit-WithError "BlacklistUrl debe usar HTTPS (esquema actual: $($parsedUri.Scheme))." 2
}
if ($parsedUri.IsLoopback) {
    Exit-WithError 'BlacklistUrl no puede apuntar a loopback.' 2
}

$resolvedHost = $null
try {
    $resolvedHost = [System.Net.Dns]::GetHostAddresses($parsedUri.Host)
} catch {
    Exit-WithError "No se pudo resolver el host de BlacklistUrl ($($parsedUri.Host)); revisar la red o el DNS." 1
}
foreach ($address in $resolvedHost) {
    $bytes = $address.GetAddressBytes()
    $isPrivate = $false
    if ($address.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetwork) {
        $isPrivate =
            $bytes[0] -eq 0 -or
            $bytes[0] -eq 10 -or
            $bytes[0] -eq 127 -or
            ($bytes[0] -eq 169 -and $bytes[1] -eq 254) -or
            ($bytes[0] -eq 172 -and $bytes[1] -ge 16 -and $bytes[1] -le 31) -or
            ($bytes[0] -eq 192 -and $bytes[1] -eq 168)
    } elseif ($address.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetworkV6) {
        # fc00::/7 (unique local), fe80::/10 (link-local), ::1 y ::.
        $isPrivate =
            ($bytes[0] -band 0xfe) -eq 0xfc -or
            ($bytes[0] -eq 0xfe -and ($bytes[1] -band 0xc0) -eq 0x80) -or
            [System.Net.IPAddress]::IPv6Loopback.Equals($address) -or
            [System.Net.IPAddress]::IPv6Any.Equals($address)
    }
    if ($isPrivate) {
        Exit-WithError "BlacklistUrl resuelve a una dirección privada o reservada ($address); se rechaza." 2
    }
}

if (-not (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) {
    Exit-WithError "No existe el config: $ConfigPath" 1
}

$needsElevation = $ConfigPath.StartsWith('C:\ProgramData\', [System.StringComparison]::OrdinalIgnoreCase)
if ($needsElevation -and -not $DryRun) {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        Exit-WithError "Escribir en $ConfigPath requiere una consola elevada. Usar -DryRun para revisar sin escribir." 1
    }
}

# --- Edición del TOML --------------------------------------------------------

function ConvertTo-TomlString {
    param([string]$Value)
    $escaped = $Value.Replace('\', '\\').Replace('"', '\"')
    return '"' + $escaped + '"'
}

$desiredUrlLine = 'blacklist_url = ' + (ConvertTo-TomlString $BlacklistUrl)
$desiredRefreshLine = "blacklist_refresh_hours = $RefreshHours"

$originalText = [System.IO.File]::ReadAllText($ConfigPath)
$newline = if ($originalText.Contains("`r`n")) { "`r`n" } else { "`n" }
$lines = [System.Collections.Generic.List[string]]::new()
foreach ($line in ($originalText -split "`r?`n")) { $lines.Add($line) }

# Quitar el último elemento vacío que deja un salto final, para poder
# reconstruir el archivo sin perder ni duplicar el salto.
$hadTrailingNewline = $false
if ($lines.Count -gt 0 -and $lines[$lines.Count - 1] -eq '') {
    $lines.RemoveAt($lines.Count - 1)
    $hadTrailingNewline = $true
}

$headerPattern = '^\s*\[[^\]]+\]\s*(#.*)?$'
$detectionPattern = '^\s*\[detection\]\s*(#.*)?$'

$detectionIndex = -1
for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match $detectionPattern) { $detectionIndex = $i; break }
}

$changes = [System.Collections.Generic.List[string]]::new()

if ($detectionIndex -lt 0) {
    $lines.Add('')
    $lines.Add('[detection]')
    $lines.Add($desiredUrlLine)
    $lines.Add($desiredRefreshLine)
    $changes.Add('sección [detection] creada con blacklist_url y blacklist_refresh_hours')
} else {
    $sectionEnd = $lines.Count
    for ($i = $detectionIndex + 1; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match $headerPattern) { $sectionEnd = $i; break }
    }

    $urlIndex = -1
    $refreshIndex = -1
    for ($i = $detectionIndex + 1; $i -lt $sectionEnd; $i++) {
        if ($urlIndex -lt 0 -and $lines[$i] -match '^\s*blacklist_url\s*=') { $urlIndex = $i }
        if ($refreshIndex -lt 0 -and $lines[$i] -match '^\s*blacklist_refresh_hours\s*=') { $refreshIndex = $i }
    }

    if ($urlIndex -ge 0) {
        if ($lines[$urlIndex] -ne $desiredUrlLine) {
            $lines[$urlIndex] = $desiredUrlLine
            $changes.Add('blacklist_url actualizada')
        }
    } else {
        $lines.Insert($sectionEnd, $desiredUrlLine)
        $sectionEnd++
        $changes.Add('blacklist_url agregada')
    }

    if ($refreshIndex -ge 0) {
        if ($lines[$refreshIndex] -ne $desiredRefreshLine) {
            $lines[$refreshIndex] = $desiredRefreshLine
            $changes.Add('blacklist_refresh_hours actualizado')
        }
    } else {
        $insertAt = $sectionEnd
        $lines.Insert($insertAt, $desiredRefreshLine)
        $changes.Add('blacklist_refresh_hours agregada')
    }
}

$updatedText = [string]::Join($newline, $lines)
if ($hadTrailingNewline) { $updatedText += $newline }

if ($changes.Count -eq 0) {
    Write-Host "Sin cambios: $ConfigPath ya tiene la blacklist configurada como se pidió."
    exit 0
}

Write-Host "Cambios previstos en $ConfigPath"
foreach ($change in $changes) { Write-Host "  - $change" }
Write-Host "  - blacklist_url = $BlacklistUrl"
Write-Host "  - blacklist_refresh_hours = $RefreshHours"

if ($DryRun) {
    Write-Host 'DryRun: no se escribió ningún archivo.'
    exit 0
}

# --- Respaldo y escritura ----------------------------------------------------

$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$backupPath = "$ConfigPath.bak-blacklist-$stamp"
Copy-Item -LiteralPath $ConfigPath -Destination $backupPath -Force

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
try {
    [System.IO.File]::WriteAllText($ConfigPath, $updatedText, $utf8NoBom)
} catch {
    Exit-WithError "No se pudo escribir el config: $($_.Exception.Message). Respaldo disponible en $backupPath" 1
}

# --- Verificación posterior --------------------------------------------------

$writtenText = [System.IO.File]::ReadAllText($ConfigPath)
$writtenLines = $writtenText -split "`r?`n"
$verifySection = $false
$seenUrl = $false
$seenRefresh = $false
foreach ($line in $writtenLines) {
    if ($line -match $detectionPattern) { $verifySection = $true; continue }
    if ($line -match $headerPattern) { $verifySection = $false; continue }
    if (-not $verifySection) { continue }
    if ($line -eq $desiredUrlLine) { $seenUrl = $true }
    if ($line -eq $desiredRefreshLine) { $seenRefresh = $true }
}

if (-not ($seenUrl -and $seenRefresh)) {
    Exit-WithError "La verificación posterior falló (blacklist_url=$seenUrl, blacklist_refresh_hours=$seenRefresh). Restaurar desde $backupPath" 1
}

Write-Host "Config actualizado y verificado. Respaldo: $backupPath"
Write-Host 'El servicio no se reinició: aplicar el cambio requiere reiniciar SC-Sentinel-Agent (N3).'
exit 0
