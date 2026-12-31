$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$scriptPath = Join-Path $here '..\deploy-agent-service.ps1'
$fixture = Join-Path $here 'fixtures\deploy-agent-service.log.txt'
$enrollFixture = Join-Path $here 'fixtures\deploy-agent-service-enrollment.log.txt'

$env:SC_DEPLOY_TEST_MODE = '1'
. $scriptPath -ExportFunctions
Remove-Item Env:\SC_DEPLOY_TEST_MODE -ErrorAction SilentlyContinue

Describe 'deploy-agent-service Get-LineStamp' {
    It 'conserva la fraccion de segundo' {
        $line = '2026-11-13T21:52:32.634451Z  INFO x event="spool_flushed" pending=0'
        (Get-LineStamp $line).ToString('o') | Should Be '2026-11-13T21:52:32.6344510Z'
    }

    It 'acepta una linea sin fraccion' {
        $line = '2026-11-13T21:52:30Z  INFO x event="spool_flushed" pending=0'
        (Get-LineStamp $line).ToString('o') | Should Be '2026-11-13T21:52:30.0000000Z'
    }

    It 'devuelve null si no hay sello ISO' {
        Get-LineStamp 'sin fecha' | Should Be $null
    }
}

Describe 'deploy-agent-service Wait-SpoolFlushed' {
    BeforeEach {
        $script:LogPath = $fixture
    }

    It 'acepta con since 21:52:31.000Z' {
        $since = [datetime]::Parse('2026-11-13T21:52:31.000Z', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal)
        $line = Wait-SpoolFlushed $since 1
        $line | Should Not Be $null
        $line | Should Match 'spool_flushed'
    }

    It 'acepta con since 21:52:32.377Z' {
        $since = [datetime]::Parse('2026-11-13T21:52:32.377Z', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal)
        $line = Wait-SpoolFlushed $since 1
        $line | Should Not Be $null
        $line | Should Match 'spool_flushed'
    }

    It 'rechaza con since 21:52:33.000Z' {
        $since = [datetime]::Parse('2026-11-13T21:52:33.000Z', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal)
        $line = Wait-SpoolFlushed $since 1
        $line | Should Be $null
    }
}

Describe 'deploy-agent-service enrolamiento posterior a la instalacion (ADR-0024)' {
    BeforeEach {
        $script:LogPath = $enrollFixture
    }

    It 'acepta spool_flushed con pending>0' {
        $since = [datetime]::Parse('2026-11-30T14:26:43.000Z', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal)
        $line = Wait-SpoolFlushed $since 1
        $line | Should Not Be $null
        $line | Should Match 'pending=11561'
    }

    It 'acepta la senal de enrolamiento como confirmation de arranque' {
        $since = [datetime]::Parse('2026-11-30T14:27:03.000Z', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal)
        $line = Wait-SyncAfter $since 1
        $line | Should Not Be $null
        $line | Should Match 'enrolarse|re-enrolar'
    }

    It 'rechaza una senal vieja' {
        $since = [datetime]::Parse('2026-11-30T14:27:05.000Z', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal)
        $line = Wait-SyncAfter $since 1
        $line | Should Be $null
    }
}

Describe 'deploy-agent-service Wait-SyncAfter reintenta POST /sync-now' {
    BeforeEach {
        $script:LogPath = $fixture
        $script:PermitirDisparoSync = $true
        $script:SyncCalls = 0
        $script:Since = [datetime]::Parse('2026-11-13T21:53:00.000Z', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal)
        Mock Get-SyncIntervalSeconds { return 0 }
    }

    AfterEach {
        $script:PermitirDisparoSync = $false
    }

    It 'reintenta tras un fallo de conexion al arrancar' {
        Mock Request-SyncNow { $script:SyncCalls++; return 0 }
        $null = Wait-SyncAfter $script:Since 3 1
        ($script:SyncCalls -ge 2) | Should Be $true
    }

    It 'sigue pidiendo con 202 hasta confirmar' {
        Mock Request-SyncNow { $script:SyncCalls++; return 202 }
        $null = Wait-SyncAfter $script:Since 3 1
        ($script:SyncCalls -ge 2) | Should Be $true
    }

    It 'no reintenta cuando el agente no tiene /sync-now (404)' {
        Mock Request-SyncNow { $script:SyncCalls++; return 404 }
        $null = Wait-SyncAfter $script:Since 3 1
        $script:SyncCalls | Should Be 1
    }
}