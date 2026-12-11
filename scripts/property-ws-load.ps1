param([int[]]$RoomCounts = @(1,5,10,20))
$ErrorActionPreference = 'Stop'
$repoPath = Split-Path -Parent $PSScriptRoot
$backendPath = Join-Path $repoPath 'backend-rust'
$logPath = Join-Path $repoPath 'contexts/tahap3-property-ws-load'
New-Item -ItemType Directory -Force -Path $logPath | Out-Null
$executable = Join-Path $backendPath 'target/debug/meja-main-server.exe'
if (-not (Test-Path -LiteralPath $executable)) { throw 'Run cargo build first' }
$settings = @{
    PORT='10123'; ENABLE_MEJA_PROPERTI='true'; PROPERTY_ALLOW_MEMORY_STORE='true'; DATABASE_URL='';
    MAX_ROOMS_PER_IP='50'; MAX_WS_PER_IP='100'; PUBLIC_DIR=(Join-Path $repoPath 'public');
    FEEDBACK_STORE_PATH=(Join-Path $logPath 'feedback.jsonl'); TOURNAMENT_STORE_PATH=(Join-Path $logPath 'tournaments.json')
}
$saved = @{}
$results = @()
try {
    foreach ($key in $settings.Keys) { $saved[$key]=[Environment]::GetEnvironmentVariable($key); [Environment]::SetEnvironmentVariable($key,$settings[$key]) }
    foreach ($rooms in $RoomCounts) {
        if ($rooms -notin @(1,5,10,20)) { throw 'Allowed room counts: 1, 5, 10, 20' }
        $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
        $listener.Start(); $port=$listener.LocalEndpoint.Port; $listener.Stop()
        $env:PORT="$port"
        $clientProcess=$null
        $serverProcess = Start-Process -FilePath $executable -WorkingDirectory $backendPath -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logPath "$rooms.server.stdout.log") -RedirectStandardError (Join-Path $logPath "$rooms.server.stderr.log") -PassThru
        try {
            $ready = $false
            for ($i=0; $i -lt 50; $i++) {
                if ($serverProcess.HasExited) { throw 'Benchmark server exited' }
                try { $ready=(Invoke-RestMethod "http://127.0.0.1:$port/api/health" -TimeoutSec 1).ok } catch { }
                if ($ready) { break }
                Start-Sleep -Milliseconds 100
            }
            if (-not $ready) { throw 'Benchmark server did not become healthy' }
            $clientProcess = Start-Process -FilePath 'node' -ArgumentList @("`"$(Join-Path $PSScriptRoot 'property-ws-load.mjs')`"","$port","$rooms") -WorkingDirectory $repoPath -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logPath "$rooms.client.stdout.log") -RedirectStandardError (Join-Path $logPath "$rooms.client.stderr.log") -PassThru
            $peakRss=0L
            while (-not $clientProcess.HasExited) {
                $serverProcess.Refresh()
                if ($serverProcess.HasExited) { throw 'Server exited during load' }
                $peakRss=[Math]::Max($peakRss,$serverProcess.WorkingSet64)
                Start-Sleep -Milliseconds 50
            }
            $clientProcess.WaitForExit()
            $row=[pscustomobject]@{rooms=$rooms;peakRssMiB=[Math]::Round($peakRss/1MB,2);budgetMiB=358.4;exitCode=$clientProcess.ExitCode;passed=($clientProcess.ExitCode -eq 0 -and $peakRss -lt (512MB*0.7))}
            $results+=$row; $row | Format-Table | Out-Host
            $results | ConvertTo-Json | Set-Content (Join-Path $logPath 'rss-results.json')
            if (-not $row.passed) { throw "WebSocket load failed at $rooms rooms; inspect $logPath" }
        } finally {
            if ($clientProcess -and -not $clientProcess.HasExited) { Stop-Process -Id $clientProcess.Id }
            if (-not $serverProcess.HasExited) { Stop-Process -Id $serverProcess.Id }
        }
    }
} finally {
    foreach ($key in $saved.Keys) { [Environment]::SetEnvironmentVariable($key,$saved[$key]) }
}
