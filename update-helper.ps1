param(
    [Parameter(Mandatory = $true)]
    [string]$ConfigPath
)

# Помощник обновления браузерной версии Mirvella.
#
# Его запускает app-server.ps1 по POST /api/update/start (отдельным скрытым
# процессом, чтобы сервер мог отвечать на /api/update/status во время
# загрузки). Помощник:
#   1) скачивает Mirvella-Setup-*.exe с GitHub потоково, пишет прогресс в
#      status.json и слушает cancel.flag;
#   2) сверяет SHA-256 с .sha256-сайдкаром релиза;
#   3) останавливает старые PowerShell-серверы этой копии Mirvella;
#   4) запускает установщик тихо: --updated /S /D=<папка установки>;
#   5) после успешной установки запускает Mirvella-Browser.bat — новый сервер
#      поднимается сам и открывает менеджер в браузере.
#
# Скрипт копируется сервером во временную папку: установщик перезаписывает
# resources\app.asar.unpacked, и запущенный оттуда .ps1 мог бы помешать.

$ErrorActionPreference = 'Stop'

try {
    [System.Net.ServicePointManager]::SecurityProtocol =
        [System.Net.SecurityProtocolType]::Tls12 -bor
        [System.Net.SecurityProtocolType]::Tls11 -bor
        [System.Net.SecurityProtocolType]::Tls
} catch { }

$enc = New-Object System.Text.UTF8Encoding($false)

function Read-JsonConfig([string]$path) {
    $raw = [System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)
    return ($raw | ConvertFrom-Json)
}

$cfg = $null
try { $cfg = Read-JsonConfig $ConfigPath } catch { exit 1 }
if ($null -eq $cfg) { exit 1 }

$assetName = [string]$cfg.assetName
$assetUrl = [string]$cfg.assetUrl
$version = [string]$cfg.version
$installDir = [string]$cfg.installDir
$appRoot = [string]$cfg.appRoot
$updatesDir = [string]$cfg.updatesDir
$statusPath = [string]$cfg.statusPath
$cancelPath = [string]$cfg.cancelPath

$size = 0
try { $size = [int64]$cfg.size } catch { $size = 0 }

if ([string]::IsNullOrWhiteSpace($updatesDir)) { exit 1 }
if (-not (Test-Path -LiteralPath $updatesDir)) {
    New-Item -ItemType Directory -Force -Path $updatesDir | Out-Null
}

function Write-Status {
    param(
        [string]$Phase,
        [int64]$Received,
        [int64]$Total,
        [string]$ErrorCode = '',
        [int]$HttpStatus = 0
    )
    $obj = [ordered]@{
        phase = $Phase
        received = $Received
        total = $Total
        errorCode = $ErrorCode
        status = $HttpStatus
        version = $version
        assetName = $assetName
        updatedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    }
    $json = $obj | ConvertTo-Json -Depth 6 -Compress
    $tmp = $statusPath + '.tmp'
    try {
        [System.IO.File]::WriteAllText($tmp, $json, $enc)
        if (Test-Path -LiteralPath $statusPath) {
            try { [System.IO.File]::Replace($tmp, $statusPath, $null) }
            catch { Move-Item -LiteralPath $tmp -Destination $statusPath -Force }
        }
        else {
            Move-Item -LiteralPath $tmp -Destination $statusPath -Force
        }
    }
    catch {
        try { [System.IO.File]::WriteAllText($statusPath, $json, $enc) } catch { }
        try {
            if (Test-Path -LiteralPath $tmp) {
                Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
            }
        } catch { }
    }
}

function Get-RemoteText([string]$url) {
    $req = [System.Net.HttpWebRequest]::Create($url)
    $req.UserAgent = 'Mirvella-Updater'
    $req.Timeout = 20000
    $req.ReadWriteTimeout = 20000
    $req.Accept = 'text/plain, */*'
    $resp = $req.GetResponse()
    try {
        $reader = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
        try { return $reader.ReadToEnd() }
        finally { $reader.Close() }
    }
    finally { $resp.Close() }
}

