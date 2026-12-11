param([int[]]$RoomCounts = @(1,5,10,20))
$ErrorActionPreference = 'Stop'
$repoPath = Split-Path -Parent $PSScriptRoot
$backendPath = Join-Path $repoPath 'backend-rust'
$logPath = Join-Path $repoPath 'contexts/tahap3-property-load'
New-Item -ItemType Directory -Force -Path $logPath | Out-Null
Push-Location $backendPath
try {
    $messages = cargo test --no-run --message-format=json 2> (Join-Path $logPath 'build.log')
    if ($LASTEXITCODE -ne 0) { throw 'Load harness build failed' }
    $executable = $messages | ForEach-Object { $_ | ConvertFrom-Json } |
        Where-Object { $_.reason -eq 'compiler-artifact' -and $_.profile.test -and $_.executable } |
        Select-Object -Last 1 -ExpandProperty executable
    if (-not $executable) { throw 'Test executable not found' }
    $results = @()
    $savedRooms = $env:PROPERTY_LOAD_ROOMS
    try {
        foreach ($rooms in $RoomCounts) {
            if ($rooms -notin @(1,5,10,20)) { throw 'Allowed room counts: 1, 5, 10, 20' }
            $env:PROPERTY_LOAD_ROOMS = "$rooms"
            $stdoutPath = Join-Path $logPath "$rooms.stdout.log"
            $stderrPath = Join-Path $logPath "$rooms.stderr.log"
            $process = Start-Process -FilePath $executable -ArgumentList @('t76_property_room_load_and_eviction','--ignored','--nocapture','--test-threads=1') -WorkingDirectory $backendPath -WindowStyle Hidden -RedirectStandardOutput $stdoutPath -RedirectStandardError $stderrPath -PassThru
            $peakRss = 0L
            while (-not $process.HasExited) {
                $process.Refresh()
                $peakRss = [Math]::Max($peakRss, $process.WorkingSet64)
                Start-Sleep -Milliseconds 50
            }
            $process.WaitForExit()
            $row = [pscustomobject]@{rooms=$rooms; peakRssMiB=[Math]::Round($peakRss/1MB,2); budgetMiB=358.4; exitCode=$process.ExitCode; passed=($process.ExitCode -eq 0 -and $peakRss -lt (512MB*0.7))}
            $results += $row
            $row | Format-Table | Out-Host
            $results | ConvertTo-Json | Set-Content (Join-Path $logPath 'rss-results.json')
            if (-not $row.passed) { throw "Load test failed at $rooms rooms; inspect $logPath" }
        }
    } finally { $env:PROPERTY_LOAD_ROOMS = $savedRooms }
} finally { Pop-Location }
