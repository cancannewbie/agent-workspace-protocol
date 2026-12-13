param(
  [string]$Target,
  [string]$ProjectId,
  [string]$Adapters = 'auto',
  [switch]$NoAutopilot,
  [switch]$NoClaudeMd,
  [switch]$CopySkill,
  [switch]$AutoHooks,
  [switch]$AutoMcp,
  [string]$McpMode,
  [switch]$LocalState,
  [switch]$ZeroFootprint,
  [switch]$NoNode
)

$ErrorActionPreference = 'Stop'
$skillDir = Split-Path -Parent $PSScriptRoot
$initJs = Join-Path $PSScriptRoot 'init.mjs'
$templateDir = Join-Path $skillDir 'templates\minimal'

function Decode-AwpText {
  param([string]$B64)
  return [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($B64))
}

$effectiveTarget = if ($Target) { [System.IO.Path]::GetFullPath($Target) } else { (Get-Location).Path }

$detectedNodeVer = $null
$nodeMajor = 0
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCmd) {
  try {
    $detectedNodeVer = (& node -v | Out-String).Trim()
    if ($detectedNodeVer -match '^v?(\d+)') {
      $nodeMajor = [int]$Matches[1]
    }
  } catch {
    $nodeMajor = 0
  }
}

if (-not $NoNode -and $nodeMajor -ge 18) {
  $nodeArgs = @($initJs, '--target', $effectiveTarget)
  if ($ProjectId) { $nodeArgs += @('--project-id', $ProjectId) }
  if ($Adapters -and $Adapters -ne 'auto') { $nodeArgs += @('--adapters', $Adapters) }
  if ($NoAutopilot) { $nodeArgs += '--no-autopilot' }
  if ($NoClaudeMd) { $nodeArgs += '--no-claude-md' }
  if ($CopySkill) { $nodeArgs += '--copy-skill' }
  if ($AutoHooks) { $nodeArgs += '--auto-hooks' }
  if ($McpMode) { $nodeArgs += @('--mcp', $McpMode) }
  elseif ($AutoMcp) { $nodeArgs += '--auto-mcp' }
  if ($LocalState) { $nodeArgs += '--local-state' }
  if ($ZeroFootprint) { $nodeArgs += '--zero-footprint' }
  & node @nodeArgs
  exit $LASTEXITCODE
}

