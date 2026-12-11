param(
  [string]$Target,
  [string]$ProjectId,
  [switch]$NoAutopilot,
  [switch]$NoClaudeMd,
  [switch]$CopySkill,
  [switch]$NoNode
)

$ErrorActionPreference = 'Stop'
$skillDir = Split-Path -Parent $PSScriptRoot
$initJs = Join-Path $PSScriptRoot 'init.mjs'
$templateDir = Join-Path $skillDir 'templates\minimal'

$effectiveTarget = if ($Target) { [System.IO.Path]::GetFullPath($Target) } else { (Get-Location).Path }

if (-not $NoNode) {
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if ($nodeCmd) {
    $nodeMajor = 0
    try {
      $verText = (& node -v | Out-String).Trim()
      if ($verText -match '^v?(\d+)') {
        $nodeMajor = [int]$Matches[1]
      }
    } catch {
      $nodeMajor = 0
    }
    if ($nodeMajor -ge 18) {
      $nodeArgs = @($initJs, '--target', $effectiveTarget)
      if ($ProjectId) { $nodeArgs += @('--project-id', $ProjectId) }
      if ($NoAutopilot) { $nodeArgs += '--no-autopilot' }
      if ($NoClaudeMd) { $nodeArgs += '--no-claude-md' }
      if ($CopySkill) { $nodeArgs += '--copy-skill' }
      & node @nodeArgs
      exit $LASTEXITCODE
    }
  }
}

