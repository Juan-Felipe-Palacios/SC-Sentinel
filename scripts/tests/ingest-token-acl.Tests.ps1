# Pester 3.4 (Windows PowerShell 5.1): sintaxis Should Be / Should Match.
# B1/N6: la regla de la ACL del token vive en scripts\lib\ingest-token-acl.psm1
# y es pura, asi que las dos ramas (aceptar el archivo y fallar cerrado) se
# ejercitan sin elevacion, sin instalar el servicio y sin tocar archivos ajenos.
# Pester 3.4 no comparte variables entre el cuerpo de Describe y BeforeAll: los
# preparativos van en funciones de este archivo, que si resuelven en los It.

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$modulePath = (Resolve-Path (Join-Path $here '..\lib\ingest-token-acl.psm1')).Path
Import-Module $modulePath -Force

function New-TestAce {
    param(
        [string]$Sid,
        [string]$Type = 'Allow',
        [object]$Rights = [System.Security.AccessControl.FileSystemRights]::FullControl,
        [bool]$Inherited = $false
    )
    [pscustomobject]@{ Sid = $Sid; AccessType = $Type; Rights = $Rights; IsInherited = $Inherited }
}

# Reproduce la ACL que el .nsi aplica a $INSTDIR\installer (sin herencia,
# SYSTEM y Administradores con control total, herencia a archivos), lee el
# resultado y limpia. Devuelve el codigo de icacls y la ACL del directorio.
function Get-InstallerAclProbe {
    param([string]$Dir)
    New-Item -ItemType Directory -Path $Dir -Force | Out-Null
    try {
        icacls $Dir /inheritance:r /grant '*S-1-5-18:(OI)(CI)F' /grant '*S-1-5-32-544:(OI)(CI)F' 2>&1 | Out-Null
        $code = $LASTEXITCODE
        $acl = Get-Acl -LiteralPath $Dir
        return [pscustomobject]@{ ExitCode = $code; Acl = $acl; Dir = $Dir }
    } finally {
        icacls $Dir /reset 2>&1 | Out-Null
        Remove-Item -LiteralPath $Dir -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Describe 'Test-ScsIngestTokenAcl (regla pura de la ACL del token)' {
    It 'acepta FullControl solo para SYSTEM y Administradores' {
        $entries = @(
            New-TestAce -Sid 'S-1-5-18'
            New-TestAce -Sid 'S-1-5-32-544'
        )
        $r = Test-ScsIngestTokenAcl -Entries $entries
        $r.Ok | Should Be $true
        $r.Found | Should Match 'S-1-5-18'
        $r.Found | Should Match 'S-1-5-32-544'
    }

    It 'acepta la ACL heredada del directorio protegido (camino del instalador .exe)' {
        $entries = @(
            New-TestAce -Sid 'S-1-5-18' -Inherited $true
            New-TestAce -Sid 'S-1-5-32-544' -Inherited $true
        )
        (Test-ScsIngestTokenAcl -Entries $entries).Ok | Should Be $true
    }

    It 'falla cerrado si hay otro principal con acceso' {
        $entries = @(
            New-TestAce -Sid 'S-1-5-18'
            New-TestAce -Sid 'S-1-5-32-544'
            New-TestAce -Sid 'S-1-5-32-545'
        )
        $r = Test-ScsIngestTokenAcl -Entries $entries
        $r.Ok | Should Be $false
        $r.Reason | Should Match 'no son exactamente'
        $r.Found | Should Match 'S-1-5-32-545'
    }

    It 'falla cerrado si un principal esperado tiene permisos parciales' {
        $entries = @(
            New-TestAce -Sid 'S-1-5-18'
            New-TestAce -Sid 'S-1-5-32-544' -Rights ([System.Security.AccessControl.FileSystemRights]::Read)
        )
        $r = Test-ScsIngestTokenAcl -Entries $entries
        $r.Ok | Should Be $false
        $r.Reason | Should Match 'parciales'
    }

    It 'falla cerrado con una entrada de denegacion, aunque los SIDs sean los esperados' {
        $entries = @(
            New-TestAce -Sid 'S-1-5-18'
            New-TestAce -Sid 'S-1-5-32-544'
            New-TestAce -Sid 'S-1-1-0' -Type 'Deny'
        )
        $r = Test-ScsIngestTokenAcl -Entries $entries
        $r.Ok | Should Be $false
        $r.Reason | Should Match 'denegacion'
    }

    It 'falla cerrado sin entradas de permiso' {
        $r = Test-ScsIngestTokenAcl -Entries @()
        $r.Ok | Should Be $false
        $r.Found | Should Be 'sin entradas de permiso'
    }
}

Describe 'instalador .exe (ACL de $INSTDIR\installer sobre ingest-token.tmp)' {
    It 'aplica la ACL sin herencia solo a SYSTEM y Administradores' {
        $probe = Get-InstallerAclProbe -Dir (Join-Path ([System.IO.Path]::GetTempPath()) ('scs-token-acl-' + [guid]::NewGuid().ToString('N')))
        $probe.ExitCode | Should Be 0
        $probe.Acl.AreAccessRulesProtected | Should Be $true
        $allow = @($probe.Acl.Access | Where-Object { $_.AccessControlType -eq 'Allow' })
        $allow.Count | Should Be 2
        $sids = @($allow | ForEach-Object { $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value } | Sort-Object)
        ($sids -join ',') | Should Be 'S-1-5-18,S-1-5-32-544'
    }

    It 'la hereda a los archivos del directorio (el token del .exe)' {
        $probe = Get-InstallerAclProbe -Dir (Join-Path ([System.IO.Path]::GetTempPath()) ('scs-token-acl-' + [guid]::NewGuid().ToString('N')))
        $allow = @($probe.Acl.Access | Where-Object { $_.AccessControlType -eq 'Allow' })
        foreach ($ace in $allow) {
            (($ace.FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::FullControl) -eq
                [System.Security.AccessControl.FileSystemRights]::FullControl) | Should Be $true
            (($ace.InheritanceFlags -band [System.Security.AccessControl.InheritanceFlags]::ObjectInherit) -ne 0) | Should Be $true
            (($ace.InheritanceFlags -band [System.Security.AccessControl.InheritanceFlags]::ContainerInherit) -ne 0) | Should Be $true
        }
        # Lo que el archivo hereda es exactamente esta lista, y la regla la acepta.
        $childEntries = @($allow | ForEach-Object {
                [pscustomobject]@{
                    Sid         = $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value
                    AccessType  = 'Allow'
                    Rights      = $_.FileSystemRights
                    IsInherited = $true
                }
            })
        $r = Test-ScsIngestTokenAcl -Entries $childEntries
        $r.Ok | Should Be $true
        $r.Found | Should Match 'S-1-5-18'
    }
}

Describe 'archivo de token sin ACL restringida (camino del .bat sin icacls)' {
    It 'la verificacion real de la ACL lo rechaza' {
        $plain = Join-Path ([System.IO.Path]::GetTempPath()) ('scs-token-plain-' + [guid]::NewGuid().ToString('N') + '.tmp')
        [System.IO.File]::WriteAllText($plain, 'fixture-no-es-un-token')
        try {
            $r = Get-ScsIngestTokenFileAcl -Path $plain
            $r.Ok | Should Be $false
            $r.Found | Should Not Be ''
        } finally {
            Remove-Item -LiteralPath $plain -Force -ErrorAction SilentlyContinue
        }
    }
}
