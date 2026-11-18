[CmdletBinding()]
param(
    [switch]$RestartServer
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$StateRoot = Join-Path $env:LOCALAPPDATA "N1TROGrandPrix"
$LogPath = Join-Path $StateRoot "auto-deploy.log"
$TestOutPath = Join-Path $StateRoot "candidate-tests.out.log"
$TestErrPath = Join-Path $StateRoot "candidate-tests.err.log"
$ServerOutPath = Join-Path $StateRoot "server.out.log"
$ServerErrPath = Join-Path $StateRoot "server.err.log"
$LabResetPath = Join-Path $StateRoot "lab-reset.log"
$LabVerifyPath = Join-Path $StateRoot "lab-verify.log"
$RestartPendingPath = Join-Path $StateRoot "restart-pending.txt"
$LabPendingPath = Join-Path $StateRoot "lab-pending.txt"
$GamePort = 8079
$MutexName = "Local\N1TROGrandPrixAutoDeploy"

[IO.Directory]::CreateDirectory($StateRoot) | Out-Null

function Write-DeployLog {
    param([string]$Message)
    if ((Test-Path -LiteralPath $LogPath) -and (Get-Item -LiteralPath $LogPath).Length -gt 2097152) {
        $oldLog = "$LogPath.old"
        if (Test-Path -LiteralPath $oldLog) {
            [IO.File]::Delete($oldLog)
        }
        [IO.File]::Move($LogPath, $oldLog)
    }
    Add-Content -LiteralPath $LogPath -Encoding utf8 -Value ("{0} {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Message)
}

function Invoke-Git {
    param([string[]]$GitArgs)
    $output = @(& git -C $RepoRoot @GitArgs 2>&1)
    if ($LASTEXITCODE -ne 0) {
        throw "git $($GitArgs -join ' ') failed: $($output -join [Environment]::NewLine)"
    }
    return $output
}

function Get-GameHealth {
    try {
        return Invoke-RestMethod -Uri "http://127.0.0.1:$GamePort/api/health" -TimeoutSec 3
    }
    catch {
        return $null
    }
}

function Get-GameServerProcess {
    $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $GamePort -ErrorAction SilentlyContinue)
    if ($listeners.Count -eq 0) {
        return $null
    }
    $pids = @($listeners | Select-Object -ExpandProperty OwningProcess -Unique)
    if ($pids.Count -ne 1) {
        throw "More than one process is listening on port $GamePort."
    }
    $info = Get-CimInstance Win32_Process -Filter "ProcessId=$($pids[0])"
    if ($null -eq $info -or $info.Name -notmatch '^python(?:w)?\.exe$' -or $info.CommandLine -notmatch 'server\.py') {
        throw "Port $GamePort belongs to a process that is not the N1TRO Python server."
    }
    return $info
}

function Stop-GameServer {
    $processInfo = Get-GameServerProcess
    if ($null -eq $processInfo) {
        return
    }
    Stop-Process -Id $processInfo.ProcessId -Force
    $deadline = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $deadline) {
        if ($null -eq (Get-GameServerProcess)) {
            return
        }
        Start-Sleep -Milliseconds 250
    }
    throw "The N1TRO server did not release port $GamePort."
}

