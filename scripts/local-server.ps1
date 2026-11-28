param(
    [ValidateSet('Start','Status','Stop','Restart')][string]$Action = 'Status',
    [switch]$LocalHttp
)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$previewDir = Join-Path $projectRoot 'artifacts\local-preview'
$statePath = Join-Path $previewDir 'state.json'
New-Item -ItemType Directory -Path $previewDir -Force | Out-Null
$env:TEMP = 'D:\tmp'
$env:TMP = 'D:\tmp'
$nodePath = (Get-Command node.exe).Source
$saved = if (Test-Path -LiteralPath $statePath) { Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json } else { $null }
$server = if ($saved -and $saved.serverPid) { Get-CimInstance Win32_Process -Filter "ProcessId = $($saved.serverPid)" -ErrorAction SilentlyContinue } else { $null }
if ($server -and ($server.ExecutablePath -ne $nodePath -or $server.CommandLine -notmatch '(?:^|\s)src/server\.js(?:\s|$)')) {
    throw 'Saved PID no longer belongs to this server. Refusing to control another process.'
}
if ($Action -in @('Stop','Restart') -and $server) {
    $activeScript = @'
const fs=require('node:fs'),path=require('node:path');
const file=path.join(process.cwd(),'data/tasks.sqlite3');
if(!fs.existsSync(file))process.exit(0);
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync(file,{readOnly:true});
const n=db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE status IN (?,?)').get('queued','running').n;
db.close();if(n){console.error('Active tasks exist; refusing to stop or restart.');process.exit(1);}
'@
    Push-Location $projectRoot
    try { & $nodePath -e $activeScript; if ($LASTEXITCODE -ne 0) { throw 'Server remains running until active tasks finish.' } }
    finally { Pop-Location }
    Stop-Process -Id $server.ProcessId
    for ($attempt=0; $attempt -lt 20; $attempt++) {
        if (-not (Get-Process -Id $server.ProcessId -ErrorAction SilentlyContinue)) { break }
        Start-Sleep -Milliseconds 100
    }
    $server = $null
}
if ($Action -in @('Start','Restart') -and -not $server) {
    if (Get-NetTCPConnection -State Listen -LocalPort 3000 -ErrorAction SilentlyContinue) { throw 'Port 3000 is occupied by an unmanaged process.' }
    $env:NODE_ENV = 'production'
    $env:PORT = '3000'
    $env:DATA_DIR = Join-Path $projectRoot 'data'
    $env:SESSION_COOKIE_SECURE = if ($LocalHttp) { 'false' } else { 'true' }
    $process = Start-Process -FilePath $nodePath -ArgumentList 'src/server.js' -WorkingDirectory $projectRoot -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $previewDir 'server.stdout.log') `
        -RedirectStandardError (Join-Path $previewDir 'server.stderr.log') -PassThru
    $values = @{}
    if ($saved) { $saved.psobject.Properties | ForEach-Object { $values[$_.Name] = $_.Value } }
    $values.serverPid = $process.Id
    $values.serverStartedAt = [DateTimeOffset]::Now.ToString('o')
    $values.secureCookie = -not [bool]$LocalHttp
    $values | ConvertTo-Json | Set-Content -LiteralPath $statePath -Encoding UTF8
    for ($attempt=0; $attempt -lt 20; $attempt++) {
        try { if ((Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 1).ok) { break } } catch {}
        if ($process.HasExited) { throw 'Server exited. Inspect artifacts/local-preview/server.stderr.log.' }
        Start-Sleep -Milliseconds 250
    }
    $server = Get-CimInstance Win32_Process -Filter "ProcessId = $($process.Id)" -ErrorAction SilentlyContinue
}
$healthy = $false
try { $healthy = (Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 3).ok -eq $true } catch {}
[pscustomobject]@{ ServerRunning=[bool]$server; Healthy=$healthy; ServerPid=$server.ProcessId; DataDirectory=(Join-Path $projectRoot 'data'); Logs=$previewDir } | Format-List
if ($Action -in @('Start','Restart') -and -not $healthy) { throw 'Server did not become healthy.' }
