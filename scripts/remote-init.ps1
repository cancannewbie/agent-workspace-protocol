param(
  [string]$Repo,
  [string]$Ref,
  [string]$Target,
  [string]$ProjectId,
  [string]$Adapters = 'auto',
  [switch]$NoCopySkill,
  [switch]$NoHooks,
  [switch]$NoMcp,
  [switch]$LocalState,
  [switch]$NoAutopilot,
  [switch]$NoClaudeMd,
  [switch]$NoNode
)

$ErrorActionPreference = 'Stop'

$effectiveRepo = if ($Repo) { $Repo } elseif ($env:AWP_REPO) { $env:AWP_REPO } else { 'cancannewbie/agent-workspace-protocol' }
$effectiveRef = if ($Ref) { $Ref } elseif ($env:AWP_REF) { $env:AWP_REF } else { 'main' }
$effectiveTarget = if ($Target) { $Target } elseif ($env:AWP_TARGET) { $env:AWP_TARGET } else { (Get-Location).Path }
$effectiveProjectId = if ($ProjectId) { $ProjectId } elseif ($env:AWP_PROJECT_ID) { $env:AWP_PROJECT_ID } else { $null }
$effectiveAdapters = if ($Adapters -and $Adapters -ne 'auto') { $Adapters } elseif ($env:AWP_ADAPTERS) { $env:AWP_ADAPTERS } else { 'auto' }
$useCopySkill = (-not $NoCopySkill) -and ($env:AWP_NO_COPY_SKILL -ne '1')
$useAutoHooks = (-not $NoHooks) -and ($env:AWP_NO_HOOKS -ne '1')
$useAutoMcp = (-not $NoMcp) -and ($env:AWP_NO_MCP -ne '1')
$useLocalState = $LocalState -or ($env:AWP_LOCAL_STATE -eq '1')
$useNoAutopilot = $NoAutopilot -or ($env:AWP_NO_AUTOPILOT -eq '1')
$useNoClaudeMd = $NoClaudeMd -or ($env:AWP_NO_CLAUDE_MD -eq '1')
$useNoNode = $NoNode -or ($env:AWP_NO_NODE -eq '1')

try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [System.Net.SecurityProtocolType]::Tls12
} catch {
  # Ignore on newer .NET / PowerShell versions where TLS 1.2+ is default
}

$tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("awp-remote-init-" + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmpDir -Force | Out-Null

try {
  $zipUrl = "https://codeload.github.com/$effectiveRepo/zip/$effectiveRef"
  $zipPath = Join-Path $tmpDir 'awp.zip'
  $extractDir = Join-Path $tmpDir 'src'

  Write-Host "Downloading AWP ($effectiveRepo@$effectiveRef)..."
  Invoke-WebRequest -Uri $zipUrl -OutFile $zipPath -UseBasicParsing
  Expand-Archive -LiteralPath $zipPath -DestinationPath $extractDir -Force

  $innerInit = $null
  foreach ($sub in (Get-ChildItem -LiteralPath $extractDir -Directory)) {
    $candidate = Join-Path $sub.FullName '.agents\skills\awp\scripts\init.ps1'
    if (Test-Path -LiteralPath $candidate) {
      $innerInit = $candidate
      break
    }
  }
  if (-not $innerInit) {
    throw "init.ps1 not found in downloaded archive."
  }

  $psArgs = @{ Target = $effectiveTarget }
  if ($effectiveProjectId) { $psArgs['ProjectId'] = $effectiveProjectId }
  if ($effectiveAdapters -and $effectiveAdapters -ne 'auto') { $psArgs['Adapters'] = $effectiveAdapters }
  if ($useCopySkill) { $psArgs['CopySkill'] = $true }
  if ($useAutoHooks) { $psArgs['AutoHooks'] = $true }
  if ($useAutoMcp) { $psArgs['AutoMcp'] = $true }
  if ($useLocalState) { $psArgs['LocalState'] = $true }
  if ($useNoAutopilot) { $psArgs['NoAutopilot'] = $true }
  if ($useNoClaudeMd) { $psArgs['NoClaudeMd'] = $true }
  if ($useNoNode) { $psArgs['NoNode'] = $true }

  & $innerInit @psArgs
  if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }
}
finally {
  if (Test-Path -LiteralPath $tmpDir) {
    Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
