$ErrorActionPreference = 'Stop'
$bundleRoot = Split-Path -Parent $PSScriptRoot
$projectRoot = Join-Path $bundleRoot 'chemai-portfolio'
$uv = (Get-Command uv.exe -ErrorAction Stop).Source
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
Push-Location (Join-Path $projectRoot 'backend')
try {
    & $uv sync --locked
    if ($LASTEXITCODE -ne 0) { throw 'Backend dependency installation failed.' }
    & $uv run --locked python -m app.initialize
    if ($LASTEXITCODE -ne 0) { throw 'Local initialization failed. Existing records were not reset.' }
} finally { Pop-Location }
Push-Location (Join-Path $projectRoot 'frontend')
try {
    & $npm ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Frontend dependency installation failed.' }
} finally { Pop-Location }
Write-Output 'Initialized local test data. Start the application or view test accounts using the CMD entries.'
