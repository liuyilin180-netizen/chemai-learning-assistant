param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$bundleRoot = Split-Path -Parent $PSScriptRoot
$projectRoot = Join-Path $bundleRoot 'chemai-portfolio'
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
    if (Test-Path -LiteralPath 'E:/node/node.exe') { $env:Path = 'E:/node;' + $env:Path }
    else { throw 'Node.js is unavailable on this computer.' }
}
$occupied = @(Get-NetTCPConnection -State Listen -LocalPort 4185,8185 -ErrorAction SilentlyContinue)
if ($occupied.Count -gt 0) {
    $record = Join-Path $projectRoot '.local/processes.json'
    $ours = $false
    if (Test-Path -LiteralPath $record) {
        $records = Get-Content -LiteralPath $record -Raw -Encoding UTF8 | ConvertFrom-Json
        $ours = $records.Count -eq 2
        foreach ($item in $records) {
            $service = Get-Process -Id $item.id -ErrorAction SilentlyContinue
            if (-not $service -or $service.Path -ne $item.path -or $service.StartTime.ToUniversalTime().Ticks -ne $item.startTicks) { $ours = $false }
        }
    }
    if (-not $ours) { throw 'Ports 4185/8185 are used by another instance. Stop that instance before opening this copy.' }
    $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8185/api/health' -TimeoutSec 4
    $page = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:4185/' -TimeoutSec 4
    if ($health.status -ne 'ok' -or $page.StatusCode -ne 200) { throw 'The recorded application is not ready.' }
    Write-Output 'Application is already running: http://127.0.0.1:4185/'
} else {
    & (Join-Path $projectRoot 'scripts/Start-Dev.ps1')
}
if (-not $NoBrowser) { Start-Process 'http://127.0.0.1:4185/' }
