param(
  [string]$Repo,
  [string]$Ref,
  [string]$Target,
  [string]$ProjectId,
  [string]$Adapters = 'auto',
  [string]$Mode,
  [switch]$Yes,
  [switch]$NonInteractive,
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

function Decode-AwpText {
  param([string]$B64)
  return [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($B64))
}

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

$explicitMode = if ($Mode) { $Mode } elseif ($env:AWP_MODE) { $env:AWP_MODE } else { $null }
$hasExplicitOption = $explicitMode -or $Vendor -or $CopySkill -or $ZeroFootprint -or $ProjectHooks -or $ProjectMcp -or $LocalState -or ($env:AWP_VENDOR -eq '1') -or ($env:AWP_COPY_SKILL -eq '1') -or ($env:AWP_ZERO_FOOTPRINT -eq '1')
$skipInteractive = $Yes -or $NonInteractive -or ($env:AWP_YES -eq '1') -or ($env:AWP_NON_INTERACTIVE -eq '1') -or ($env:CI -eq 'true') -or ($env:CI -eq '1')

$isInteractive = $false
try {
  $isInteractive = [Environment]::UserInteractive -and (-not [Console]::IsInputRedirected)
} catch {
  $isInteractive = $false
}

$selectedMode = if ($explicitMode) { $explicitMode.Trim() } else { '1' }
if ((-not $hasExplicitOption) -and (-not $skipInteractive) -and $isInteractive) {
  Write-Host ''
  Write-Host (Decode-AwpText '6K+36YCJ5oupIEFXUCDmjqXlhaXmlrnlvI/vvIjnm7TmjqXlm57ovabpgIkgMe+8iTo=') -ForegroundColor Cyan
  Write-Host (Decode-AwpText 'ICBbMV0g5peg55eb55im5a6/5Li7ICsg55So5oi357qnIE1DUC9Ib29rc++8iOaOqOiNkO+8mumhueebruS7heeVmee6r+aWh+acrCAuYXdwLyDkuI7lhaXlj6PvvIwwIOS7o+eggeS+teWFpe+8iQ==')
  Write-Host (Decode-AwpText 'ICBbMl0g5Liq5Lq66Zu2IEdpdCDnl5Xov7nmqKHlvI/vvIjlkIwgWzFd77yM5bm26YCa6L+HIC5naXQvaW5mby9leGNsdWRlIOmakOiXj++8jOWboumYn+S7kyBnaXQgc3RhdHVzIDEwMCUg5bmy5YeA77yJ')
  Write-Host (Decode-AwpText 'ICBbM10g6ZqP5LuT6Ieq5YyF5ZCr5qih5byP77yI5ou36LSd5a6M5pW06L+Q6KGM5pe25YiwIC5hZ2VudHMvc2tpbGxzL2F3cC8g5bm25YaZ5YWl6aG555uu57qn55u45a+56Lev5b6EIE1DUC9Ib29rc++8iQ==')
  $answer = (Read-Host (Decode-AwpText '6K+36L6T5YWl6YCJ6aG5IFsxLzIvM10=')).Trim()
  if ($answer -in @('1', '2', '3')) {
    $selectedMode = $answer
  } elseif ($answer -ne '') {
    Write-Host ((Decode-AwpText 'W0FXUCDmj5DnpLpdIOacquivhuWIq+mAiemhuQ==') + " '$answer'" + (Decode-AwpText '77yM5bCG5L2/55So6buY6K6k6YCJ6aG5IFsxXeOAgg==')) -ForegroundColor Yellow
    $selectedMode = '1'
  }
}

$projectMcpMode = $null
if ($selectedMode -eq '2') {
  $useZeroFootprint = $true
} elseif ($selectedMode -eq '3') {
  $useCopySkill = $true
  $useProjectHooks = $true
  $useProjectMcp = $true
  $useUserHooks = $false
  $useUserMcp = $false
  $projectMcpMode = 'all'
}

try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [System.Net.SecurityProtocolType]::Tls12
} catch {
  # Ignore on newer .NET / PowerShell versions where TLS 1.2+ is default
}

$tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("awp-remote-init-" + [System.Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmpDir -Force | Out-Null
$prevSuppressHint = $env:AWP_SUPPRESS_MCP_HINT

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

  $installPs1 = Join-Path $skillScripts 'install.ps1'
  if ($useGlobal -and (Test-Path -LiteralPath $installPs1)) {
    $instArgs = @{ Force = $true }
    if ($useNoNode) { $instArgs['NoNode'] = $true }
    & $installPs1 @instArgs
    if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) {
      exit $LASTEXITCODE
    }
  }

  $env:AWP_SUPPRESS_MCP_HINT = '1'
  $innerInit = Join-Path $skillScripts 'init.ps1'
  $psArgs = @{ Target = $effectiveTarget }
  if ($effectiveProjectId) { $psArgs['ProjectId'] = $effectiveProjectId }
  if ($effectiveAdapters -and $effectiveAdapters -ne 'auto') { $psArgs['Adapters'] = $effectiveAdapters }
  if ($useCopySkill) { $psArgs['CopySkill'] = $true }
  if ($useProjectHooks) { $psArgs['AutoHooks'] = $true }
  if ($projectMcpMode) { $psArgs['McpMode'] = $projectMcpMode }
  elseif ($useProjectMcp) { $psArgs['AutoMcp'] = $true }
  if ($useLocalState) { $psArgs['LocalState'] = $true }
  if ($useZeroFootprint) { $psArgs['ZeroFootprint'] = $true }
  if ($useNoAutopilot) { $psArgs['NoAutopilot'] = $true }
  if ($useNoClaudeMd) { $psArgs['NoClaudeMd'] = $true }
  if ($useNoNode) { $psArgs['NoNode'] = $true }

  & $innerInit @psArgs
  if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }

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
            try {
              $hkRaw = (& node $hooksJs install --scope user --client auto --target $effectiveTarget --json | Out-String)
              $hkJson = $hkRaw | ConvertFrom-Json
              if ($hkJson.results -and $hkJson.results.Count -gt 0) {
                $hkSummary = ($hkJson.results | ForEach-Object { "$($_.client):$($_.status)" }) -join ', '
                Write-Host ("- " + (Decode-AwpText '55So5oi357qnIEhvb2tzICh1c2VyKTo=') + " $hkSummary")
              }
            } catch {}
          }
        }
        if ($useUserMcp) {
          $mcpJs = Join-Path $skillScripts 'mcp.mjs'
          if (Test-Path -LiteralPath $mcpJs) {
            try {
              $mcpRaw = (& node $mcpJs install --scope user --client auto --target $effectiveTarget --json | Out-String)
              $mcpJson = $mcpRaw | ConvertFrom-Json
              if ($mcpJson.results -and $mcpJson.results.Count -gt 0) {
                $mcpSummary = ($mcpJson.results | ForEach-Object { "$($_.client):$($_.status)" }) -join ', '
                Write-Host ("- " + (Decode-AwpText '55So5oi357qnIE1DUCAodXNlcik6') + " $mcpSummary")
              }
            } catch {}
          }
        }
      }
    }
  }

  Write-Host ((Decode-AwpText 'QVdQIOWFqOmDqOWwsee7qu+8iOaooeW8jw==') + " [$selectedMode]" + (Decode-AwpText '77yJ77yM5peg6ZyA5ZCO57ut5omL5Yqo5omn6KGM5ZG95Luk77yM55u05o6l5LiO5Lu75oSP5pm66IO95L2T5a+56K+d5Y2z5Y+v44CC')) -ForegroundColor Green
}
finally {
  if ($null -eq $prevSuppressHint) {
    Remove-Item Env:AWP_SUPPRESS_MCP_HINT -ErrorAction SilentlyContinue
  } else {
    $env:AWP_SUPPRESS_MCP_HINT = $prevSuppressHint
  }
  if (Test-Path -LiteralPath $tmpDir) {
    Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
