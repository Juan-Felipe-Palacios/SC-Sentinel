$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$scriptPath = Join-Path (Split-Path -Parent $here) 'apply-agent-update.ps1'
. $scriptPath -ExportFunctions

Add-Type -AssemblyName System.IO.Compression.FileSystem

function Invoke-ApplyUpdateDryRun {
    param([string]$RequestPath, [string]$ResultPath)
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $scriptPath -DryRun -RequestPath $RequestPath -ResultPath $ResultPath 2>$null | Out-Null
        return $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previous
    }
}

function New-TestZip {
    param(
        [string]$ZipPath,
        [string]$ExeName = 'sc-sentinel-agent.exe',
        [switch]$WithoutAgent,
        [switch]$WithoutGui
    )
    $src = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-src-" + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $src -Force | Out-Null
    try {
        if (-not $WithoutAgent) {
            [System.IO.File]::WriteAllText((Join-Path $src $ExeName), 'fake-agent-binary')
        }
        if (-not $WithoutGui) {
            [System.IO.File]::WriteAllText((Join-Path $src 'sc-gui.exe'), 'fake-gui-binary')
        }
        if (Test-Path -LiteralPath $ZipPath) { Remove-Item -LiteralPath $ZipPath -Force }
        [System.IO.Compression.ZipFile]::CreateFromDirectory($src, $ZipPath)
    } finally {
        Remove-Item -LiteralPath $src -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Describe 'Test-SemVerText' {
    It 'acepta versiones semver simples y con sufijo' {
        (Test-SemVerText '0.1.18') | Should Be $true
        (Test-SemVerText '1.2.3-beta.1+build.5') | Should Be $true
    }
    It 'rechaza entradas inválidas' {
        (Test-SemVerText '') | Should Be $false
        (Test-SemVerText 'v0.1.18') | Should Be $false
        (Test-SemVerText '0.1') | Should Be $false
    }
}

Describe 'Test-UpdateRequestShape' {
    It 'acepta un request completo y válido' {
        $request = [pscustomobject]@{
            version = '0.1.18'
            zip_path = 'C:\ProgramData\SC-Sentinel\updates\0.1.18\agent.zip'
            sha256 = ('a' * 64)
            size = 123
        }
        (Test-UpdateRequestShape $request) | Should Be $true
    }
    It 'rechaza campos faltantes, sha inválido o tamaño cero' {
        (Test-UpdateRequestShape $null) | Should Be $false
        (Test-UpdateRequestShape ([pscustomobject]@{ version = '0.1.18'; zip_path = 'x'; sha256 = ('a' * 64) })) | Should Be $false
        (Test-UpdateRequestShape ([pscustomobject]@{ version = '0.1.18'; zip_path = 'x'; sha256 = 'abc'; size = 1 })) | Should Be $false
        (Test-UpdateRequestShape ([pscustomobject]@{ version = '0.1.18'; zip_path = 'x'; sha256 = ('a' * 64); size = 0 })) | Should Be $false
    }
}

Describe 'Test-UpdateArtifact' {
    It 'valida tamaño y SHA256 correctos' {
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-art-" + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        try {
            $file = Join-Path $dir 'agent.zip'
            [System.IO.File]::WriteAllText($file, 'contenido-de-prueba')
            $sha = Get-ShaHex $file
            $size = (Get-Item -LiteralPath $file).Length
            $ok = Test-UpdateArtifact -ZipPath $file -ExpectedSha256 $sha.ToLowerInvariant() -ExpectedSize $size
            $ok.ok | Should Be $true
            $badSize = Test-UpdateArtifact -ZipPath $file -ExpectedSha256 $sha -ExpectedSize ($size + 1)
            $badSize.ok | Should Be $false
            $badSha = Test-UpdateArtifact -ZipPath $file -ExpectedSha256 ('0' * 64) -ExpectedSize $size
            $badSha.ok | Should Be $false
            $missing = Test-UpdateArtifact -ZipPath (Join-Path $dir 'no-existe.zip') -ExpectedSha256 $sha -ExpectedSize $size
            $missing.ok | Should Be $false
        } finally {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

Describe 'Expand-UpdatePackage' {
    It 'extrae el exe dentro del destino' {
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-exp-" + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        try {
            $zip = Join-Path $dir 'agent.zip'
            New-TestZip -ZipPath $zip
            $dest = Join-Path $dir 'extracted'
            $package = Expand-UpdatePackage -ZipPath $zip -Destination $dest
            (Test-Path -LiteralPath $package.agent_exe -PathType Leaf) | Should Be $true
            (Split-Path -Leaf $package.agent_exe) | Should Be 'sc-sentinel-agent.exe'
            (Test-Path -LiteralPath $package.gui_exe -PathType Leaf) | Should Be $true
            (Split-Path -Leaf $package.gui_exe) | Should Be 'sc-gui.exe'
        } finally {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    It 'rechaza un ZIP sin la GUI' {
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-nogui-" + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        try {
            $zip = Join-Path $dir 'agent.zip'
            New-TestZip -ZipPath $zip -WithoutGui
            { Expand-UpdatePackage -ZipPath $zip -Destination (Join-Path $dir 'extracted') } | Should Throw
        } finally {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    It 'rechaza un ZIP sin el binario del agente' {
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-bad-" + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        try {
            $zip = Join-Path $dir 'agent.zip'
            New-TestZip -ZipPath $zip -ExeName 'otro.exe'
            { Expand-UpdatePackage -ZipPath $zip -Destination (Join-Path $dir 'extracted') } | Should Throw
        } finally {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

Describe 'Backup-AgentBinary' {
    It 'crea .bak y .bak.sha256 verificables' {
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-bak-" + [guid]::NewGuid().ToString('N'))
        $backup = Join-Path $dir 'backup'
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        New-Item -ItemType Directory -Path $backup -Force | Out-Null
        try {
            $target = Join-Path $dir 'sc-sentinel-agent.exe'
            [System.IO.File]::WriteAllText($target, 'binario-anterior')
            $expected = Get-ShaHex $target
            $result = Backup-AgentBinary -TargetPath $target -BackupDirectory $backup
            (Test-Path -LiteralPath (Join-Path $backup 'sc-sentinel-agent.exe.bak')) | Should Be $true
            (Test-Path -LiteralPath (Join-Path $backup 'sc-sentinel-agent.exe.bak.sha256')) | Should Be $true
            $result.sha256 | Should Be $expected
            (Get-ShaHex $result.path) | Should Be $expected
            ((Get-Content -LiteralPath $result.sha_file -Raw).Trim()) | Should Be $expected
        } finally {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

Describe 'Backup-GuiBinary y rollback de la GUI' {
    It 'respalda sc-gui.exe con .bak y .bak.sha256' {
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-gui-bak-" + [guid]::NewGuid().ToString('N'))
        $backup = Join-Path $dir 'backup'
        New-Item -ItemType Directory -Path $backup -Force | Out-Null
        try {
            $gui = Join-Path $dir 'sc-gui.exe'
            [System.IO.File]::WriteAllText($gui, 'gui-anterior')
            $expected = Get-ShaHex $gui
            $result = Backup-GuiBinary -TargetPath $gui -BackupDirectory $backup
            (Split-Path -Leaf $result.path) | Should Be 'sc-gui.exe.bak'
            (Test-Path -LiteralPath (Join-Path $backup 'sc-gui.exe.bak.sha256')) | Should Be $true
            $result.sha256 | Should Be $expected
            (Get-ShaHex $result.path) | Should Be $expected
        } finally {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    It 'restaura la GUI anterior tras un reemplazo fallido' {
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-gui-rb-" + [guid]::NewGuid().ToString('N'))
        $backupDir = Join-Path $dir 'backup'
        New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
        try {
            $gui = Join-Path $dir 'sc-gui.exe'
            [System.IO.File]::WriteAllText($gui, 'gui-anterior')
            $backup = Backup-GuiBinary -TargetPath $gui -BackupDirectory $backupDir
            Install-BinaryFile -SourcePath $backup.path -TargetPath $gui -Label 'gui'
            [System.IO.File]::WriteAllText($gui, 'gui-nueva')
            Restore-GuiBackup -TargetPath $gui -BackupPath $backup.path -ShaPath $backup.sha_file -Existed $true
            [System.IO.File]::ReadAllText($gui) | Should Be 'gui-anterior'
        } finally {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    It 'quita la GUI nueva si antes no existía' {
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-gui-new-" + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        try {
            $gui = Join-Path $dir 'sc-gui.exe'
            [System.IO.File]::WriteAllText($gui, 'gui-nueva')
            Restore-GuiBackup -TargetPath $gui -BackupPath (Join-Path $dir 'no.bak') -ShaPath (Join-Path $dir 'no.bak.sha256') -Existed $false
            (Test-Path -LiteralPath $gui) | Should Be $false
        } finally {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    It 'rechaza un respaldo cuya firma no coincide' {
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-gui-sha-" + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        try {
            $bak = Join-Path $dir 'sc-gui.exe.bak'
            $sha = "$bak.sha256"
            [System.IO.File]::WriteAllText($bak, 'gui-anterior')
            [System.IO.File]::WriteAllText($sha, ('0' * 64))
            $target = Join-Path $dir 'sc-gui.exe'
            [System.IO.File]::WriteAllText($target, 'gui-nueva')
            { Restore-BinaryFile -BackupPath $bak -ShaPath $sha -TargetPath $target } | Should Throw
            [System.IO.File]::ReadAllText($target) | Should Be 'gui-nueva'
        } finally {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    It 'espera a que la GUI cierre y falla con proceso abierto' {
        (Wait-GuiClosed -GuiPath (Join-Path ([System.IO.Path]::GetTempPath()) 'sc-gui-inexistente.exe') -TimeoutSec 1) | Should Be $true
        $self = Get-Process -Id $PID
        $fakeGui = Join-Path ([System.IO.Path]::GetTempPath()) ((($self.ProcessName) + '.exe'))
        (Wait-GuiClosed -GuiPath $fakeGui -TimeoutSec 0) | Should Be $false
    }
}

Describe 'Rutas derivadas del helper' {
    It 'deriva instalación de la ubicación del script y datos de ProgramData' {
        (Split-Path -Leaf $Target) | Should Be 'sc-sentinel-agent.exe'
        (Split-Path -Parent $Target) | Should Be (Split-Path -Parent (Split-Path -Parent $scriptPath))
        (Split-Path -Leaf $GuiTarget) | Should Be 'sc-gui.exe'
        (Split-Path -Parent $GuiTarget) | Should Be (Split-Path -Parent $Target)
        $expectedData = Join-Path $env:ProgramData 'SC-Sentinel'
        $DataDir | Should Be $expectedData
        (Split-Path -Parent $RequestPath) | Should Be $expectedData
        (Join-Path (Split-Path -Parent $ResultPath) 'update-result.json') | Should Be $ResultPath
    }
}

Describe 'rollback del binario' {
    It 'lanza si el servicio no arranca tras restaurar el respaldo' {
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-rb-" + [guid]::NewGuid().ToString('N'))
        $backupDir = Join-Path $dir 'backup'
        New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
        try {
            $target = Join-Path $dir 'sc-sentinel-agent.exe'
            [System.IO.File]::WriteAllText($target, 'binario-anterior')
            $backup = Backup-AgentBinary -TargetPath $target -BackupDirectory $backupDir
            [System.IO.File]::WriteAllText($target, 'binario-nuevo')
            Mock Start-AgentService { return $false }
            { Restore-AgentBackup -BackupPath $backup.path -ShaPath $backup.sha_file -TargetPath $target -ServiceName 'SC-Sentinel-Agent-Test' -StartTimeoutSec 1 } | Should Throw
            [System.IO.File]::ReadAllText($target) | Should Be 'binario-anterior'
        } finally {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    It 'restaura el binario y termina si el servicio arranca' {
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-rb-" + [guid]::NewGuid().ToString('N'))
        $backupDir = Join-Path $dir 'backup'
        New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
        try {
            $target = Join-Path $dir 'sc-sentinel-agent.exe'
            [System.IO.File]::WriteAllText($target, 'binario-anterior')
            $backup = Backup-AgentBinary -TargetPath $target -BackupDirectory $backupDir
            [System.IO.File]::WriteAllText($target, 'binario-nuevo')
            Mock Start-AgentService { return $true }
            Restore-AgentBackup -BackupPath $backup.path -ShaPath $backup.sha_file -TargetPath $target -ServiceName 'SC-Sentinel-Agent-Test' -StartTimeoutSec 1
            [System.IO.File]::ReadAllText($target) | Should Be 'binario-anterior'
        } finally {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

Describe 'Test-StatusPayloadShape y Write-UpdateResult' {
    It 'acepta un payload de estado con capture_status y packets_seen' {
        (Test-StatusPayloadShape ([pscustomobject]@{ capture_status = 'ok'; packets_seen = 10 })) | Should Be $true
        (Test-StatusPayloadShape ([pscustomobject]@{ capture_status = 'disabled'; packets_seen = 0 })) | Should Be $true
    }
    It 'rechaza payloads incompletos' {
        (Test-StatusPayloadShape $null) | Should Be $false
        (Test-StatusPayloadShape ([pscustomobject]@{ capture_status = ''; packets_seen = 0 })) | Should Be $false
        (Test-StatusPayloadShape ([pscustomobject]@{ capture_status = 'ok'; packets_seen = -1 })) | Should Be $false
        (Test-StatusPayloadShape ([pscustomobject]@{ capture_status = 'ok' })) | Should Be $false
        (Test-StatusPayloadShape ([pscustomobject]@{ capture_status = 'otro'; packets_seen = 1 })) | Should Be $false
    }
    It 'escribe update-result.json con el esquema esperado' {
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-res-" + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        try {
            $path = Join-Path $dir 'update-result.json'
            Write-UpdateResult -Path $path -Version '0.1.18' -ExitCode 0 -RolledBack $false
            $parsed = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
            $parsed.version | Should Be '0.1.18'
            $parsed.exit_code | Should Be 0
            $parsed.rolled_back | Should Be $false
        } finally {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

Describe 'Remove-ScheduledUpdateTask' {
    It 'no lanza cuando la tarea no existe' {
        { Remove-ScheduledUpdateTask -Version '99.99.99' } | Should Not Throw
    }
    It 'elimina una tarea creada con schtasks.exe' {
        $taskName = 'SC-Sentinel-Agent-Update-1.2.3'
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-task-" + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        try {
            # Crear una tarea real con schtasks.exe
            $createOutput = & schtasks.exe /Create /TN $taskName /TR 'cmd /c echo test' /SC ONCE /ST 23:59 /F 2>&1
            $createExit = $LASTEXITCODE
            $createExit | Should Be 0
            # Verificar que la tarea existe
            $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
            ($null -ne $task) | Should Be $true
            # Eliminar con el helper
            { Remove-ScheduledUpdateTask -Version '1.2.3' } | Should Not Throw
            # Verificar que la tarea ya no existe
            $taskAfter = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
            ($null -eq $taskAfter) | Should Be $true
        } finally {
            # Limpieza por si el test falla a mitad
            Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

Describe 'DryRun de apply-agent-update.ps1' {
    It 'sale 0 con request y ZIP válidos sin escribir resultado' {
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-dry-" + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        try {
            $zip = Join-Path $dir 'agent.zip'
            New-TestZip -ZipPath $zip
            $sha = (Get-ShaHex $zip).ToLowerInvariant()
            $size = (Get-Item -LiteralPath $zip).Length
            $requestPath = Join-Path $dir 'update-request.json'
            $resultPath = Join-Path $dir 'update-result.json'
            $request = [ordered]@{
                version = '0.1.18'
                zip_path = $zip
                sha256 = $sha
                size = $size
            }
            [System.IO.File]::WriteAllText($requestPath, ($request | ConvertTo-Json -Compress))
            $code = Invoke-ApplyUpdateDryRun -RequestPath $requestPath -ResultPath $resultPath
            $code | Should Be 0
            (Test-Path -LiteralPath $resultPath) | Should Be $false
        } finally {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    It 'sale 10 con request inválido' {
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-inv-" + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        try {
            $requestPath = Join-Path $dir 'update-request.json'
            [System.IO.File]::WriteAllText($requestPath, '{"version":"bad"}')
            $code = Invoke-ApplyUpdateDryRun -RequestPath $requestPath -ResultPath (Join-Path $dir 'update-result.json')
            $code | Should Be 10
        } finally {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    It 'sale 11 si el SHA256 no coincide' {
        $dir = Join-Path ([System.IO.Path]::GetTempPath()) ("sc-au-sha-" + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        try {
            $zip = Join-Path $dir 'agent.zip'
            New-TestZip -ZipPath $zip
            $size = (Get-Item -LiteralPath $zip).Length
            $requestPath = Join-Path $dir 'update-request.json'
            $request = [ordered]@{
                version = '0.1.18'
                zip_path = $zip
                sha256 = ('0' * 64)
                size = $size
            }
            [System.IO.File]::WriteAllText($requestPath, ($request | ConvertTo-Json -Compress))
            $code = Invoke-ApplyUpdateDryRun -RequestPath $requestPath -ResultPath (Join-Path $dir 'update-result.json')
            $code | Should Be 11
        } finally {
            Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}
