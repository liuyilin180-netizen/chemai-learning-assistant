$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$statePath = Join-Path $projectRoot '.local'
$pythonPath = Join-Path $projectRoot 'backend/.venv/Scripts/python.exe'
$nodePath = (Get-Command node.exe -ErrorAction Stop).Source
if (-not (Test-Path -LiteralPath $pythonPath)) { throw 'Run scripts/Initialize.ps1 first.' }
foreach ($port in @(8185, 4185)) {
    if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) { throw "Port $port is already in use. No existing process was stopped." }
}
$started = @()
try {
    $backend = Start-Process -FilePath $pythonPath -ArgumentList @('-m','uvicorn','app.main:create_app','--factory','--host','127.0.0.1','--port','8185') -WorkingDirectory (Join-Path $projectRoot 'backend') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $statePath 'backend.out.log') -RedirectStandardError (Join-Path $statePath 'backend.err.log')
    $started += $backend
    $frontend = Start-Process -FilePath $nodePath -ArgumentList @('node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4185','--strictPort') -WorkingDirectory (Join-Path $projectRoot 'frontend') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $statePath 'frontend.out.log') -RedirectStandardError (Join-Path $statePath 'frontend.err.log')
    $started += $frontend
    $ready = $false
    for ($i=0; $i -lt 35; $i++) {
        if ($backend.HasExited -or $frontend.HasExited) { throw 'A service exited. See .local/*.err.log.' }
        try {
            $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8185/api/health' -TimeoutSec 1
            $page = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:4185/' -TimeoutSec 1
            if ($health.status -eq 'ok' -and $page.StatusCode -eq 200) { $ready = $true; break }
        } catch { Start-Sleep -Milliseconds 400 }
    }
    if (-not $ready) { throw 'Startup was not confirmed. See .local service logs.' }
    $started | ForEach-Object { @{ id=$_.Id; startTicks=$_.StartTime.ToUniversalTime().Ticks; path=$_.Path } } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $statePath 'processes.json') -Encoding UTF8
    Write-Output 'Ready: http://127.0.0.1:4185/ (backend 8185). Prototype 4183 was not changed.'
} catch {
    foreach ($process in $started) { if (-not $process.HasExited) { Stop-Process -Id $process.Id -ErrorAction SilentlyContinue } }
    throw
}