function Start-GameServer {
    if ($null -ne (Get-GameHealth)) {
        return
    }
    if ($null -ne (Get-GameServerProcess)) {
        Stop-GameServer
    }

    $python = (Get-Command python.exe -ErrorAction Stop).Source
    foreach ($path in @($ServerOutPath, $ServerErrPath)) {
        if (Test-Path -LiteralPath $path) {
            [IO.File]::Delete($path)
        }
    }
    $process = Start-Process -FilePath $python -ArgumentList @("-B", "server.py") `
        -WorkingDirectory $RepoRoot -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput $ServerOutPath -RedirectStandardError $ServerErrPath

    $deadline = (Get-Date).AddSeconds(30)
    while ((Get-Date) -lt $deadline) {
        $health = Get-GameHealth
        if ($null -ne $health -and $health.ok) {
            Write-DeployLog "Server started successfully (PID $($process.Id))."
            return
        }
        if ($process.HasExited) {
            break
        }
        Start-Sleep -Milliseconds 500
    }

    $errorTail = ""
    if (Test-Path -LiteralPath $ServerErrPath) {
        $errorTail = ((Get-Content -LiteralPath $ServerErrPath -Tail 30) -join " | ")
    }
    throw "The N1TRO server failed its health check. $errorTail"
}

function Test-CandidateCommit {
    param(
        [string]$TargetCommit,
        [string]$Python
    )

    $candidateRoot = Join-Path $StateRoot ("candidate-" + [guid]::NewGuid().ToString("N"))
    $archivePath = "$candidateRoot.zip"
    [IO.Directory]::CreateDirectory($candidateRoot) | Out-Null

    $hadLabReset = Test-Path Env:LAB_RESET
    $hadLabUrl = Test-Path Env:LAB_SEARCH_URL
    $hadUtf8 = Test-Path Env:PYTHONUTF8
    $oldLabReset = $env:LAB_RESET
    $oldLabUrl = $env:LAB_SEARCH_URL
    $oldUtf8 = $env:PYTHONUTF8

    try {
        Invoke-Git @("archive", "--format=zip", "--output=$archivePath", $TargetCommit) | Out-Null
        Expand-Archive -LiteralPath $archivePath -DestinationPath $candidateRoot -Force

        foreach ($scriptName in @("auto-deploy-windows.ps1", "start-cloudflare-tunnel-windows.ps1")) {
            $candidateScript = Join-Path $candidateRoot $scriptName
            if (-not (Test-Path -LiteralPath $candidateScript)) {
                throw "Candidate commit removes $scriptName."
            }
            $parseTokens = $null
            $parseErrors = $null
            [Management.Automation.Language.Parser]::ParseFile(
                $candidateScript, [ref]$parseTokens, [ref]$parseErrors
            ) | Out-Null
            if ($parseErrors.Count -gt 0) {
                throw "Candidate $scriptName has a PowerShell syntax error: $($parseErrors[0].Message)"
            }
        }

        $env:LAB_RESET = "0"
        $env:LAB_SEARCH_URL = "http://127.0.0.1:1/api/v1/timing/search"
        $env:PYTHONUTF8 = "1"

        $startInfo = New-Object Diagnostics.ProcessStartInfo
        $startInfo.FileName = $Python
        $startInfo.Arguments = "-B tests.py"
        $startInfo.WorkingDirectory = $candidateRoot
        $startInfo.UseShellExecute = $false
        $startInfo.CreateNoWindow = $true
        $startInfo.RedirectStandardOutput = $true
        $startInfo.RedirectStandardError = $true
        $startInfo.StandardOutputEncoding = [Text.Encoding]::UTF8
        $startInfo.StandardErrorEncoding = [Text.Encoding]::UTF8
        $testProcess = New-Object Diagnostics.Process
        $testProcess.StartInfo = $startInfo
        [void]$testProcess.Start()
        $stdoutTask = $testProcess.StandardOutput.ReadToEndAsync()
        $stderrTask = $testProcess.StandardError.ReadToEndAsync()
        if (-not $testProcess.WaitForExit(180000)) {
            $testProcess.Kill()
            $testProcess.WaitForExit()
            $testProcess.Dispose()
            throw "Candidate tests exceeded the 180 second limit."
        }
        $testProcess.WaitForExit()
        $testOutput = $stdoutTask.Result
        $testError = $stderrTask.Result
        $testOutput | Set-Content -LiteralPath $TestOutPath -Encoding utf8
        $testError | Set-Content -LiteralPath $TestErrPath -Encoding utf8
        $testExitCode = $testProcess.ExitCode
        $testProcess.Dispose()
        if ($testExitCode -ne 0) {
            $tail = ""
            $tail = (($testError -split "`r?`n" | Select-Object -Last 40) -join " | ")
            throw "Candidate tests failed with exit code $testExitCode. $tail"
        }
    }
    finally {
        if ($hadLabReset) { $env:LAB_RESET = $oldLabReset } else { Remove-Item Env:LAB_RESET -ErrorAction SilentlyContinue }
        if ($hadLabUrl) { $env:LAB_SEARCH_URL = $oldLabUrl } else { Remove-Item Env:LAB_SEARCH_URL -ErrorAction SilentlyContinue }
        if ($hadUtf8) { $env:PYTHONUTF8 = $oldUtf8 } else { Remove-Item Env:PYTHONUTF8 -ErrorAction SilentlyContinue }
        if (Test-Path -LiteralPath $archivePath) {
            [IO.File]::Delete($archivePath)
        }
        if (Test-Path -LiteralPath $candidateRoot) {
            [IO.Directory]::Delete($candidateRoot, $true)
        }
    }
}

function Invoke-LabRefresh {
    param([string]$Python)

    $resetOutput = @(& $Python -I (Join-Path $RepoRoot "lab\reset.py") --build 2>&1)
    $resetOutput | Set-Content -LiteralPath $LabResetPath -Encoding utf8
    if ($LASTEXITCODE -ne 0) {
        throw "Lab rebuild failed. See $LabResetPath"
    }

    $verifyOutput = @(& $Python -I (Join-Path $RepoRoot "lab\verify.py") 2>&1)
    $verifyOutput | Set-Content -LiteralPath $LabVerifyPath -Encoding utf8
    if ($LASTEXITCODE -ne 0) {
        throw "Lab verification failed. See $LabVerifyPath"
    }
    Write-DeployLog "Docker lab rebuild and verification succeeded."
}

$mutex = [Threading.Mutex]::new($false, $MutexName)
$hasLock = $false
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

    $python = (Get-Command python.exe -ErrorAction Stop).Source
    $branch = ((Invoke-Git @("branch", "--show-current")) -join "").Trim()
    if ($branch -ne "main") {
        Write-DeployLog "Deployment skipped because the checked out branch is '$branch', not 'main'."
        exit 0
    }

    $dirty = @(Invoke-Git @("status", "--porcelain=v1", "--untracked-files=no"))
    if ($dirty.Count -gt 0) {
        Write-DeployLog "Deployment skipped because tracked local changes exist."
        exit 0
    }

    Invoke-Git @(
        "fetch", "--quiet", "--prune", "origin",
        "refs/heads/main:refs/remotes/origin/main"
    ) | Out-Null
    $current = ((Invoke-Git @("rev-parse", "HEAD")) -join "").Trim()
    $target = ((Invoke-Git @("rev-parse", "origin/main")) -join "").Trim()

    $health = Get-GameHealth
    $busy = $null -ne $health -and [int]$health.racing -gt 0
    if ($busy -and (
        $current -ne $target -or
        (Test-Path -LiteralPath $RestartPendingPath) -or
        (Test-Path -LiteralPath $LabPendingPath) -or
        $RestartServer
    )) {
        Write-DeployLog "Update $($target.Substring(0, 7)) is waiting for the active race to finish."
        exit 0
    }

    if ($current -ne $target) {
        & git -C $RepoRoot merge-base --is-ancestor $current $target
        if ($LASTEXITCODE -ne 0) {
            Write-DeployLog "Deployment blocked because origin/main is not a fast-forward from local main."
            exit 0
        }

        Write-DeployLog "Testing candidate $($target.Substring(0, 7))."
        Test-CandidateCommit -TargetCommit $target -Python $python
        $postTestHealth = Get-GameHealth
        if ($null -ne $postTestHealth -and [int]$postTestHealth.racing -gt 0) {
            Write-DeployLog "Tested update $($target.Substring(0, 7)) is waiting for the active race to finish."
            exit 0
        }
        $changedFiles = @(Invoke-Git @("diff", "--name-only", $current, $target))
        $labChanged = @($changedFiles | Where-Object { $_ -like "lab/*" }).Count -gt 0

        Invoke-Git @("merge", "--ff-only", $target) | Out-Null
        Set-Content -LiteralPath $RestartPendingPath -Encoding ascii -Value $target
        if ($labChanged) {
            Set-Content -LiteralPath $LabPendingPath -Encoding ascii -Value $target
        }
        Write-DeployLog "Fast-forwarded main from $($current.Substring(0, 7)) to $($target.Substring(0, 7))."
    }

    $preApplyHealth = Get-GameHealth
    if ($null -ne $preApplyHealth -and [int]$preApplyHealth.racing -gt 0 -and (
        (Test-Path -LiteralPath $RestartPendingPath) -or
        (Test-Path -LiteralPath $LabPendingPath) -or
        $RestartServer
    )) {
        Write-DeployLog "Deployment $($target.Substring(0, 7)) is waiting for the active race to finish."
        exit 0
    }

    if (Test-Path -LiteralPath $LabPendingPath) {
        Invoke-LabRefresh -Python $python
        [IO.File]::Delete($LabPendingPath)
    }

    if ((Test-Path -LiteralPath $RestartPendingPath) -or $RestartServer) {
        Stop-GameServer
        Start-GameServer
        if (Test-Path -LiteralPath $RestartPendingPath) {
            [IO.File]::Delete($RestartPendingPath)
        }
        Write-DeployLog "Deployment $($target.Substring(0, 7)) is live."
    }
    elseif ($null -eq $health) {
        Start-GameServer
    }
}
catch {
    Write-DeployLog "ERROR: $($_.Exception.Message)"
    exit 1
}
finally {
    if ($hasLock) {
        $mutex.ReleaseMutex()
    }
    $mutex.Dispose()
}

