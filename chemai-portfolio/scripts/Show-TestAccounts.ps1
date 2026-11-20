$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Push-Location (Join-Path $projectRoot 'backend')
try {
    & (Join-Path $projectRoot 'backend/.venv/Scripts/python.exe') -m app.local_accounts
    if ($LASTEXITCODE -ne 0) { throw 'Cannot read local fictional test credentials.' }
} finally { Pop-Location }
