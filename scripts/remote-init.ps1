param(
  [string]$Repo,
  [string]$Ref,
  [string]$Target,
  [string]$ProjectId,
  [string]$Adapters = 'auto',
  [switch]$NoGlobal,
  [switch]$Vendor,
  [switch]$CopySkill,
  [switch]$ProjectHooks,
  [switch]$ProjectMcp,
  [switch]$NoHooks,
  [switch]$NoMcp,
  [switch]$LocalState,
  [switch]$ZeroFootprint,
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

$useGlobal = (-not $NoGlobal) -and ($env:AWP_NO_GLOBAL -ne '1')
$useCopySkill = $Vendor -or $CopySkill -or ($env:AWP_VENDOR -eq '1') -or ($env:AWP_COPY_SKILL -eq '1')
$useProjectHooks = $ProjectHooks -or ($env:AWP_PROJECT_HOOKS -eq '1')
$useProjectMcp = $ProjectMcp -or ($env:AWP_PROJECT_MCP -eq '1')
$useUserHooks = (-not $NoHooks) -and (-not $useProjectHooks) -and ($env:AWP_NO_HOOKS -ne '1')
$useUserMcp = (-not $NoMcp) -and (-not $useProjectMcp) -and ($env:AWP_NO_MCP -ne '1')
$useLocalState = $LocalState -or ($env:AWP_LOCAL_STATE -eq '1')
$useZeroFootprint = $ZeroFootprint -or ($env:AWP_ZERO_FOOTPRINT -eq '1')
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

  $extractedRoot = $null
  foreach ($sub in (Get-ChildItem -LiteralPath $extractDir -Directory)) {
    $candidate = Join-Path $sub.FullName '.agents\skills\awp\scripts\init.ps1'
    if (Test-Path -LiteralPath $candidate) {
      $extractedRoot = $sub.FullName
      break
    }
  }
  if (-not $extractedRoot) {
    throw "init.ps1 not found in downloaded archive."
  }

  $skillScripts = Join-Path $extractedRoot '.agents\skills\awp\scripts'

  # 1. Sync fat global runtime unless -NoGlobal
  $installPs1 = Join-Path $skillScripts 'install.ps1'
  if ($useGlobal -and (Test-Path -LiteralPath $installPs1)) {
    $instArgs = @{ Force = $true }
    if ($useNoNode) { $instArgs['NoNode'] = $true }
    & $installPs1 @instArgs
    if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) {
      exit $LASTEXITCODE
    }
  }

  # 2. Initialize thin pure-text host workspace
  $innerInit = Join-Path $skillScripts 'init.ps1'
  $psArgs = @{ Target = $effectiveTarget }
  if ($effectiveProjectId) { $psArgs['ProjectId'] = $effectiveProjectId }
  if ($effectiveAdapters -and $effectiveAdapters -ne 'auto') { $psArgs['Adapters'] = $effectiveAdapters }
  if ($useCopySkill) { $psArgs['CopySkill'] = $true }
  if ($useProjectHooks) { $psArgs['AutoHooks'] = $true }
  if ($useProjectMcp) { $psArgs['AutoMcp'] = $true }
  if ($useLocalState) { $psArgs['LocalState'] = $true }
  if ($useZeroFootprint) { $psArgs['ZeroFootprint'] = $true }
  if ($useNoAutopilot) { $psArgs['NoAutopilot'] = $true }
  if ($useNoClaudeMd) { $psArgs['NoClaudeMd'] = $true }
  if ($useNoNode) { $psArgs['NoNode'] = $true }

  & $innerInit @psArgs
  if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }

  # 3. Register user-level MCP & Hooks (zero host-repo pollution) when Node.js >= 18
  if (-not $useNoNode) {
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if ($nodeCmd) {
      $nodeMajor = 0
      try {
        $verText = (& node -v | Out-String).Trim()
        if ($verText -match '^v?(\d+)') { $nodeMajor = [int]$Matches[1] }
      } catch {
        $nodeMajor = 0
      }
      if ($nodeMajor -ge 18) {
        if ($useUserHooks) {
          $hooksJs = Join-Path $skillScripts 'hooks.mjs'
          if (Test-Path -LiteralPath $hooksJs) {
            try { & node $hooksJs install --scope user --client auto --target $effectiveTarget | Out-Null } catch {}
          }
        }
        if ($useUserMcp) {
          $mcpJs = Join-Path $skillScripts 'mcp.mjs'
          if (Test-Path -LiteralPath $mcpJs) {
            try { & node $mcpJs install --scope user --client auto --target $effectiveTarget | Out-Null } catch {}
          }
        }
      }
    }
  }
}
finally {
  if (Test-Path -LiteralPath $tmpDir) {
    Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
