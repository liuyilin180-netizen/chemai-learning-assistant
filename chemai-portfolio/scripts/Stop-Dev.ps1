$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$recordPath = Join-Path $projectRoot '.local/processes.json'
if (-not (Test-Path -LiteralPath $recordPath)) { Write-Output 'No recorded application services.'; exit 0 }
$records = Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json
foreach ($record in $records) {
    $process = Get-Process -Id $record.id -ErrorAction SilentlyContinue
    if ($process -and $process.Path -eq $record.path -and $process.StartTime.ToUniversalTime().Ticks -eq $record.startTicks) {
        Stop-Process -Id $process.Id
        Write-Output "Stopped application process $($process.Id)."
    }
}
