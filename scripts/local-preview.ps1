param([ValidateSet('Start','Status','Stop')][string]$Action = 'Status')
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$previewDir = Join-Path $projectRoot 'artifacts\local-preview'
$statePath = Join-Path $previewDir 'state.json'
$stdoutPath = Join-Path $previewDir 'ssh.stdout.log'
$stderrPath = Join-Path $previewDir 'ssh.stderr.log'
New-Item -ItemType Directory -Path $previewDir -Force | Out-Null
$env:TEMP = 'D:\tmp'
$env:TMP = 'D:\tmp'

function Get-PreviewUrl {
    if (-not (Test-Path -LiteralPath $stdoutPath)) { return $null }
    $content = Get-Content -LiteralPath $stdoutPath -Raw
    $matchesFound = [regex]::Matches($content, 'https://[a-z0-9-]+\.app\.lhr\.life')
    if ($matchesFound.Count -gt 0) { return $matchesFound[$matchesFound.Count - 1].Value }
    return $null
}
function Get-ManagedTunnel($saved) {
    if ($null -eq $saved -or -not $saved.tunnelPid) { return $null }
    $candidate = Get-CimInstance Win32_Process -Filter "ProcessId = $($saved.tunnelPid)" -ErrorAction SilentlyContinue
    if ($candidate -and $candidate.ExecutablePath -like '*\OpenSSH\ssh.exe' -and
        $candidate.CommandLine -like '*nokey@localhost.run*' -and
        $candidate.CommandLine.Contains($previewDir.Replace('\','/') + '/known_hosts')) {
        return $candidate
    }
    return $null
}
$state = if (Test-Path -LiteralPath $statePath) { Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json } else { $null }
$tunnel = Get-ManagedTunnel $state
if ($Action -eq 'Stop') {
    if ($tunnel) { Stop-Process -Id $tunnel.ProcessId }
    Write-Output 'Public tunnel stopped. Local application and task data are retained.'
    exit 0
}
if ($Action -eq 'Start') {
    # Existing application must be healthy; do not create a second SQLite worker.
    $health = Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 5
    if (-not $health.ok) { throw 'Start the local application before opening the public tunnel.' }
    if (-not $tunnel) {
        $sshPath = (Get-Command ssh.exe).Source
        $knownHosts = (Join-Path $previewDir 'known_hosts').Replace('\','/')
        $sshArgs = @('-T','-o',('"UserKnownHostsFile=' + $knownHosts + '"'),
            '-o','StrictHostKeyChecking=accept-new','-o','IdentitiesOnly=yes','-o','IdentityFile=none',
            '-o','PreferredAuthentications=none','-o','PubkeyAuthentication=no','-o','PasswordAuthentication=no',
            '-o','KbdInteractiveAuthentication=no','-o','ExitOnForwardFailure=yes','-o','ConnectTimeout=10',
            '-o','ServerAliveInterval=20','-o','ServerAliveCountMax=3',
            '-R','80:127.0.0.1:3000','nokey@localhost.run')
        $process = Start-Process -FilePath $sshPath -ArgumentList $sshArgs -WorkingDirectory $projectRoot -WindowStyle Hidden `
            -RedirectStandardOutput $stdoutPath -RedirectStandardError $stderrPath -PassThru
        $serverPid = (Get-NetTCPConnection -State Listen -LocalPort 3000 | Select-Object -First 1).OwningProcess
        $state = @{ provider='localhost.run'; tunnelPid=$process.Id; serverPid=$serverPid; startedAt=[DateTimeOffset]::Now.ToString('o') }
        $state | ConvertTo-Json | Set-Content -LiteralPath $statePath -Encoding UTF8
        # Bound the wait; raw SSH output can contain ANSI QR codes, so only print the URL.
        for ($attempt=0; $attempt -lt 20; $attempt++) {
            Start-Sleep -Milliseconds 500
            if (Get-PreviewUrl) { break }
            if ($process.HasExited) { throw 'Tunnel process exited. Inspect artifacts/local-preview/ssh.stderr.log.' }
        }
        $tunnel = Get-ManagedTunnel $state
    }
}
$url = if ($tunnel) { Get-PreviewUrl } else { $null }
$localHealthy = $false
try { $localHealthy = (Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 5).ok -eq $true } catch {}
$publicHealthy = $false
if ($url) {
    try { $publicHealthy = (Invoke-RestMethod ($url + '/api/health') -TimeoutSec 6).ok -eq $true } catch {}
}
[pscustomobject]@{ LocalUrl='http://localhost:3000'; LocalHealthy=$localHealthy; TunnelRunning=[bool]$tunnel;
    PublicHealthy=$publicHealthy; PublicUrl=$(if ($publicHealthy) { $url } else { $null }); CandidateUrl=$url } | Format-List