function Stop-OldServers {
    try {
        $processes = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -match '^(powershell|pwsh)\.exe$' }
        $installLower = $installDir.ToLowerInvariant()
        $rootLower = $appRoot.ToLowerInvariant()
        foreach ($p in $processes) {
            if ($null -eq $p) { continue }
            if ([int]$p.ProcessId -eq $PID) { continue }
            $cmd = [string]$p.CommandLine
            if ([string]::IsNullOrWhiteSpace($cmd)) { continue }
            $lower = $cmd.ToLowerInvariant()
            if (-not ($lower.Contains('app-server.ps1') -or $lower.Contains('server.ps1'))) { continue }
            $mine = $false
            if (-not [string]::IsNullOrWhiteSpace($installLower) -and $lower.Contains($installLower)) { $mine = $true }
            if (-not [string]::IsNullOrWhiteSpace($rootLower) -and $lower.Contains($rootLower)) { $mine = $true }
            if ($mine) {
                try { Stop-Process -Id ([int]$p.ProcessId) -Force -ErrorAction SilentlyContinue } catch { }
            }
        }
    } catch { }
}

function Start-OldServers {
    try {
        $videoScript = Join-Path $appRoot 'server.ps1'
        $appScript = Join-Path $appRoot 'app-server.ps1'
        if (Test-Path -LiteralPath $videoScript -PathType Leaf) {
            $argsVideo = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $videoScript + '"'
            Start-Process -FilePath 'powershell.exe' -ArgumentList $argsVideo -WindowStyle Hidden | Out-Null
        }
        if (Test-Path -LiteralPath $appScript -PathType Leaf) {
            $argsApp = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $appScript + '"'
            Start-Process -FilePath 'powershell.exe' -ArgumentList $argsApp -WindowStyle Hidden | Out-Null
        }
    } catch { }
}

$destPath = Join-Path $updatesDir $assetName
if ($assetName -notmatch '^Mirvella-Setup-\d+(?:\.\d+)*\.exe$') {
    Write-Status 'error' 0 $size 'invalid' 0
    exit 1
}

$total = $size
if ($total -lt 0) { $total = 0 }
$received = 0
$cached = $false

if (Test-Path -LiteralPath $destPath -PathType Leaf) {
    try {
        $len = [int64](Get-Item -LiteralPath $destPath).Length
        if (($total -gt 0 -and $len -eq $total) -or ($total -le 0 -and $len -gt 0)) {
            $cached = $true
            $received = $len
            if ($total -le 0) { $total = $len }
        }
    } catch { }
}

# ---------- Скачивание ----------
if (-not $cached) {
    $tmpPath = $destPath + '.part'
    try {
        if (Test-Path -LiteralPath $tmpPath) {
            Remove-Item -LiteralPath $tmpPath -Force -ErrorAction SilentlyContinue
        }
    } catch { }

    $cancelled = $false
    try {
        Write-Status 'downloading' 0 $total
        $req = [System.Net.HttpWebRequest]::Create($assetUrl)
        $req.UserAgent = 'Mirvella-Updater'
        $req.Timeout = 30000
        $req.ReadWriteTimeout = 60000
        $req.Accept = 'application/octet-stream'
        $resp = $req.GetResponse()
        try {
            if ($resp.ContentLength -gt 0) { $total = [int64]$resp.ContentLength }
            $inStream = $resp.GetResponseStream()
            $fs = New-Object System.IO.FileStream(
                $tmpPath,
                [System.IO.FileMode]::Create,
                [System.IO.FileAccess]::Write,
                [System.IO.FileShare]::None
            )
            try {
                $buffer = New-Object byte[] 65536
                $lastWrite = [DateTime]::UtcNow.AddSeconds(-1)
                while ($true) {
                    if (Test-Path -LiteralPath $cancelPath) {
                        $cancelled = $true
                        break
                    }
                    $read = $inStream.Read($buffer, 0, $buffer.Length)
                    if ($read -le 0) { break }
                    $fs.Write($buffer, 0, $read)
                    $received += $read
                    $now = [DateTime]::UtcNow
                    if (($now - $lastWrite).TotalMilliseconds -ge 150) {
                        Write-Status 'downloading' $received $total
                        $lastWrite = $now
                    }
                }
            }
            finally {
                $fs.Close()
                $inStream.Close()
            }
        }
        finally {
            $resp.Close()
        }
    }
    catch {
        $code = 'offline'
        $httpStatus = 0
        # PowerShell может обернуть исключение .NET-вызова в
        # MethodInvocationException — ищем WebException по цепочке InnerException.
        $we = $null
        try {
            $ex = $_.Exception
            while ($null -ne $ex) {
                if ($ex -is [System.Net.WebException]) {
                    $we = [System.Net.WebException]$ex
                    break
                }
                $ex = $ex.InnerException
            }
        } catch { }
        if ($null -ne $we) {
            if ($null -ne $we.Response) {
                try { $httpStatus = [int]$we.Response.StatusCode } catch { $httpStatus = 0 }
                $code = 'http'
            }
            elseif ($we.Status -eq [System.Net.WebExceptionStatus]::Timeout) {
                $code = 'timeout'
            }
        }
        try {
            if (Test-Path -LiteralPath $tmpPath) {
                Remove-Item -LiteralPath $tmpPath -Force -ErrorAction SilentlyContinue
            }
        } catch { }
        Write-Status 'error' $received $total $code $httpStatus
        exit 1
    }

    if ($cancelled) {
        try {
            if (Test-Path -LiteralPath $tmpPath) {
                Remove-Item -LiteralPath $tmpPath -Force -ErrorAction SilentlyContinue
            }
        } catch { }
        Write-Status 'cancelled' $received $total
        exit 0
    }

    if ($total -le 0) { $total = $received }
    Write-Status 'downloading' $received $total
    try {
        if (Test-Path -LiteralPath $destPath) {
            Remove-Item -LiteralPath $destPath -Force -ErrorAction SilentlyContinue
        }
        Move-Item -LiteralPath $tmpPath -Destination $destPath -Force
    }
    catch {
        Write-Status 'error' $received $total 'disk' 0
        exit 1
    }
}

