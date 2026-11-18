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

    if ($null -ne (Get-TunnelProcess)) {
        exit 0
    }
    if (-not (Test-Path -LiteralPath $CloudflaredPath)) {
        throw "cloudflared.exe is missing."
    }
    if (-not (Test-Path -LiteralPath $TokenPath)) {
        throw "The encrypted tunnel token is missing."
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
            -ArgumentList @("tunnel", "--no-autoupdate", "--loglevel", "warn", "--logfile", $RuntimeLogPath, "run") `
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
    Write-TunnelLog "Cloudflare Tunnel started successfully (PID $($process.Id))."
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

