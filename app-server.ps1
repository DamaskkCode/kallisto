param(
    [int]$Port = 47832
)

# Локальный сервер приложения.
#
# Зачем: Chrome не показывает системный выбор папки на страницах file://
# (промис showDirectoryPicker() там просто висит), поэтому синхронизация
# с папкой Folders работает только на настоящем origin. 127.0.0.1 — это
# стабильный origin: localStorage и IndexedDB досок привязаны к нему,
# менять порт нельзя, иначе браузер увидит «пустой» проект.

$ErrorActionPreference = 'Stop'

$root = $PSScriptRoot

# Установленная сборка: $PSScriptRoot = <installDir>\resources\app.asar.unpacked.
# В исходниках ($PSScriptRoot — корень проекта) автоустановка браузерной версии
# недоступна: окно обновления покажет заметки релиза и ссылку на GitHub.
$installDir = ''
if ($root -match '^(.*)[\\/]resources[\\/]app\.asar\.unpacked[\\/]?$') {
    $candidate = $Matches[1]
    if (Test-Path -LiteralPath (Join-Path $candidate 'Mirvella-Browser.bat') -PathType Leaf) {
        $installDir = $candidate
    }
}

function Get-UpdatesDir {
    $base = [System.Environment]::GetFolderPath('ApplicationData')
    if ([string]::IsNullOrWhiteSpace($base)) { $base = $env:APPDATA }
    if ([string]::IsNullOrWhiteSpace($base)) { $base = [System.IO.Path]::GetTempPath() }
    return (Join-Path (Join-Path $base 'Mirvella') 'updates')
}

$script:UpdatesDir = Get-UpdatesDir
$script:UpdateStatusPath = Join-Path $script:UpdatesDir 'status.json'
$script:UpdateCancelPath = Join-Path $script:UpdatesDir 'cancel.flag'
$script:UpdateRequestPath = Join-Path $script:UpdatesDir 'update-request.json'

$listener = $null
try {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
    $listener.Start()
}
catch {
    try {
        $probe = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 2
        if ($probe.StatusCode -eq 200 -and $probe.Content.Trim() -eq 'ok') {
            Write-Host "Whiteboard app server is already running on port $Port."
            Start-Sleep -Seconds 2
            exit 0
        }
    }
    catch { }

    Write-Host "Cannot start the app server on port $Port."
    Write-Host $_.Exception.Message
    Start-Sleep -Seconds 5
    exit 1
}

try {
    $Host.UI.RawUI.WindowTitle = "Whiteboard app server (port $Port)"
}
catch { }

$mime = @{
    '.html'  = 'text/html; charset=utf-8'
    '.htm'   = 'text/html; charset=utf-8'
    '.css'   = 'text/css; charset=utf-8'
    '.js'    = 'application/javascript; charset=utf-8'
    '.json'  = 'application/json; charset=utf-8'
    '.map'   = 'application/json; charset=utf-8'
    '.txt'   = 'text/plain; charset=utf-8'
    '.md'    = 'text/plain; charset=utf-8'
    '.svg'   = 'image/svg+xml'
    '.png'   = 'image/png'
    '.jpg'   = 'image/jpeg'
    '.jpeg'  = 'image/jpeg'
    '.webp'  = 'image/webp'
    '.gif'   = 'image/gif'
    '.ico'   = 'image/x-icon'
    '.woff'  = 'font/woff'
    '.woff2' = 'font/woff2'
    '.ttf'   = 'font/ttf'
    '.otf'   = 'font/otf'
    '.mp4'   = 'video/mp4'
    '.webm'  = 'video/webm'
    '.mp3'   = 'audio/mpeg'
    '.wav'   = 'audio/wav'
    '.pdf'   = 'application/pdf'
}

Write-Host ''
Write-Host '  Whiteboard app server is running.'
Write-Host "  App: http://127.0.0.1:$Port/manager.html"
Write-Host ''
Write-Host '  Keep this window open while using the board.'
Write-Host '  Close it to stop the server.'
Write-Host ''

function Get-ContentType([string]$path) {
    $ext = [System.IO.Path]::GetExtension($path).ToLowerInvariant()
    if ($mime.ContainsKey($ext)) { return $mime[$ext] }
    return 'application/octet-stream'
}