# ---------- Проверка контрольной суммы ----------
Write-Status 'verifying' $received $total
$shaText = ''
try { $shaText = Get-RemoteText ($assetUrl + '.sha256') } catch { $shaText = '' }
if (-not [string]::IsNullOrWhiteSpace($shaText)) {
    $match = [System.Text.RegularExpressions.Regex]::Match($shaText.Trim(), '^([0-9a-fA-F]{64})\b')
    if ($match.Success) {
        $expected = $match.Groups[1].Value.ToLowerInvariant()
        $actual = ''
        try {
            $actual = (Get-FileHash -LiteralPath $destPath -Algorithm SHA256).Hash.ToLowerInvariant()
        } catch { $actual = '' }
        if ($actual -ne $expected) {
            try { Remove-Item -LiteralPath $destPath -Force -ErrorAction SilentlyContinue } catch { }
            Write-Status 'error' $received $total 'checksum' 0
            exit 1
        }
    }
}

# ---------- Установка ----------
Write-Status 'installing' $received $total
Stop-OldServers
Start-Sleep -Milliseconds 400

$exitCode = -1
try {
    $argLine = '--updated /S /D=' + $installDir
    $proc = Start-Process -FilePath $destPath -ArgumentList $argLine -Wait -PassThru -ErrorAction Stop
    if ($null -ne $proc) { $exitCode = [int]$proc.ExitCode } else { $exitCode = -1 }
}
catch {
    $exitCode = -1
}

if ($exitCode -ne 0) {
    Write-Status 'error' $received $total 'install' $exitCode
    # Установщик не сработал — возвращаем старые серверы, чтобы открытая
    # страница снова могла опрашивать статус и показать ошибку.
    Start-OldServers
    exit 1
}

# ---------- Перезапуск браузерной версии ----------
Write-Status 'restarting' $received $total
$batPath = Join-Path $installDir 'Mirvella-Browser.bat'
if (-not (Test-Path -LiteralPath $batPath -PathType Leaf)) {
    Write-Status 'error' $received $total 'install' 0
    Start-OldServers
    exit 1
}

try {
    $cmdArgs = '/c ""' + $batPath + '""'
    Start-Process -FilePath 'cmd.exe' -ArgumentList $cmdArgs -WorkingDirectory $installDir -WindowStyle Hidden | Out-Null
}
catch {
    Write-Status 'error' $received $total 'spawn' 0
    Start-OldServers
    exit 1
}

Start-Sleep -Milliseconds 500
Write-Status 'done' $received $total
try {
    if (Test-Path -LiteralPath $ConfigPath) {
        Remove-Item -LiteralPath $ConfigPath -Force -ErrorAction SilentlyContinue
    }
} catch { }
exit 0
