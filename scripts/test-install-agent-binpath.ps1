# scripts/test-install-agent-binpath.ps1 — verifica Get-AgentBinPath (sin instalar nada).
# Uso: pwsh -File scripts/test-install-agent-binpath.ps1  (exit 0 = ok)

$ErrorActionPreference = "Stop"
Import-Module (Join-Path $PSScriptRoot "lib\agent-binpath.psm1")

$bin = "C:\Program Files\SC-Sentinel\sc-sentinel-agent.exe"
$cfg = "C:\ProgramData\SC-Sentinel\config\config.toml"
$failures = @()

function Assert-Eq {
 param([string]$Name, [string]$Expected, [string]$Actual)
 if ($Expected -ne $Actual) {
  $script:failures += "$Name`n  esperado: $Expected`n  actual  : $Actual"
 }
}

# 1. Sin -CaptureInterface: el modulo no añade argumentos (workaround SCM: el
#    servicio recibia '-config' donde el ImagePath decia '--config', run
#    45268816783). El modo collector-only lo aplica el agente
#    (with_service_defaults: config instalado y --no-capture), no la linea de
#    ordenes.
Assert-Eq "default es collector-only" `
 "`"$bin`"" `
 (Get-AgentBinPath -BinPath $bin -ConfigFile $cfg)

# 2. Con -CaptureInterface: captura local en la interfaz indicada.
Assert-Eq "captura local" `
 "`"$bin`" --config `"$cfg`" --interface `"Intel(R) Wireless-AC 9560 160MHz`"" `
 (Get-AgentBinPath -BinPath $bin -ConfigFile $cfg -CaptureInterface "Intel(R) Wireless-AC 9560 160MHz")

# 3. Las comillas internas sobreviven (el binPath tiene espacios en la ruta y en la interfaz).
$withSpaces = Get-AgentBinPath -BinPath $bin -ConfigFile $cfg -CaptureInterface "Intel(R) Wireless-AC 9560 160MHz"
if ($withSpaces -notmatch '^"C:\\Program Files\\SC-Sentinel\\sc-sentinel-agent\.exe" ') {
 $failures += "el binario no queda citado al inicio: $withSpaces"
}
if ($withSpaces -notmatch '--interface "Intel\(R\) Wireless-AC 9560 160MHz"$') {
 $failures += "la interfaz no queda citada al final: $withSpaces"
}

# 4. La interfaz se reutiliza del ImagePath (D12): devuelve GUID-A y nunca el
#    GUID-B del fixture de enable-live-capture. El helper es puro: sin registro.
$guidA = '{5ED97C9D-1111-4A2B-9C3D-00000000000A}'
$guidB = '{5ED97C9D-2222-4A2B-9C3D-00000000000B}'
$imageA = '"C:\Program Files\SC-Sentinel\sc-sentinel-agent.exe" --config "C:\ProgramData\SC-Sentinel\config\config.toml" --interface "\Device\NPF_' + $guidA + '"'
$devA = '\Device\NPF_' + $guidA
$devB = '\Device\NPF_' + $guidB
$gotInterface = Get-InterfaceFromImagePath -ImagePath $imageA
Assert-Eq "reutiliza la interfaz del ImagePath" $devA $gotInterface
if ($gotInterface -eq $devB) { $failures += "devolvio GUID-B en vez de GUID-A" }
Assert-Eq "ImagePath sin --interface devuelve vacio" '' (Get-InterfaceFromImagePath -ImagePath '"C:\Program Files\SC-Sentinel\sc-sentinel-agent.exe" --no-capture')
Assert-Eq "ImagePath vacio devuelve vacio" '' (Get-InterfaceFromImagePath -ImagePath '')

if ($failures.Count -gt 0) {
 Write-Host "FALLOS:" -ForegroundColor Red
 $failures | ForEach-Object { Write-Host " - $_" -ForegroundColor Red }
 exit 1
}
Write-Host "OK: Get-AgentBinPath (collector-only por defecto sin argumentos, captura local con -CaptureInterface, comillas intactas)"
exit 0