function Write-JsonResponse($stream, [string]$statusText, $value, [bool]$isHead, [string]$connection) {
    $json = $value | ConvertTo-Json -Depth 8 -Compress
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    Write-Response $stream $statusText 'application/json; charset=utf-8' $bytes $isHead '' 'no-store, max-age=0' $connection
}

function Get-AppVersionInfo {
    $version = '0.0.0'
    $build = 0
    $pkgPath = Join-Path $root 'package.json'
    if (Test-Path -LiteralPath $pkgPath -PathType Leaf) {
        try {
            $pkg = [System.IO.File]::ReadAllText($pkgPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
            if ($pkg.version) { $version = [string]$pkg.version }
            if ($null -ne $pkg.mirvellaBuild) {
                [int]$parsed = 0
                if ([int]::TryParse([string]$pkg.mirvellaBuild, [ref]$parsed) -and $parsed -gt 0) {
                    $build = $parsed
                }
            }
        } catch { }
    }
    return [ordered]@{
        version = $version
        build = $build
        installed = -not [string]::IsNullOrWhiteSpace($installDir)
    }
}

function Write-Response($stream, [string]$statusText, [string]$contentType, [byte[]]$body, [bool]$isHead, [string]$extraHeaders = '', [string]$cacheControl = 'no-store, max-age=0', [string]$connection = 'close') {
    $headers = "HTTP/1.1 $statusText`r`n" +
        "Content-Type: $contentType`r`n" +
        "Content-Length: $($body.Length)`r`n" +
        "Cache-Control: $cacheControl`r`n" +
        "Referrer-Policy: strict-origin-when-cross-origin`r`n" +
        "X-Content-Type-Options: nosniff`r`n" +
        $extraHeaders +
        "Connection: $connection`r`n`r`n"

    $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($headers)
    $stream.Write($headerBytes, 0, $headerBytes.Length)
    if (-not $isHead -and $body.Length -gt 0) {
        $stream.Write($body, 0, $body.Length)
    }
    $stream.Flush()
}

try {
    while ($true) {
        $client = $listener.AcceptTcpClient()
        try {
            $client.ReceiveTimeout = 5000
            $client.SendTimeout = 5000

            $stream = $client.GetStream()
            $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 1024, $true)

            # Keep-alive: в одному TCP-з'єднанні оброблюємо запити доти, доки
            # клієнт не закрив з'єднання, не стався таймаут чи помилка.
            # Сервер однопотічний, тому не чекаємо наступний запит довго:
            # якщо в черзі вже є інше з'єднання або клієнт не надіслав запит
            # за коротке вікно — закриваємо це (HTTP/1.1 це дозволяє).
            $served = 0
            while ($true) {
                if ($served -gt 0) {
                    $waitUntil = [System.Environment]::TickCount + 50
                    while (-not $stream.DataAvailable -and -not $listener.Pending() -and
                        [System.Environment]::TickCount -lt $waitUntil) {
                        Start-Sleep -Milliseconds 2
                    }
                    if (-not $stream.DataAvailable) { break }
                }
                $requestLine = $reader.ReadLine()
                if ([string]::IsNullOrWhiteSpace($requestLine)) {
                    # $null/порожній рядок на початку запиту — клієнт закрив
                    # з'єднання: виходимо з внутрішнього циклу.
                    break
                }

                # Заголовки запиту збираємо в hashtable (ім'я — в нижньому
                # регістрі, значення — Trim()): потрібні If-None-Match (304),
                # Content-Length (тіло запиту) і Connection (keep-alive).
                $requestHeaders = @{}
                $line = $null
                do {
                    $line = $reader.ReadLine()
                    if ($null -ne $line -and $line -ne '') {
                        $colon = $line.IndexOf(':')
                        if ($colon -gt 0) {
                            $headerName = $line.Substring(0, $colon).Trim().ToLowerInvariant()
                            $requestHeaders[$headerName] = $line.Substring($colon + 1).Trim()
                        }
                    }
                } while ($null -ne $line -and $line -ne '')

                $parts = $requestLine -split ' '
                if ($parts.Length -lt 2) { break }
                $served++

                $method = $parts[0].ToUpperInvariant()
                $target = $parts[1]
                $isHead = $method -eq 'HEAD'

                # HTTP/1.1 за замовчуванням тримає з'єднання відкритим; HTTP/1.0
                # і явний «Connection: close» клієнта — закриваємо після відповіді.
                $httpVersion = 'HTTP/1.0'
                if ($requestLine -match 'HTTP/(\d\.\d)\s*$') { $httpVersion = 'HTTP/' + $Matches[1] }
                $keepAlive = ($httpVersion -eq 'HTTP/1.1')
                if ($keepAlive -and $requestHeaders.ContainsKey('connection') -and
                    $requestHeaders['connection'] -match 'close') {
                    $keepAlive = $false
                }
                $connectionHeader = 'close'
                if ($keepAlive) { $connectionHeader = 'keep-alive' }

                # Тіло запиту (POST): читаємо рівно стільки байтів, щоб поток
                # стояв на початку наступного запиту. Читаємо через той самий
                # StreamReader: у його буфері може вже бути частина тіла (або
                # навіть наступний запит), тож читання через $stream пропустило
                # б ці байти. ASCII-декодування порозрядно, тому кількість
                # символів дорівнює кількості байтів.
                $requestBody = ''
                if ($requestHeaders.ContainsKey('content-length')) {
                    [int]$contentLength = 0
                    if ([int]::TryParse($requestHeaders['content-length'], [ref]$contentLength) -and $contentLength -gt 0) {
                        [char[]]$bodyChars = [char[]]::new($contentLength)
                        $read = 0
                        while ($read -lt $contentLength) {
                            $got = $reader.Read($bodyChars, $read, $contentLength - $read)
                            if ($got -le 0) { break }
                            $read += $got
                        }
                        if ($read -gt 0) { $requestBody = -join $bodyChars }
                    }
                }

                $path = ($target -split '\?')[0]
                try { $path = [System.Uri]::UnescapeDataString($path) } catch { }

                # ---------- Обновления браузерной версии ----------
                if ($path -eq '/api/version') {
                    if ($method -ne 'GET' -and -not $isHead) {
                        Write-JsonResponse $stream '405 Method Not Allowed' ([ordered]@{ ok = $false; code = 'method' }) $isHead $connectionHeader
                    } else {
                        Write-JsonResponse $stream '200 OK' (Get-AppVersionInfo) $isHead $connectionHeader
                    }
                    if (-not $keepAlive) { break }
                    continue
                }

                if ($path -eq '/api/update/status') {
                    $updateStatus = [ordered]@{ phase = 'idle'; received = 0; total = 0; errorCode = ''; status = 0 }
                    try {
                        if (Test-Path -LiteralPath $script:UpdateStatusPath -PathType Leaf) {
                            $raw = [System.IO.File]::ReadAllText($script:UpdateStatusPath, [System.Text.Encoding]::UTF8)
                            if (-not [string]::IsNullOrWhiteSpace($raw)) {
                                $parsedStatus = $raw | ConvertFrom-Json
                                if ($null -ne $parsedStatus) { $updateStatus = $parsedStatus }
                            }
                        }
                    } catch { }
                    Write-JsonResponse $stream '200 OK' $updateStatus $isHead $connectionHeader
                    if (-not $keepAlive) { break }
                    continue
                }

                if ($path -eq '/api/update/start' -or $path -eq '/api/update/cancel') {
                    $origin = ''
                    if ($requestHeaders.ContainsKey('origin')) { $origin = $requestHeaders['origin'] }
                    $sameOrigin = ($origin -eq '') -or ($origin -eq "http://127.0.0.1:$Port") -or ($origin -eq "http://localhost:$Port")
                    if ($method -ne 'POST') {
                        Write-JsonResponse $stream '405 Method Not Allowed' ([ordered]@{ ok = $false; code = 'method' }) $isHead $connectionHeader
                    } elseif (-not $sameOrigin) {
                        Write-JsonResponse $stream '403 Forbidden' ([ordered]@{ ok = $false; code = 'forbidden' }) $isHead $connectionHeader
                    } elseif ($path -eq '/api/update/cancel') {
                        try {
                            if (Test-Path -LiteralPath $script:UpdateStatusPath -PathType Leaf) {
                                New-Item -ItemType Directory -Force -Path $script:UpdatesDir | Out-Null
                                [System.IO.File]::WriteAllText($script:UpdateCancelPath, '1', [System.Text.Encoding]::ASCII)
                            }
                        } catch { }
                        Write-JsonResponse $stream '200 OK' ([ordered]@{ ok = $true }) $isHead $connectionHeader
                    } else {
                        $startResult = [ordered]@{ ok = $false; code = 'unknown' }
                        $httpStatus = '200 OK'
                        try {
                            if ([string]::IsNullOrWhiteSpace($installDir)) {
                                $startResult = [ordered]@{ ok = $false; code = 'unsupported' }
                            } else {
                                $request = $null
                                try { $request = $requestBody | ConvertFrom-Json } catch { $request = $null }
                                $assetName = ''
                                $assetUrl = ''
                                $version = ''
                                [int64]$size = 0
                                if ($null -ne $request) {
                                    $assetName = [string]$request.assetName
                                    $assetUrl = [string]$request.assetUrl
                                    if ($null -ne $request.version) { $version = [string]$request.version }
                                    [void][int64]::TryParse([string]$request.size, [ref]$size)
                                }
                                $nameOk = $assetName -match '^Mirvella-Setup-\d+(?:\.\d+)*\.exe$'
                                $urlPrefix = 'https://github.com/DamaskkCode/mirvella/releases/download/'
                                $urlOk = $assetUrl.StartsWith($urlPrefix, [System.StringComparison]::OrdinalIgnoreCase) -and
                                    $assetUrl.EndsWith('/' + $assetName, [System.StringComparison]::OrdinalIgnoreCase)
                                if (-not $nameOk -or -not $urlOk) {
                                    $startResult = [ordered]@{ ok = $false; code = 'invalid' }
                                } else {
                                    $busy = $false
                                    try {
                                        if (Test-Path -LiteralPath $script:UpdateStatusPath -PathType Leaf) {
                                            $cur = ([System.IO.File]::ReadAllText($script:UpdateStatusPath, [System.Text.Encoding]::UTF8)) | ConvertFrom-Json
                                            if ($cur -and ($cur.phase -eq 'downloading' -or $cur.phase -eq 'installing')) {
                                                $age = [DateTime]::UtcNow - [System.IO.File]::GetLastWriteTimeUtc($script:UpdateStatusPath)
                                                if ($age.TotalSeconds -lt 120) { $busy = $true }
                                            }
                                        }
                                    } catch { }
                                    if ($busy) {
                                        $startResult = [ordered]@{ ok = $false; code = 'busy' }
                                    } else {
                                        $helperSource = Join-Path $root 'update-helper.ps1'
                                        if (-not (Test-Path -LiteralPath $helperSource -PathType Leaf)) {
                                            $startResult = [ordered]@{ ok = $false; code = 'unsupported' }
                                        } else {
                                            New-Item -ItemType Directory -Force -Path $script:UpdatesDir | Out-Null
                                            if (Test-Path -LiteralPath $script:UpdateCancelPath) {
                                                Remove-Item -LiteralPath $script:UpdateCancelPath -Force -ErrorAction SilentlyContinue
                                            }
                                            $enc = New-Object System.Text.UTF8Encoding($false)
                                            $initial = [ordered]@{
                                                phase = 'downloading'; received = 0; total = $size; errorCode = ''; status = 0
                                                version = $version; assetName = $assetName; stamp = 0
                                                updatedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
                                            }
                                            [System.IO.File]::WriteAllText($script:UpdateStatusPath, ($initial | ConvertTo-Json -Depth 6 -Compress), $enc)
                                            $config = [ordered]@{
                                                assetName = $assetName; assetUrl = $assetUrl; size = $size; version = $version
                                                installDir = $installDir; appRoot = $root; serverPid = $PID
                                                updatesDir = $script:UpdatesDir; statusPath = $script:UpdateStatusPath; cancelPath = $script:UpdateCancelPath
                                            }
                                            [System.IO.File]::WriteAllText($script:UpdateRequestPath, ($config | ConvertTo-Json -Depth 6 -Compress), $enc)
                                            $helperTemp = Join-Path ([System.IO.Path]::GetTempPath()) 'mirvella-update-helper.ps1'
                                            Copy-Item -LiteralPath $helperSource -Destination $helperTemp -Force
                                            $psArgs = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $helperTemp + '" -ConfigPath "' + $script:UpdateRequestPath + '"'
                                            Start-Process -FilePath 'powershell.exe' -ArgumentList $psArgs -WindowStyle Hidden | Out-Null
                                            $startResult = [ordered]@{ ok = $true }
                                        }
                                    }
                                }
                            }
                        } catch {
                            $startResult = [ordered]@{ ok = $false; code = 'unknown'; message = [string]$_.Exception.Message }
                            $httpStatus = '500 Internal Server Error'
                        }
                        Write-JsonResponse $stream $httpStatus $startResult $isHead $connectionHeader
                    }
                    if (-not $keepAlive) { break }
                    continue
                }

                if ($path -eq '/health') {
                    $body = [System.Text.Encoding]::UTF8.GetBytes('ok')
                    Write-Response $stream '200 OK' 'text/plain; charset=utf-8' $body $isHead -connection $connectionHeader
                    if (-not $keepAlive) { break }
                    continue
                }

                $relative = $path.TrimStart('/')
                if ([string]::IsNullOrWhiteSpace($relative)) { $relative = 'manager.html' }

                $full = [System.IO.Path]::GetFullPath((Join-Path $root $relative))
                $rootWithSlash = $root.TrimEnd('\') + '\'
                if (-not $full.StartsWith($rootWithSlash, [System.StringComparison]::OrdinalIgnoreCase)) {
                    $body = [System.Text.Encoding]::UTF8.GetBytes('Forbidden')
                    Write-Response $stream '403 Forbidden' 'text/plain; charset=utf-8' $body $isHead -connection $connectionHeader
                    if (-not $keepAlive) { break }
                    continue
                }

                if ((Test-Path -LiteralPath $full -PathType Container)) {
                    $full = Join-Path $full 'index.html'
                }
                if (-not (Test-Path -LiteralPath $full -PathType Leaf) -and
                    [string]::IsNullOrEmpty([System.IO.Path]::GetExtension($full))) {
                    $full = "$full.html"
                }

                if (-not (Test-Path -LiteralPath $full -PathType Leaf)) {
                    $body = [System.Text.Encoding]::UTF8.GetBytes('Not found')
                    Write-Response $stream '404 Not Found' 'text/plain; charset=utf-8' $body $isHead -connection $connectionHeader
                    if (-not $keepAlive) { break }
                    continue
                }

                $fileInfo = [System.IO.FileInfo]::new($full)
                $etag = '"{0}-{1}"' -f $fileInfo.LastWriteTimeUtc.Ticks, $fileInfo.Length

                # GET/HEAD з If-None-Match, що збігається з поточним ETag,
                # отримує 304 без тіла: байти файла при цьому не читаються.
                # Значення може прийти списком через кому — порівнюємо кожне
                # після Trim.
                $etagMatch = $false
                if (($method -eq 'GET' -or $isHead) -and $requestHeaders.ContainsKey('if-none-match')) {
                    foreach ($candidate in ($requestHeaders['if-none-match'] -split ',')) {
                        if ($candidate.Trim() -ceq $etag) { $etagMatch = $true; break }
                    }
                }

                if ($etagMatch) {
                    Write-Response $stream '304 Not Modified' (Get-ContentType $full) ([byte[]]@()) $isHead "ETag: $etag`r`n" 'no-cache' -connection $connectionHeader
                    if (-not $keepAlive) { break }
                    continue
                }

                $bytes = [System.IO.File]::ReadAllBytes($full)
                Write-Response $stream '200 OK' (Get-ContentType $full) $bytes $isHead "ETag: $etag`r`n" 'no-cache' -connection $connectionHeader
                if (-not $keepAlive) { break }
            }
        }
        catch {
            # Один обірваний запит чи таймаут не має зупиняти сервер:
            # з'єднання закрито, слухач приймає наступне.
        }
        finally {
            if ($null -ne $client) { $client.Close() }
        }
    }
}
finally {
    if ($null -ne $listener) { $listener.Stop() }
}
