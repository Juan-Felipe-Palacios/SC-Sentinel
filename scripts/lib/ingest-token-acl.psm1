#Requires -Version 5.1
<#
.SYNOPSIS
  Regla de la ACL del archivo de token de ingesta (B1), fuera del instalador.

.DESCRIPTION
  install-agent.ps1 declara #Requires -RunAsAdministrator: su rama de fallo
  cerrado no se puede ejercitar sin elevacion. La decision vive aqui, en una
  funcion pura sobre entradas de ACL ya extraidas (SID, tipo de acceso y
  permisos), que no toca el disco ni el registro. El instalador traduce la ACL
  real a entradas, decide con esta funcion y actua: o lee el token y lo borra,
  o falla cerrado, borra el archivo y no lo lee.

  La regla: el archivo de token solo puede tener FullControl para SYSTEM
  (S-1-5-18) y Administradores (S-1-5-32-544), sin otros principales, sin
  permisos parciales y sin entradas de denegacion. La ACL puede ser propia o
  heredada del directorio protegido que lo contiene: el instalador .exe escribe
  ingest-token.tmp dentro de $INSTDIR\installer, que ya tiene la ACL sin
  herencia de SYSTEM y Administradores (installer/sc-sentinel.nsi).
#>

function Test-ScsIngestTokenAcl {
  [CmdletBinding()]
  param(
    # Entradas ya normalizadas: Sid (string), AccessType ('Allow'/'Deny',
    # cualquier otro valor cuenta como no-Allow) y Rights (FileSystemRights o
    # entero). IsInherited se acepta pero no cambia la decision: una ACL
    # heredada del directorio protegido vale igual que una propia.
    [AllowEmptyCollection()][object[]]$Entries = @(),
    [string[]]$ExpectedSid = @('S-1-5-18', 'S-1-5-32-544')
  )

  $full = [System.Security.AccessControl.FileSystemRights]::FullControl
  $denyCount = 0
  $fullSids = @()
  $partialSids = @()

  foreach ($entry in @($Entries)) {
    if ($null -eq $entry) { continue }
    $sid = [string]$entry.Sid
    if ([string]$entry.AccessType -ne 'Allow') { $denyCount++; continue }
    $rights = [System.Security.AccessControl.FileSystemRights]$entry.Rights
    if (($rights -band $full) -eq $full) { $fullSids += $sid } else { $partialSids += $sid }
  }

  $foundParts = @(@($fullSids | Sort-Object -Unique))
  $foundParts += @($partialSids | Sort-Object -Unique | ForEach-Object { "$_ con permisos parciales" })
  $found = ($foundParts -join ', ')
  if (-not $found) { $found = 'sin entradas de permiso' }

  $expected = @($ExpectedSid | Sort-Object -Unique)
  $allowed = @($fullSids | Sort-Object -Unique)
  $sameSet = ($expected.Count -eq $allowed.Count) -and (($expected -join ';') -ieq ($allowed -join ';'))

  $ok = ($denyCount -eq 0) -and (@($partialSids).Count -eq 0) -and $sameSet
  $reason = ''
  if ($denyCount -gt 0) {
    $reason = 'contiene entradas de denegacion'
  } elseif (@($partialSids).Count -gt 0) {
    $reason = 'hay permisos parciales sobre el token'
  } elseif (-not $sameSet) {
    $reason = 'los permisos no son exactamente FullControl para SYSTEM y Administradores'
  }

  return [pscustomobject]@{
    Ok     = $ok
    Found  = $found
    Reason = $reason
  }
}

# Traduce una ACL real (FileSecurity de Get-Acl) a las entradas que consume
# Test-ScsIngestTokenAcl. Solo lectura: no modifica la ACL ni el archivo.
function ConvertTo-ScsAclEntry {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)]$Acl)

  $entries = @(foreach ($ace in @($Acl.Access)) {
      $sid = ''
      try {
        $sid = $ace.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value
      } catch {
        $sid = [string]$ace.IdentityReference
      }
      [pscustomobject]@{
        Sid         = $sid
        AccessType  = [string]$ace.AccessControlType
        Rights      = $ace.FileSystemRights
        IsInherited = [bool]$ace.IsInherited
      }
    })
  return $entries
}

# Lee la ACL de un archivo y aplica la regla. Cualquier fallo al leer la ACL
# (por ejemplo, un archivo cuyo DACL dejo fuera al usuario que ejecuta) cuenta
# como fallo cerrado, nunca como ACL valida.
function Get-ScsIngestTokenFileAcl {
  [CmdletBinding()]
  param([Parameter(Mandatory = $true)][string]$Path)

  try {
    $acl = Get-Acl -LiteralPath $Path
  } catch {
    return [pscustomobject]@{
      Ok      = $false
      Found   = "ACL ilegible: $($_.Exception.Message)"
      Reason  = 'ACL ilegible'
      Entries = @()
    }
  }

  $entries = @(ConvertTo-ScsAclEntry -Acl $acl)
  $result = Test-ScsIngestTokenAcl -Entries $entries
  return [pscustomobject]@{
    Ok      = $result.Ok
    Found   = $result.Found
    Reason  = $result.Reason
    Entries = $entries
  }
}

Export-ModuleMember -Function Test-ScsIngestTokenAcl, ConvertTo-ScsAclEntry, Get-ScsIngestTokenFileAcl