$targetItem = Get-Item -LiteralPath $effectiveTarget -Force -ErrorAction SilentlyContinue
if ($targetItem) {
  if (($targetItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -or (-not $targetItem.PSIsContainer)) {
    throw "Target path is not a regular directory: $effectiveTarget"
  }
} else {
  New-Item -ItemType Directory -Path $effectiveTarget -Force | Out-Null
}

if (-not $ProjectId) {
  $baseName = [System.IO.Path]::GetFileName($effectiveTarget.TrimEnd('\', '/'))
  $normalized = ($baseName.ToLowerInvariant() -replace '[^a-z0-9]+', '-').Trim('-')
  $ProjectId = if ($normalized -match '^[a-z0-9]+(?:-[a-z0-9]+)*$') { $normalized } else { 'awp-project' }
}
if ($ProjectId -notmatch '^[a-z0-9]+(?:-[a-z0-9]+)*$') {
  throw "Invalid projectId: $ProjectId"
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$script:createdCount = 0
$script:keptCount = 0

function Ensure-DirSafe {
  param([string]$DirPath)
  $item = Get-Item -LiteralPath $DirPath -Force -ErrorAction SilentlyContinue
  if ($item) {
    if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -or (-not $item.PSIsContainer)) {
      return $false
    }
    return $true
  }
  New-Item -ItemType Directory -Path $DirPath -Force | Out-Null
  $script:createdCount++
  return $true
}

function Write-ExclusiveBytes {
  param([string]$FilePath, [byte[]]$Bytes)
  $existing = Get-Item -LiteralPath $FilePath -Force -ErrorAction SilentlyContinue
  if ($existing) {
    $script:keptCount++
    return $false
  }
  $parent = Split-Path -Parent $FilePath
  if (-not (Test-Path -LiteralPath $parent)) {
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
  }
  try {
    $fs = [System.IO.FileStream]::new($FilePath, [System.IO.FileMode]::CreateNew, [System.IO.FileAccess]::Write)
    try {
      if ($Bytes.Length -gt 0) {
        $fs.Write($Bytes, 0, $Bytes.Length)
      }
    } finally {
      $fs.Dispose()
    }
    $script:createdCount++
    return $true
  } catch [System.IO.IOException] {
    $script:keptCount++
    return $false
  }
}

function Copy-TreeExclusive {
  param([string]$SrcDir, [string]$DestDir)
  if (-not (Ensure-DirSafe $DestDir)) { return }
  foreach ($entry in (Get-ChildItem -LiteralPath $SrcDir -Force)) {
    if ($entry.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { continue }
    $destPath = Join-Path $DestDir $entry.Name
    if ($entry.PSIsContainer) {
      Copy-TreeExclusive -SrcDir $entry.FullName -DestDir $destPath
    } else {
      $bytes = [System.IO.File]::ReadAllBytes($entry.FullName)
      $null = Write-ExclusiveBytes -FilePath $destPath -Bytes $bytes
    }
  }
}

$awpDir = Join-Path $effectiveTarget '.awp'
$memDir = Join-Path $awpDir 'memory'
$agentsDir = Join-Path $effectiveTarget '.agents'
$skillsDir = Join-Path $agentsDir 'skills'

if (Ensure-DirSafe $awpDir) {
  $autopilotBool = if ($NoAutopilot) { 'false' } else { 'true' }
  $wsText = "{`n  `"protocol`": `"awp`",`n  `"protocolVersion`": `"0.1.0`",`n  `"projectId`": `"$ProjectId`",`n  `"autopilot`": $autopilotBool`n}`n"
  $null = Write-ExclusiveBytes -FilePath (Join-Path $awpDir 'workspace.json') -Bytes ($utf8NoBom.GetBytes($wsText))

  foreach ($rel in @('.awp\PROJECT.md', '.awp\PLAN.md', '.awp\TASK.md', '.awp\HANDOFF.md')) {
    $srcFile = Join-Path $templateDir $rel
    $destFile = Join-Path $effectiveTarget $rel
    $null = Write-ExclusiveBytes -FilePath $destFile -Bytes ([System.IO.File]::ReadAllBytes($srcFile))
  }
  if (Ensure-DirSafe $memDir) {
    $idxRel = '.awp\memory\INDEX.md'
    $null = Write-ExclusiveBytes -FilePath (Join-Path $effectiveTarget $idxRel) -Bytes ([System.IO.File]::ReadAllBytes((Join-Path $templateDir $idxRel)))
  }
}

$skillsReady = $false
if (Ensure-DirSafe $agentsDir) {
  $skillsReady = Ensure-DirSafe $skillsDir
  if ($skillsReady -and (-not $CopySkill)) {
    $existingSkills = Get-ChildItem -LiteralPath $skillsDir -Force -ErrorAction SilentlyContinue
    if (-not $existingSkills -or $existingSkills.Count -eq 0) {
      $null = Write-ExclusiveBytes -FilePath (Join-Path $skillsDir '.gitkeep') -Bytes ([byte[]]@())
    }
  }
}

$null = Write-ExclusiveBytes -FilePath (Join-Path $effectiveTarget 'AGENTS.md') -Bytes ([System.IO.File]::ReadAllBytes((Join-Path $templateDir 'AGENTS.md')))

if (-not $NoClaudeMd) {
  $claudeText = "# Claude Code 入口`n`n请直接遵循 @AGENTS.md（[AGENTS.md](AGENTS.md)）中的 AWP 入口与无感自动托管规则。`n"
  $null = Write-ExclusiveBytes -FilePath (Join-Path $effectiveTarget 'CLAUDE.md') -Bytes ($utf8NoBom.GetBytes($claudeText))
}

if ($CopySkill -and $skillsReady) {
  $destSkill = Join-Path $skillsDir 'awp'
  if ([System.IO.Path]::GetFullPath($destSkill) -ne [System.IO.Path]::GetFullPath($skillDir)) {
    if (Ensure-DirSafe $destSkill) {
      foreach ($item in @('SKILL.md', 'references', 'templates', 'scripts')) {
        $srcItem = Join-Path $skillDir $item
        if (Test-Path -LiteralPath $srcItem -PathType Container) {
          Copy-TreeExclusive -SrcDir $srcItem -DestDir (Join-Path $destSkill $item)
        } elseif (Test-Path -LiteralPath $srcItem -PathType Leaf) {
          $null = Write-ExclusiveBytes -FilePath (Join-Path $destSkill $item) -Bytes ([System.IO.File]::ReadAllBytes($srcItem))
        }
      }
    }
  }
}

$modeLabel = if ($NoAutopilot) { 'off' } else { 'on' }
Write-Host "AWP 初始化完成 (pure-pwsh): $effectiveTarget (projectId=$ProjectId, autopilot=$modeLabel, created=$script:createdCount, kept=$script:keptCount)"
