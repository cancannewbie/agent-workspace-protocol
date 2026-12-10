$script = Join-Path $PSScriptRoot '..\.agents\skills\awp\scripts\install.ps1'
& $script @args
exit $LASTEXITCODE
