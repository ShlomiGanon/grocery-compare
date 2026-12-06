# grocery-compare: the direct, per-user routes of scripts/setup-windows.bat (docs/SETUP.md,
# "Restricted networks and non-admin accounts"). Nothing here needs an administrator or winget.
#
#   -Action Winget   run winget (or a stub) with a hard timeout; on timeout the whole process tree is
#                    killed and the exit code is 124. The resolved winget path and its arguments, as one
#                    string, come in GCMP_WG_EXE and GCMP_WG_ARGS (or -Exe and -Arguments): arguments that
#                    start with a dash or hold quotes cannot pass safely through powershell -File.
#                    -TimeoutSec is the limit.
#   -Action Node     the current Node.js LTS as the official portable zip from nodejs.org, checked against
#                    the release's SHASUMS256.txt, unpacked into -Dest (default %LOCALAPPDATA%\nodejs).
#   -Action Gitleaks the pinned gitleaks release zip from GitHub, checked against the pinned sha256 and
#                    the release's checksums file, unpacked into -Dest (default %LOCALAPPDATA%\gitleaks).
#
# Node and Gitleaks add -Dest to the USER Path (never the machine Path). Downloads go to a new empty
# folder under %TEMP% that is deleted afterwards. Exit code 0 = done; anything else = failed, with the
# reason on the last line of output.
param(
  [Parameter(Mandatory = $true)][ValidateSet('Winget', 'Node', 'Gitleaks')][string]$Action,
  [string]$Exe,
  [string]$Arguments = '',
  [int]$TimeoutSec = 600,
  [string]$Dest,
  [string]$GitleaksVersion = '8.30.1',
  [string]$GitleaksSha256 = 'd29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e',
  [int]$DownloadTimeoutSec = 120
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Windows PowerShell's progress bar slows downloads tenfold
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

function Fail([string]$why) { Write-Output "[FAILED] $why"; exit 1 }

function Invoke-WithTimeout {
  # cmd /s /c runs both winget.exe (an app alias) and a winget.cmd stub; taskkill /T takes the children too.
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = "$env:SystemRoot\System32\cmd.exe"
  $psi.Arguments = '/d /s /c ""' + $Exe + '" ' + $Arguments + '"'
  $psi.UseShellExecute = $false
  $p = [System.Diagnostics.Process]::Start($psi)
  $null = $p.Handle
  if (-not $p.WaitForExit($TimeoutSec * 1000)) {
    & "$env:SystemRoot\System32\taskkill.exe" /T /F /PID $p.Id 2>&1 | Out-Null
    Write-Output "[TIMEOUT] winget did not finish in $TimeoutSec s; it was stopped, with every process it started."
    exit 124
  }
  exit $p.ExitCode
}

function Get-Download([string]$url, [string]$file) {
  try { Invoke-WebRequest -Uri $url -OutFile $file -UseBasicParsing -TimeoutSec $DownloadTimeoutSec }
  catch { Fail "download failed: $url ($($_.Exception.Message))" }
}

function Get-ListedHash([string]$listFile, [string]$name) {
  foreach ($line in Get-Content -LiteralPath $listFile) {
    $parts = $line.Trim() -split '\s+'
    if ($parts.Count -ge 2 -and $parts[-1].TrimStart('*') -eq $name) { return $parts[0].ToLower() }
  }
  return $null
}

function Add-UserPath([string]$dir) {
  $p = [Environment]::GetEnvironmentVariable('Path', 'User')
  if (-not $p) { $p = '' }
  if (($p -split ';') -contains $dir) { Write-Output "[ACT]    $dir is already on your user PATH."; return }
  [Environment]::SetEnvironmentVariable('Path', ($p.TrimEnd(';') + ';' + $dir).TrimStart(';'), 'User')
  Write-Output "[ACT]    Added $dir to your user PATH (new terminals see it)."
}

function New-WorkDir {
  $d = Join-Path $env:TEMP ("gcmp-dl-" + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $d | Out-Null
  return $d
}

function Install-Node {
  if (-not $Dest) { $Dest = Join-Path $env:LOCALAPPDATA 'nodejs' }
  if (Test-Path -LiteralPath (Join-Path $Dest 'node.exe')) {
    Write-Output "[ACT]    $Dest\node.exe is already there; not downloaded again."
    Add-UserPath $Dest; exit 0
  }
  if ((Test-Path -LiteralPath $Dest) -and (Get-ChildItem -LiteralPath $Dest -Force | Select-Object -First 1)) {
    Fail "$Dest exists and is not empty, but has no node.exe; move it aside, then run the script again"
  }
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
  Write-Output "[ACT]    Reading the release list from nodejs.org..."
  $work = New-WorkDir
  try {
    Get-Download 'https://nodejs.org/dist/index.json' "$work\index.json"
    $lts = (Get-Content -Raw -LiteralPath "$work\index.json" | ConvertFrom-Json) |
      Where-Object { $_.lts -and ($_.files -contains "win-$arch-zip") } | Select-Object -First 1
    if (-not $lts) { Fail "nodejs.org lists no LTS release with a win-$arch zip" }
    $v = $lts.version
    $zip = "node-$v-win-$arch.zip"
    Write-Output "[ACT]    Downloading Node.js $v LTS ($($lts.lts)), the portable zip, and its SHASUMS256.txt..."
    Get-Download "https://nodejs.org/dist/$v/$zip" "$work\$zip"
    Get-Download "https://nodejs.org/dist/$v/SHASUMS256.txt" "$work\SHASUMS256.txt"
    $want = Get-ListedHash "$work\SHASUMS256.txt" $zip
    if (-not $want) { Fail "SHASUMS256.txt of $v does not list $zip" }
    $got = (Get-FileHash -LiteralPath "$work\$zip" -Algorithm SHA256).Hash.ToLower()
    if ($got -ne $want) { Fail "$zip does not match SHASUMS256.txt (expected $want, got $got); nothing was installed" }
    Write-Output "[ACT]    SHA256 matches SHASUMS256.txt; unpacking into $Dest."
    Expand-Archive -LiteralPath "$work\$zip" -DestinationPath "$work\x"
    $inner = Join-Path "$work\x" "node-$v-win-$arch"
    if (-not (Test-Path -LiteralPath "$inner\node.exe")) { Fail "the zip has no node-$v-win-$arch\node.exe" }
    New-Item -ItemType Directory -Force -Path $Dest | Out-Null
    Get-ChildItem -LiteralPath $inner -Force | Move-Item -Destination $Dest
  } finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  }
  Add-UserPath $Dest
  exit 0
}

function Install-Gitleaks {
  if (-not $Dest) { $Dest = Join-Path $env:LOCALAPPDATA 'gitleaks' }
  if (Test-Path -LiteralPath (Join-Path $Dest 'gitleaks.exe')) {
    Write-Output "[ACT]    $Dest\gitleaks.exe is already there; not downloaded again."
    Add-UserPath $Dest; exit 0
  }
  $base = "https://github.com/gitleaks/gitleaks/releases/download/v$GitleaksVersion"
  $zip = "gitleaks_${GitleaksVersion}_windows_x64.zip"
  $sums = "gitleaks_${GitleaksVersion}_checksums.txt"
  $work = New-WorkDir
  try {
    Write-Output "[ACT]    Downloading gitleaks $GitleaksVersion and its checksums from GitHub..."
    Get-Download "$base/$zip" "$work\$zip"
    Get-Download "$base/$sums" "$work\$sums"
    $listed = Get-ListedHash "$work\$sums" $zip
    $got = (Get-FileHash -LiteralPath "$work\$zip" -Algorithm SHA256).Hash.ToLower()
    if ($got -ne $GitleaksSha256.ToLower()) { Fail "$zip does not match the pinned sha256 (got $got); nothing was installed" }
    if ($got -ne $listed) { Fail "$zip does not match the release's checksums file; nothing was installed" }
    Write-Output "[ACT]    SHA256 matches the pinned value and the release's checksums; unpacking into $Dest."
    New-Item -ItemType Directory -Force -Path $Dest | Out-Null
    Expand-Archive -LiteralPath "$work\$zip" -DestinationPath $Dest -Force
    if (-not (Test-Path -LiteralPath (Join-Path $Dest 'gitleaks.exe'))) { Fail "the zip has no gitleaks.exe" }
  } finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  }
  Add-UserPath $Dest
  exit 0
}

switch ($Action) {
  'Winget' {
    if (-not $Exe) { $Exe = $env:GCMP_WG_EXE }
    if (-not $Arguments) { $Arguments = $env:GCMP_WG_ARGS }
    if (-not $Exe) { Fail 'no winget path given' }
    Invoke-WithTimeout
  }
  'Node' { Install-Node }
  'Gitleaks' { Install-Gitleaks }
}
