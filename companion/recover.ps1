param(
    [Parameter(Mandatory = $true)][string]$StateDirectory,
    [Parameter(Mandatory = $true)][string]$TunnelHost,
    [Parameter(Mandatory = $true)][string]$IdentityFile,
    [Parameter(Mandatory = $true)][string]$Socket,
    [switch]$GroupReadable,
    [ValidateRange(1, 65535)][int]$Port = 8770
)

# Run once at login (or manually) as the same Windows user as Codex. This only
# restores missing processes; it never enables supervision or sends a message.
$ErrorActionPreference = 'Stop'
$StateDirectory = [IO.Path]::GetFullPath($StateDirectory)
$IdentityFile = (Resolve-Path -LiteralPath $IdentityFile).Path
$tunnelFile = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'ssh_tunnel.py')).Path
$pythonFile = (Get-Command python.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
if ($TunnelHost -notmatch '^[^\s-][^\s]*$') { throw 'Use one SSH host alias or user@host.' }
if (-not $Socket.StartsWith('/') -or $Socket.IndexOfAny([char[]]"`r`n`0:") -ge 0) { throw 'Use one absolute Linux socket path.' }
foreach ($value in @($StateDirectory, $TunnelHost, $IdentityFile, $Socket, $tunnelFile)) {
    if ($value.Contains('"') -or $value.Contains("`r") -or $value.Contains("`n")) { throw 'Arguments must not contain quotes or newlines.' }
}

New-Item -ItemType Directory -Path $StateDirectory -Force | Out-Null
# An exclusive file lock also prevents duplicate starts from manual checks.
$lockFile = Join-Path $StateDirectory 'recovery.lock'
try { $lock = [IO.File]::Open($lockFile, 'OpenOrCreate', 'ReadWrite', 'None') }
catch [IO.IOException] { Write-Output 'Recovery is already running.'; return }
try {
    & (Join-Path $PSScriptRoot 'windows.ps1') -Action Start -StateDirectory $StateDirectory -Port $Port
    # Heal stale Codex desktop named pipes after a Codex restart. server.cjs hot-reloads
    # connection.json every 10s, so no companion restart or supervision toggle is needed.
    try {
        $nodeExe = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
        $healScript = @'
const fs = require('node:fs');
const path = require('node:path');
const { DesktopClient } = require(path.join(process.argv[1], 'desktop.cjs'));
const stateDir = process.argv[2];
const connFile = path.join(stateDir, 'connection.json');
async function probe(pipePath, callerThreadId) {
  const client = new DesktopClient({ pipePath, callerThreadId, timeoutMs: 2500 });
  try {
    await client.tools();
    await client.list();
    return true;
  } catch {
    return false;
  } finally {
    client.close();
  }
}
(async () => {
  let current = {};
  try { current = JSON.parse(fs.readFileSync(connFile, 'utf8')); } catch {}
  const callerThreadId = current.callerThreadId || process.env.CODEX_THREAD_ID;
  if (!callerThreadId) { console.log('Pipe self-heal skipped: no callerThreadId recorded.'); return; }
  if (current.pipePath && await probe(current.pipePath, callerThreadId)) {
    console.log('Codex desktop pipe is healthy.');
    return;
  }
  const candidates = fs.readdirSync('\\\\.\\pipe\\')
    .filter(name => name.startsWith('codex-app-tools-'))
    .map(name => {
      const full = '\\\\.\\pipe\\' + name;
      let mtime = 0;
      try { mtime = fs.statSync(full).mtimeMs; } catch {}
      return { full, mtime };
    })
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, 16);
  for (const candidate of candidates) {
    if (candidate.full === current.pipePath) continue;
    if (await probe(candidate.full, callerThreadId)) {
      const tmp = connFile + '.tmp-' + process.pid;
      fs.writeFileSync(tmp, JSON.stringify({ pipePath: candidate.full, callerThreadId }), { mode: 0o600 });
      fs.renameSync(tmp, connFile);
      console.log('Reconnected companion to Codex desktop pipe: ' + candidate.full);
      return;
    }
  }
  console.log('No reachable Codex desktop pipe found yet; will retry on next recovery check.');
})().catch(error => { console.log('Pipe self-heal warning: ' + error.message); });
'@
        & $nodeExe -e $healScript $PSScriptRoot $StateDirectory
    } catch {
        Write-Output ('Pipe self-heal skipped: ' + $_.Exception.Message)
    }
    $matching = @(Get-CimInstance Win32_Process -Filter "Name = 'python.exe'" | Where-Object {
        $_.ExecutablePath -eq $pythonFile -and
        $_.CommandLine.Contains('"' + $tunnelFile + '"') -and
        $_.CommandLine.Contains('--state-dir "' + $StateDirectory + '"')
    })
    if ($matching.Count -gt 1) { throw 'Multiple tunnel helpers use this state directory. No process was stopped.' }
    if ($matching.Count -eq 1) {
        Write-Output 'Private tunnel helper is already running.'
        return
    }
    $arguments = '-u "' + $tunnelFile + '" --host "' + $TunnelHost + '" --identity "' + $IdentityFile +
        '" --socket "' + $Socket + '" --state-dir "' + $StateDirectory + '" --port ' + $Port
    if ($GroupReadable) { $arguments += ' --group-readable' }
    $process = Start-Process -FilePath $pythonFile -ArgumentList $arguments -WindowStyle Hidden -PassThru `
        -RedirectStandardError (Join-Path $StateDirectory 'tunnel-start-error.log')
    Write-Output ('Private tunnel helper started: ' + $process.Id)
} finally { $lock.Dispose() }
