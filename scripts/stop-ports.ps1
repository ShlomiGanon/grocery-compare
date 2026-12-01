# Stops what is listening on the given ports, plus the launcher chain above it
# (cmd /k scripts\serve.cmd -> pnpm -> tsx watch / next), so no watcher is left behind to respawn the server.
# Only processes on these ports and their own serve.cmd ancestry are touched; other node processes are not.
param([int]$ApiPort, [int]$WebPort)

$stopped = @{}
foreach ($port in @($ApiPort, $WebPort)) {
  $listeners = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
  if ($listeners.Count -eq 0) { Write-Host "[ok] nothing listening on port $port"; continue }
  foreach ($procId in $listeners) {
    if ($procId -eq 0 -or $stopped.ContainsKey($procId)) { continue }
    # walk up to the serve.cmd window process (if this server was started by run.bat)
    $root = $procId
    $cur = $procId
    for ($i = 0; $i -lt 12; $i++) {
      $p = Get-CimInstance Win32_Process -Filter "ProcessId=$cur" -ErrorAction SilentlyContinue
      if (-not $p -or -not $p.ParentProcessId) { break }
      $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$($p.ParentProcessId)" -ErrorAction SilentlyContinue
      if (-not $parent) { break }
      if ($parent.CommandLine -match 'serve\.cmd') { $root = $parent.ProcessId; break }
      $cur = $parent.ProcessId
    }
    Write-Host "[..] stopping the server on port $port (PID $procId$(if ($root -ne $procId) { ", launcher window PID $root" }))"
    & taskkill /F /T /PID $root 2>&1 | Out-Null
    if ($root -ne $procId) { & taskkill /F /T /PID $procId 2>&1 | Out-Null }
    $stopped[$procId] = $true
  }
}
