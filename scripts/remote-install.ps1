param(
  [string]$Repo,
  [string]$Ref,
  [string]$HomeDir,
  [string]$Clients,
  [string]$Targets,
  [switch]$NoForce,
  [switch]$NoNode,
  [switch]$DryRun,
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

$effectiveRepo = if ($Repo) { $Repo } elseif ($env:AWP_REPO) { $env:AWP_REPO } else { 'cancannewbie/agent-workspace-protocol' }
$effectiveRef = if ($Ref) { $Ref } elseif ($env:AWP_REF) { $env:AWP_REF } else { 'main' }
$effectiveHome = if ($HomeDir) { $HomeDir } elseif ($env:AWP_HOME) { $env:AWP_HOME } else { $null }
$effectiveClients = if ($Clients) { $Clients } elseif ($env:AWP_CLIENTS) { $env:AWP_CLIENTS } else { $null }
$effectiveTargets = if ($Targets) { $Targets } elseif ($env:AWP_TARGETS) { $env:AWP_TARGETS } else { $null }
$useForce = (-not $NoForce) -and ($env:AWP_NO_FORCE -ne '1')
$useNoNode = $NoNode -or ($env:AWP_NO_NODE -eq '1')
$useDryRun = $DryRun -or ($env:AWP_DRY_RUN -eq '1')
$useUninstall = $Uninstall -or ($env:AWP_UNINSTALL -eq '1')

try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch {
  # Ignore on newer .NET / PowerShell versions where TLS 1.2+ is default
}

$tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("awp-remote-" + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmpDir -Force | Out-Null

try {
  $zipUrl = "https://codeload.github.com/$effectiveRepo/zip/$effectiveRef"
  $zipPath = Join-Path $tmpDir 'awp.zip'
  $extractDir = Join-Path $tmpDir 'src'

  Write-Host "Downloading AWP ($effectiveRepo@$effectiveRef)..."
  Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing
  Expand-Archive -LiteralPath $zipPath -DestinationPath $extractDir -Force

  $innerInstall = $null
  foreach ($sub in (Get-ChildItem -LiteralPath $extractDir -Directory)) {
    $candidate = Join-Path $sub.FullName '.agents\skills\awp\scripts\install.ps1'
    if (Test-Path -LiteralPath $candidate) {
      $innerInstall = $candidate
      break
    }
  }
  if (-not $innerInstall) {
    throw "install.ps1 not found in downloaded archive."
  }

  $psArgs = @{}
  if ($useForce) { $psArgs['Force'] = $true }
  if ($useNoNode) { $psArgs['NoNode'] = $true }
  if ($useDryRun) { $psArgs['DryRun'] = $true }
  if ($useUninstall) { $psArgs['Uninstall'] = $true }
  if ($effectiveHome) { $psArgs['HomeDir'] = $effectiveHome }
  if ($effectiveClients) { $psArgs['Clients'] = $effectiveClients }
  if ($effectiveTargets) { $psArgs['Targets'] = $effectiveTargets }

  & $innerInstall @psArgs
  if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }
}
finally {
  if (Test-Path -LiteralPath $tmpDir) {
    Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