if ($NoNode -or (-not $nodeCmd) -or $nodeMajor -lt 18) {
  $verNote = if ($detectedNodeVer -and $nodeMajor -lt 18) {
    (Decode-AwpText '5b2T5YmN5qOA5rWL5YiwIE5vZGUuanM=') + " $detectedNodeVer" + (Decode-AwpText '77yI5L2O5LqO6KaB5rGC55qEIHYxOCvvvIk=')
  } elseif ($NoNode) {
    Decode-AwpText '5b2T5YmN5LulIC1Ob05vZGUg57qv6ISa5pys6ZmN57qn5qih5byP6L+Q6KGM'
  } else {
    Decode-AwpText '5pyq5qOA5rWL5YiwIE5vZGUuanM='
  }
  Write-Host ((Decode-AwpText 'W0FXUCDmj5DnpLpd') + " $verNote" + (Decode-AwpText '77yM5bCG5YWI5Yid5aeL5YyW5Z+656GA5bel5L2c5Yy677yITUNQIFNlcnZlciAvIEhvb2tzIC8g5LqL5Lu25YaF5qC4IC8g6ZqQ5b2i5b+r54Wn6ZyAIE5vZGUuanMgPj0gMTjvvInjgII=')) -ForegroundColor Yellow
  Write-Host (Decode-AwpText '5bu66K6u5a6J6KOFIE5vZGUuanMg5a6Y5pa5IExUUyDniYjmnKzvvIg+PSAxOO+8ie+8mg==') -ForegroundColor Yellow
  Write-Host ((Decode-AwpText 'ICAtIOWumOaWueS4i+i9ve+8mmh0dHBzOi8vbm9kZWpzLm9yZy8g77yI6K+36YCJ5oupIExUUyDplb/mnJ/mlK/mjIHniYjvvIk=')) -ForegroundColor Yellow
  Write-Host ((Decode-AwpText 'ICAtIFdpbmRvd3Mg5LiA6ZSu5a6J6KOF77ya') + 'winget install OpenJS.NodeJS.LTS') -ForegroundColor Yellow
  Write-Host (Decode-AwpText '5a6J6KOF5a6M5oiQ5ZCO6YeN6LeR5ZCM5LiA5p2h5ZG95Luk77yM5Y2z5Y+v6Ieq5Yqo5peg5o2f5Y2H57qn5bm25ZCv55So5YWo6YOoIEFXUCDog73lipvjgII=') -ForegroundColor Yellow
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
$script:updatedCount = 0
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
  param([string]$SrcDir, [string]$DestDir, [bool]$AllowUpdate = $false)
  if (-not (Ensure-DirSafe $DestDir)) { return }
  foreach ($entry in (Get-ChildItem -LiteralPath $SrcDir -Force)) {
    if ($entry.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { continue }
    $destPath = Join-Path $DestDir $entry.Name
    if ($entry.PSIsContainer) {
      Copy-TreeExclusive -SrcDir $entry.FullName -DestDir $destPath -AllowUpdate $AllowUpdate
    } else {
      $bytes = [System.IO.File]::ReadAllBytes($entry.FullName)
      $created = Write-ExclusiveBytes -FilePath $destPath -Bytes $bytes
      if ((-not $created) -and $AllowUpdate) {
        $destItem = Get-Item -LiteralPath $destPath -Force -ErrorAction SilentlyContinue
        if ($destItem -and (-not ($destItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) -and (-not $destItem.PSIsContainer)) {
          $existingBytes = [System.IO.File]::ReadAllBytes($destPath)
          if ([System.BitConverter]::ToString($bytes) -ne [System.BitConverter]::ToString($existingBytes)) {
            [System.IO.File]::WriteAllBytes($destPath, $bytes)
            $script:keptCount--
            $script:updatedCount++
          }
        }
      }
    }
  }
}

function Upgrade-AgentsAutopilot {
  param([string]$AgentsPath, [string]$TemplateAgentsPath)
  $templateText = [System.IO.File]::ReadAllText($TemplateAgentsPath, [System.Text.Encoding]::UTF8)
  $templateLines = $templateText -replace "`r`n", "`n" -split "`n"
  $headingTarget = Decode-AwpText 'IyMg5peg5oSf6Ieq5Yqo5omY566h77yIQXV0b3BpbG9077yJ'
  $sectionTitle = Decode-AwpText '5peg5oSf6Ieq5Yqo5omY566h77yIQXV0b3BpbG9077yJ'
  $tplStart = -1
  for ($i = 0; $i -lt $templateLines.Length; $i++) {
    if ($templateLines[$i].Trim() -eq $headingTarget) {
      $tplStart = $i
      break
    }
  }
  if ($tplStart -lt 0) { return }
  $ruleBody = @()
  for ($i = $tplStart + 1; $i -lt $templateLines.Length; $i++) {
    if ($templateLines[$i] -match '^#{1,6}\s+') { break }
    $ruleBody += $templateLines[$i]
  }
  while ($ruleBody.Count -gt 0 -and $ruleBody[$ruleBody.Count - 1] -eq '') {
    $ruleBody = $ruleBody[0..($ruleBody.Count - 2)]
  }

  $rawExisting = [System.IO.File]::ReadAllBytes($AgentsPath)
  $offset = if ($rawExisting.Length -ge 3 -and $rawExisting[0] -eq 0xEF -and $rawExisting[1] -eq 0xBB -and $rawExisting[2] -eq 0xBF) { 3 } else { 0 }
  $existingText = [System.Text.Encoding]::UTF8.GetString($rawExisting, $offset, $rawExisting.Length - $offset)
  $eol = if ($existingText.Contains("`r`n")) { "`r`n" } else { "`n" }
  $hadTrailingNewline = $existingText -match '(\r?\n)$'
  $lines = [System.Collections.Generic.List[string]]::new()
  foreach ($l in ($existingText -replace "`r`n", "`n" -split "`n")) { $lines.Add($l) }
  if ($hadTrailingNewline -and $lines.Count -gt 0 -and $lines[$lines.Count - 1] -eq '') {
    $lines.RemoveAt($lines.Count - 1)
  }

  $headIdx = -1
  $headPrefix = '##'
  for ($i = 0; $i -lt $lines.Count; $i++) {
    $tLine = $lines[$i].Trim()
    if ($tLine -eq ("## " + $sectionTitle)) { $headIdx = $i; $headPrefix = '##'; break }
    if ($tLine -eq ("### " + $sectionTitle)) { $headIdx = $i; $headPrefix = '###'; break }
  }

  $nextText = $null
  if ($headIdx -ge 0) {
    $endIdx = $lines.Count
    for ($j = $headIdx + 1; $j -lt $lines.Count; $j++) {
      if ($lines[$j] -match '^#{1,6}\s+') {
        $endIdx = $j
        break
      }
    }
    $trailingBlanks = [System.Collections.Generic.List[string]]::new()
    if ($endIdx -lt $lines.Count) {
      for ($k = $endIdx - 1; $k -gt $headIdx; $k--) {
        if ($lines[$k].Trim() -eq '') { $trailingBlanks.Insert(0, $lines[$k]) } else { break }
      }
    }
    $outLines = [System.Collections.Generic.List[string]]::new()
    for ($i = 0; $i -lt $headIdx; $i++) { $outLines.Add($lines[$i]) }
    $outLines.Add("$headPrefix $sectionTitle")
    foreach ($rb in $ruleBody) { $outLines.Add($rb) }
    foreach ($tb in $trailingBlanks) { $outLines.Add($tb) }
    for ($i = $endIdx; $i -lt $lines.Count; $i++) { $outLines.Add($lines[$i]) }
    $nextText = ($outLines -join $eol) + $(if ($hadTrailingNewline) { $eol } else { '' })
  } elseif ($existingText.Contains('.awp/workspace.json') -and $existingText.Contains('TASK.md') -and $existingText.Contains('HANDOFF.md')) {
    $trimmed = $existingText.TrimEnd("`r", "`n")
    $outLines = [System.Collections.Generic.List[string]]::new()
    $outLines.Add($trimmed)
    $outLines.Add('')
    $outLines.Add($headingTarget)
    foreach ($rb in $ruleBody) { $outLines.Add($rb) }
    $nextText = ($outLines -join $eol) + $eol
  }

  if ($null -ne $nextText -and $nextText -ne $existingText) {
    [System.IO.File]::WriteAllBytes($AgentsPath, $utf8NoBom.GetBytes($nextText))
    $script:keptCount--
    $script:updatedCount++
  }
}

$awpDir = Join-Path $effectiveTarget '.awp'
$memDir = Join-Path $awpDir 'memory'
$agentsDir = Join-Path $effectiveTarget '.agents'
$skillsDir = Join-Path $agentsDir 'skills'
$isUpgrade = Test-Path -LiteralPath (Join-Path $awpDir 'workspace.json') -PathType Leaf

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
$hasExistingSkillDir = $false
if (Ensure-DirSafe $agentsDir) {
  $skillsReady = Ensure-DirSafe $skillsDir
  $destSkillCheck = Join-Path $skillsDir 'awp'
  $destSkillItem = Get-Item -LiteralPath $destSkillCheck -Force -ErrorAction SilentlyContinue
  $hasExistingSkillDir = [bool]($destSkillItem -and $destSkillItem.PSIsContainer -and (-not ($destSkillItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint)))
  if ($skillsReady -and (-not $CopySkill) -and (-not $hasExistingSkillDir)) {
    $existingSkills = Get-ChildItem -LiteralPath $skillsDir -Force -ErrorAction SilentlyContinue
    if (-not $existingSkills -or $existingSkills.Count -eq 0) {
      $null = Write-ExclusiveBytes -FilePath (Join-Path $skillsDir '.gitkeep') -Bytes ([byte[]]@())
    }
  }
}

$targetAgentsPath = Join-Path $effectiveTarget 'AGENTS.md'
$tplAgentsPath = Join-Path $templateDir 'AGENTS.md'
$agentsCreated = Write-ExclusiveBytes -FilePath $targetAgentsPath -Bytes ([System.IO.File]::ReadAllBytes($tplAgentsPath))
if ((-not $agentsCreated) -and $isUpgrade) {
  Upgrade-AgentsAutopilot -AgentsPath $targetAgentsPath -TemplateAgentsPath $tplAgentsPath
}

$adapterRaw = if ($Adapters) { $Adapters.Trim().ToLowerInvariant() } else { 'auto' }
$useClaudeAdapter = $false
$useCursorAdapter = $false
$useCopilotAdapter = $false
if ($adapterRaw -eq 'all') {
  $useClaudeAdapter = $true; $useCursorAdapter = $true; $useCopilotAdapter = $true
} elseif ($adapterRaw -eq 'auto') {
  $useClaudeAdapter = $true
  $cursorCheck = Get-Item -LiteralPath (Join-Path $effectiveTarget '.cursor') -Force -ErrorAction SilentlyContinue
  if ($cursorCheck -and $cursorCheck.PSIsContainer -and (-not ($cursorCheck.Attributes -band [System.IO.FileAttributes]::ReparsePoint))) { $useCursorAdapter = $true }
  $githubCheck = Get-Item -LiteralPath (Join-Path $effectiveTarget '.github') -Force -ErrorAction SilentlyContinue
  if ($githubCheck -and $githubCheck.PSIsContainer -and (-not ($githubCheck.Attributes -band [System.IO.FileAttributes]::ReparsePoint))) { $useCopilotAdapter = $true }
} elseif ($adapterRaw -ne 'none') {
  foreach ($part in ($adapterRaw -split ',')) {
    $p = $part.Trim()
    if ($p -eq 'claude') { $useClaudeAdapter = $true }
    elseif ($p -eq 'cursor') { $useCursorAdapter = $true }
    elseif ($p -eq 'copilot') { $useCopilotAdapter = $true }
  }
}
if ($NoClaudeMd) { $useClaudeAdapter = $false }

if ($useClaudeAdapter) {
  $claudeText = Decode-AwpText 'IyBDbGF1ZGUgQ29kZSDlhaXlj6MKCuivt+ebtOaOpemBteW+qiBAQUdFTlRTLm1k77yIW0FHRU5UUy5tZF0oQUdFTlRTLm1kKe+8ieS4reeahCBBV1Ag5YWl5Y+j5LiO5peg5oSf6Ieq5Yqo5omY566h6KeE5YiZ44CCCg=='
  $null = Write-ExclusiveBytes -FilePath (Join-Path $effectiveTarget 'CLAUDE.md') -Bytes ($utf8NoBom.GetBytes($claudeText))
}
if ($useCursorAdapter) {
  $cursorDir = Join-Path $effectiveTarget '.cursor'
  $cursorRulesDir = Join-Path $cursorDir 'rules'
  if ((Ensure-DirSafe $cursorDir) -and (Ensure-DirSafe $cursorRulesDir)) {
    $cursorText = Decode-AwpText 'LS0tCmRlc2NyaXB0aW9uOiBBV1AgKEFnZW50IFdvcmtzcGFjZSBQcm90b2NvbCkgZW50cnkgcG9pbnRlcgphbHdheXNBcHBseTogdHJ1ZQotLS0KCuivt+ebtOaOpemBteW+qumhueebruagueebruW9leeahCBbQUdFTlRTLm1kXSguLi8uLi9BR0VOVFMubWQpIOS4reeahCBBV1Ag5YWl5Y+j5LiO5peg5oSf6Ieq5Yqo5omY566h6KeE5YiZ44CCCg=='
    $null = Write-ExclusiveBytes -FilePath (Join-Path $cursorRulesDir 'awp.mdc') -Bytes ($utf8NoBom.GetBytes($cursorText))
  }
}
if ($useCopilotAdapter) {
  $githubDir = Join-Path $effectiveTarget '.github'
  if (Ensure-DirSafe $githubDir) {
    $copilotText = Decode-AwpText 'IyBHaXRIdWIgQ29waWxvdCDlhaXlj6MKCuivt+ebtOaOpemBteW+qumhueebruagueebruW9leeahCBbQUdFTlRTLm1kXSguLi9BR0VOVFMubWQpIOS4reeahCBBV1Ag5YWl5Y+j5LiO5peg5oSf6Ieq5Yqo5omY566h6KeE5YiZ44CCCg=='
    $null = Write-ExclusiveBytes -FilePath (Join-Path $githubDir 'copilot-instructions.md') -Bytes ($utf8NoBom.GetBytes($copilotText))
  }
}

if ($skillsReady -and ($CopySkill -or ($isUpgrade -and $hasExistingSkillDir))) {
  $destSkill = Join-Path $skillsDir 'awp'
  if ([System.IO.Path]::GetFullPath($destSkill) -ne [System.IO.Path]::GetFullPath($skillDir)) {
    if (Ensure-DirSafe $destSkill) {
      foreach ($item in @('SKILL.md', 'references', 'templates', 'scripts')) {
        $srcItem = Join-Path $skillDir $item
        if (Test-Path -LiteralPath $srcItem -PathType Container) {
          Copy-TreeExclusive -SrcDir $srcItem -DestDir (Join-Path $destSkill $item) -AllowUpdate $isUpgrade
        } elseif (Test-Path -LiteralPath $srcItem -PathType Leaf) {
          $srcBytes = [System.IO.File]::ReadAllBytes($srcItem)
          $destFilePath = Join-Path $destSkill $item
          $created = Write-ExclusiveBytes -FilePath $destFilePath -Bytes $srcBytes
          if ((-not $created) -and $isUpgrade) {
            $destFileItem = Get-Item -LiteralPath $destFilePath -Force -ErrorAction SilentlyContinue
            if ($destFileItem -and (-not ($destFileItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) -and (-not $destFileItem.PSIsContainer)) {
              $existingBytes = [System.IO.File]::ReadAllBytes($destFilePath)
              if ([System.BitConverter]::ToString($srcBytes) -ne [System.BitConverter]::ToString($existingBytes)) {
                [System.IO.File]::WriteAllBytes($destFilePath, $srcBytes)
                $script:keptCount--
                $script:updatedCount++
              }
            }
          }
        }
      }
    }
  }
}

$modeLabel = if ($NoAutopilot) { 'off' } else { 'on' }
$opLabel = if ($isUpgrade) { 'upgrade' } else { 'init' }
$summaryPrefix = if ($isUpgrade) {
  Decode-AwpText 'QVdQIOajgOa1i+WIsOW3suacieW3peS9nOWMuuiusOW9le+8jOW3suWujOaIkOeJiOacrOWNh+e6p++8iOS/neeVmeWOhuWPsuiusOW9le+8iQ=='
} else {
  Decode-AwpText 'QVdQIOWIneWni+WMluWujOaIkA=='
}
Write-Host "$summaryPrefix (pure-pwsh): $effectiveTarget (mode=$opLabel, projectId=$ProjectId, autopilot=$modeLabel, created=$script:createdCount, updated=$script:updatedCount, kept=$script:keptCount)"
