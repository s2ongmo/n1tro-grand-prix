[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$StateRoot = Join-Path $env:LOCALAPPDATA "N1TROGrandPrix"
$TokenPath = Join-Path $StateRoot "cloudflared-token.dpapi"
$LogPath = Join-Path $StateRoot "cloudflared-supervisor.log"
$RuntimeLogPath = Join-Path $StateRoot "cloudflared-runtime.log"
$CloudflaredPath = "C:\Program Files (x86)\cloudflared\cloudflared.exe"
$MutexName = "Local\N1TROGrandPrixCloudflared"
$LocalHealthUrl = "http://127.0.0.1:8079/api/health"
$PublicHealthUrl = "https://grand-prix.n1tro.org/api/health"

[IO.Directory]::CreateDirectory($StateRoot) | Out-Null

function Write-TunnelLog {
    param([string]$Message)
    if ((Test-Path -LiteralPath $LogPath) -and (Get-Item -LiteralPath $LogPath).Length -gt 1048576) {
        $oldLog = "$LogPath.old"
        if (Test-Path -LiteralPath $oldLog) {
            [IO.File]::Delete($oldLog)
        }
        [IO.File]::Move($LogPath, $oldLog)
    }
    Add-Content -LiteralPath $LogPath -Encoding utf8 -Value ("{0} {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Message)
}

function Get-TunnelProcess {
    $processes = @(Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue |
        Where-Object {
            $_.CommandLine -match '(?i)\btunnel\b' -and
            $_.CommandLine -match '(?i)\brun\b' -and
            $_.CommandLine -like "*$RuntimeLogPath*"
        } |
        Select-Object -First 1)
    if ($processes.Count -eq 0) {
        return $null
    }
    return $processes[0]
}

function Test-HealthEndpoint {
    param(
        [string]$Url,
        [int]$TimeoutSeconds
    )
    try {
        $separator = if ($Url.Contains("?")) { "&" } else { "?" }
        $probeUrl = $Url + $separator + "probe=" + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        $response = Invoke-RestMethod -Uri $probeUrl -TimeoutSec $TimeoutSeconds `
            -Headers @{ "Cache-Control" = "no-cache" }
        return $response.ok -eq $true
    }
    catch {
        return $false
    }
}

$mutex = [Threading.Mutex]::new($false, $MutexName)
$hasLock = $false
$tokenPointer = [IntPtr]::Zero
try {
    try {
        $hasLock = $mutex.WaitOne(0)
    }
    catch [Threading.AbandonedMutexException] {
        $hasLock = $true
    }
    if (-not $hasLock) {
        exit 0
    }

    if (-not (Test-Path -LiteralPath $CloudflaredPath)) {
        throw "cloudflared.exe is missing."
    }
    if (-not (Test-Path -LiteralPath $TokenPath)) {
        throw "The encrypted tunnel token is missing."
    }

    $existingProcess = Get-TunnelProcess
    if ($null -ne $existingProcess) {
        if (Test-HealthEndpoint -Url $PublicHealthUrl -TimeoutSeconds 12) {
            exit 0
        }
        if (-not (Test-HealthEndpoint -Url $LocalHealthUrl -TimeoutSeconds 4)) {
            Write-TunnelLog "Public health is unavailable, but the local game server is also unavailable. Tunnel restart skipped."
            exit 1
        }
        Write-TunnelLog "Public health check failed while the local game is healthy. Restarting cloudflared PID $($existingProcess.ProcessId)."
        Stop-Process -Id $existingProcess.ProcessId -Force
        $stopDeadline = (Get-Date).AddSeconds(15)
        while ((Get-Process -Id $existingProcess.ProcessId -ErrorAction SilentlyContinue) -and (Get-Date) -lt $stopDeadline) {
            Start-Sleep -Milliseconds 250
        }
    }

    $encryptedToken = (Get-Content -Raw -LiteralPath $TokenPath).Trim()
    $secureToken = ConvertTo-SecureString $encryptedToken
    $tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
    $plainToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer)
    if ([string]::IsNullOrWhiteSpace($plainToken)) {
        throw "The encrypted tunnel token could not be decrypted."
    }

    $oldTunnelToken = $env:TUNNEL_TOKEN
    try {
        $env:TUNNEL_TOKEN = $plainToken
        $process = Start-Process -FilePath $CloudflaredPath `
            -ArgumentList @("tunnel", "--no-autoupdate", "--protocol", "http2", "--loglevel", "warn", "--logfile", $RuntimeLogPath, "run") `
            -WindowStyle Hidden -PassThru
    }
    finally {
        if ($null -eq $oldTunnelToken) {
            Remove-Item Env:TUNNEL_TOKEN -ErrorAction SilentlyContinue
        }
        else {
            $env:TUNNEL_TOKEN = $oldTunnelToken
        }
        $plainToken = $null
    }

    Start-Sleep -Seconds 5
    if ($process.HasExited) {
        throw "cloudflared exited immediately with code $($process.ExitCode)."
    }
    $healthDeadline = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $healthDeadline) {
        if (Test-HealthEndpoint -Url $PublicHealthUrl -TimeoutSeconds 5) {
            Write-TunnelLog "Cloudflare Tunnel started successfully (PID $($process.Id), protocol http2)."
            exit 0
        }
        Start-Sleep -Seconds 2
    }
    Write-TunnelLog "Cloudflare Tunnel process started (PID $($process.Id)), but public health is not ready yet."
    exit 1
}
catch {
    Write-TunnelLog "ERROR: $($_.Exception.Message)"
    exit 1
}
finally {
    if ($tokenPointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer)
    }
    if ($hasLock) {
        $mutex.ReleaseMutex()
    }
    $mutex.Dispose()
}

