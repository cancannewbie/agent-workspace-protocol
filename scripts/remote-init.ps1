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
  Write-Host '请选择 AWP 接入方式（直接回车选 1）:' -ForegroundColor Cyan
  Write-Host '  [1] 无痛瘦宿主 + 用户级 MCP/Hooks（推荐：项目仅留纯文本 .awp/ 与入口，0 代码侵入）'
  Write-Host '  [2] 个人零 Git 痕迹模式（同 [1]，并通过 .git/info/exclude 隐藏，团队仓 git status 100% 干净）'
  Write-Host '  [3] 随仓自包含模式（拷贝完整运行时到 .agents/skills/awp/ 并写入项目级相对路径 MCP/Hooks）'
  $answer = (Read-Host '请输入选项 [1/2/3]').Trim()
  if ($answer -in @('1', '2', '3')) {
    $selectedMode = $answer
  } elseif ($answer -ne '') {
    Write-Host "[AWP 提示] 未识别选项 '$answer'，将使用默认选项 [1]。" -ForegroundColor Yellow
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

  # 2. Initialize host workspace (suppress redundant manual MCP install hint during orchestrated bootstrap)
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
            try {
              $hkRaw = (& node $hooksJs install --scope user --client auto --target $effectiveTarget --json | Out-String)
              $hkJson = $hkRaw | ConvertFrom-Json
              if ($hkJson.results -and $hkJson.results.Count -gt 0) {
                $hkSummary = ($hkJson.results | ForEach-Object { "$($_.client):$($_.status)" }) -join ', '
                Write-Host "- 用户级 Hooks (user): $hkSummary"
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
                Write-Host "- 用户级 MCP (user): $mcpSummary"
              }
            } catch {}
          }
        }
      }
    }
  }

  Write-Host "AWP 全部就绪（模式 [$selectedMode]），无需后续手动执行命令，直接与任意智能体对话即可。" -ForegroundColor Green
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
