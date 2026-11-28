param([ValidateSet('Start','Status','Restart','Stop')][string]$Action='Status')
$ErrorActionPreference='Stop'
$projectRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$directory=Join-Path $projectRoot 'artifacts\cloudflare-preview'
$configFile=Join-Path $directory 'tunnel.yml'
$stateFile=Join-Path $directory 'state.json'
$binary='D:\tools\cloudflared\cloudflared.exe'
$env:TEMP='D:\tmp'
$env:TMP='D:\tmp'
New-Item -ItemType Directory -Path $directory -Force | Out-Null
$saved=if(Test-Path -LiteralPath $stateFile){Get-Content -LiteralPath $stateFile -Raw|ConvertFrom-Json}else{$null}
$managed=if($saved -and $saved.pid){Get-CimInstance Win32_Process -Filter "ProcessId = $($saved.pid)" -ErrorAction SilentlyContinue}else{$null}
if($managed -and ($managed.ExecutablePath -ne $binary -or -not $managed.CommandLine.Contains($configFile))){
    throw 'Saved PID does not match this managed tunnel. Refusing to control another process.'
}
if($Action -in @('Stop','Restart') -and $managed){
    Stop-Process -Id $managed.ProcessId
    for($attempt=0;$attempt -lt 30;$attempt++){
        if(-not(Get-Process -Id $managed.ProcessId -ErrorAction SilentlyContinue)){break}
        Start-Sleep -Milliseconds 100
    }
    $managed=$null
}
if($Action -in @('Start','Restart') -and -not $managed){
    if(-not (Test-Path -LiteralPath $binary)){throw 'Install the verified official cloudflared binary on D: first.'}
    $digest=(Get-FileHash -LiteralPath $binary -Algorithm SHA256).Hash.ToLowerInvariant()
    if($digest -ne '555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113'){
        throw 'Unexpected cloudflared version/hash. Verify the release before updating this script.'
    }
    if(-not (Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 4).ok){throw 'Local application is not healthy.'}
    & node (Join-Path $PSScriptRoot 'provision-cloudflare-preview.js')
    if($LASTEXITCODE -ne 0){throw 'Quick Tunnel provisioning failed. Existing application is unaffected.'}
    $process=Start-Process -FilePath $binary -ArgumentList 'tunnel','--config',('"'+$configFile+'"'),'run' `
        -WorkingDirectory $projectRoot -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $directory 'run.stdout.log') `
        -RedirectStandardError (Join-Path $directory 'run.stderr.log') -PassThru
    @{provider='cloudflare-quick';pid=$process.Id;startedAt=[DateTimeOffset]::Now.ToString('o')}|
        ConvertTo-Json|Set-Content -LiteralPath $stateFile -Encoding UTF8
    $managed=Get-CimInstance Win32_Process -Filter "ProcessId = $($process.Id)" -ErrorAction SilentlyContinue
    # Starting a process is not the same as a registered edge connection.
    for($attempt=0;$attempt -lt 20;$attempt++){
        try{if((Invoke-RestMethod 'http://127.0.0.1:20241/ready' -TimeoutSec 1).readyConnections -gt 0){break}}catch{}
        if($process.HasExited){throw 'Tunnel exited. Inspect artifacts/cloudflare-preview/run.stderr.log.'}
        Start-Sleep -Milliseconds 500
    }
}
$candidateUrl=if(Test-Path -LiteralPath (Join-Path $directory 'public-url.json')){
    (Get-Content -LiteralPath (Join-Path $directory 'public-url.json') -Raw|ConvertFrom-Json).url
}else{$null}
$localHealthy=$false
$readyConnections=0
$publicHealthy=$false
try{$localHealthy=(Invoke-RestMethod 'http://127.0.0.1:3000/api/health' -TimeoutSec 3).ok -eq $true}catch{}
if($managed){
    try{$readyConnections=(Invoke-RestMethod 'http://127.0.0.1:20241/ready' -TimeoutSec 3).readyConnections}catch{}
    if($candidateUrl){try{$publicHealthy=(Invoke-RestMethod ($candidateUrl+'/api/health') -TimeoutSec 8).ok -eq $true}catch{}}
}
[pscustomobject]@{LocalHealthy=$localHealthy;TunnelRunning=[bool]$managed;ReadyConnections=$readyConnections;
    PublicHealthy=$publicHealthy;PublicUrl=$(if($publicHealthy){$candidateUrl}else{$null});CandidateUrl=$candidateUrl}|Format-List
