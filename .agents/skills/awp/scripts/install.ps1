param(
  [switch]$Force,
  [switch]$NoNode,
  [switch]$DryRun,
  [switch]$Uninstall,
  [switch]$List,
  [string]$HomeDir,
  [string]$Clients,
  [string]$Targets
)

$ErrorActionPreference = 'Stop'
$skillDir = Split-Path -Parent $PSScriptRoot
$installJs = Join-Path $PSScriptRoot 'install.mjs'

if (-not $NoNode) {
  $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
  if ($nodeCmd) {
    $nodeArgs = @($installJs)
    if ($Force) { $nodeArgs += '--force' }
    if ($DryRun) { $nodeArgs += '--dry-run' }
    if ($Uninstall) { $nodeArgs += '--uninstall' }
    if ($List) { $nodeArgs += '--list' }
    if ($HomeDir) { $nodeArgs += @('--home', $HomeDir) }
    if ($Clients) { $nodeArgs += @('--clients', $Clients) }
    if ($Targets) { $nodeArgs += @('--targets', $Targets) }
    & node @nodeArgs
    exit $LASTEXITCODE
  }
}

$effectiveHome = if ($HomeDir) { [System.IO.Path]::GetFullPath($HomeDir) } else { [Environment]::GetFolderPath('UserProfile') }
$codexBase = if ($env:CODEX_HOME) { [System.IO.Path]::GetFullPath($env:CODEX_HOME) } else { Join-Path $effectiveHome '.codex' }
$claudeBase = if ($env:CLAUDE_CONFIG_DIR) { [System.IO.Path]::GetFullPath($env:CLAUDE_CONFIG_DIR) } else { Join-Path $effectiveHome '.claude' }

$resolvedTargets = New-Object System.Collections.Generic.List[string]
function Add-UniqueTarget {
  param([string]$Dir)
  $full = [System.IO.Path]::GetFullPath($Dir)
  if (-not $resolvedTargets.Contains($full)) {
    $resolvedTargets.Add($full)
  }
}

if ($Targets) {
  foreach ($t in ($Targets -split ',')) {
    if ($t.Trim()) { Add-UniqueTarget $t.Trim() }
  }
} elseif (-not $Clients -and $env:AWP_SKILL_TARGETS) {
  $sep = if ($env:AWP_SKILL_TARGETS.Contains(',')) { ',' } else { [System.IO.Path]::PathSeparator }
  foreach ($t in ($env:AWP_SKILL_TARGETS -split [regex]::Escape($sep))) {
    if ($t.Trim()) { Add-UniqueTarget $t.Trim() }
  }
} else {
  $mode = if ($Clients) { $Clients.ToLowerInvariant() } else { 'auto' }
  if ($mode -eq 'auto') {
    Add-UniqueTarget (Join-Path $effectiveHome '.agents\skills')
    if ($env:CODEX_HOME -or (Test-Path -LiteralPath $codexBase -PathType Container)) {
      Add-UniqueTarget (Join-Path $codexBase 'skills')
    }
    if ($env:CLAUDE_CONFIG_DIR -or (Test-Path -LiteralPath $claudeBase -PathType Container)) {
      Add-UniqueTarget (Join-Path $claudeBase 'skills')
    }
    if (Test-Path -LiteralPath (Join-Path $effectiveHome '.cursor\skills') -PathType Container) {
      Add-UniqueTarget (Join-Path $effectiveHome '.cursor\skills')
    }
    if (Test-Path -LiteralPath (Join-Path $effectiveHome '.gemini\skills') -PathType Container) {
      Add-UniqueTarget (Join-Path $effectiveHome '.gemini\skills')
    }
  } elseif ($mode -eq 'all') {
    Add-UniqueTarget (Join-Path $effectiveHome '.agents\skills')
    Add-UniqueTarget (Join-Path $codexBase 'skills')
    Add-UniqueTarget (Join-Path $claudeBase 'skills')
    Add-UniqueTarget (Join-Path $effectiveHome '.cursor\skills')
    Add-UniqueTarget (Join-Path $effectiveHome '.gemini\skills')
  } else {
    foreach ($c in ($mode -split ',')) {
      switch ($c.Trim()) {
        'agents' { Add-UniqueTarget (Join-Path $effectiveHome '.agents\skills') }
        'codex'  { Add-UniqueTarget (Join-Path $codexBase 'skills') }
        'claude' { Add-UniqueTarget (Join-Path $claudeBase 'skills') }
        'cursor' { Add-UniqueTarget (Join-Path $effectiveHome '.cursor\skills') }
        'gemini' { Add-UniqueTarget (Join-Path $effectiveHome '.gemini\skills') }
        '' {}
        default { throw "Unknown client: $c" }
      }
    }
  }
}

Write-Host "AWP Skill source (PowerShell fallback): $skillDir"
Write-Host "Target home: $effectiveHome"

foreach ($skillsRoot in $resolvedTargets) {
  $dest = Join-Path $skillsRoot 'awp'
  $exists = Test-Path -LiteralPath $dest

  if ($List) {
    Write-Host "- installed=$exists -> $dest"
    continue
  }

  if ($Uninstall) {
    if (-not $exists) {
      Write-Host "- $dest -> not-installed"
      continue
    }
    if ($DryRun) {
      Write-Host "- $dest -> dry-run-uninstalled"
      continue
    }
    Remove-Item -LiteralPath $dest -Recurse -Force
    Write-Host "- $dest -> uninstalled"
    continue
  }

  if ($exists -and -not $Force) {
    Write-Host "- $dest -> skipped-exists"
    continue
  }

  $status = if ($exists) { 'updated' } else { 'installed' }
  if ($DryRun) {
    Write-Host "- $dest -> dry-run-$status"
    continue
  }

  if (-not (Test-Path -LiteralPath $skillsRoot)) {
    New-Item -ItemType Directory -Path $skillsRoot -Force | Out-Null
  }
  if ($exists) {
    $item = Get-Item -LiteralPath $dest -Force
    if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
      cmd /c rmdir "`"$dest`"" | Out-Null
    } else {
      Remove-Item -LiteralPath $dest -Recurse -Force
    }
  }

  New-Item -ItemType Directory -Path $dest -Force | Out-Null
  foreach ($pkgItem in @('SKILL.md', 'references', 'templates', 'scripts')) {
    $srcItem = Join-Path $skillDir $pkgItem
    if (Test-Path -LiteralPath $srcItem) {
      Copy-Item -LiteralPath $srcItem -Destination (Join-Path $dest $pkgItem) -Recurse -Force
    }
  }
  Write-Host "- $dest -> $status"
}
