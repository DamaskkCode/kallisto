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

function Write-Response($stream, [string]$statusText, [string]$contentType, [byte[]]$body, [bool]$isHead, [string]$extraHeaders = '') {
    $headers = "HTTP/1.1 $statusText`r`n" +
        "Content-Type: $contentType`r`n" +
        "Content-Length: $($body.Length)`r`n" +
        "Cache-Control: no-store, max-age=0`r`n" +
        "Referrer-Policy: strict-origin-when-cross-origin`r`n" +
        "X-Content-Type-Options: nosniff`r`n" +
        $extraHeaders +
        "Connection: close`r`n`r`n"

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
            $requestLine = $reader.ReadLine()
            if ([string]::IsNullOrWhiteSpace($requestLine)) { continue }

            # Заголовки читаем до пустой строки и больше не трогаем:
            # Range-запросы приложению не нужны.
            $line = $null
            do {
                $line = $reader.ReadLine()
            } while ($null -ne $line -and $line -ne '')

            $parts = $requestLine -split ' '
            if ($parts.Length -lt 2) { continue }

            $method = $parts[0].ToUpperInvariant()
            $target = $parts[1]
            $isHead = $method -eq 'HEAD'

            $path = ($target -split '\?')[0]
            try { $path = [System.Uri]::UnescapeDataString($path) } catch { }

            if ($path -eq '/health') {
                $body = [System.Text.Encoding]::UTF8.GetBytes('ok')
                Write-Response $stream '200 OK' 'text/plain; charset=utf-8' $body $isHead
                continue
            }

            $relative = $path.TrimStart('/')
            if ([string]::IsNullOrWhiteSpace($relative)) { $relative = 'manager.html' }

            $full = [System.IO.Path]::GetFullPath((Join-Path $root $relative))
            $rootWithSlash = $root.TrimEnd('\') + '\'
            if (-not $full.StartsWith($rootWithSlash, [System.StringComparison]::OrdinalIgnoreCase)) {
                $body = [System.Text.Encoding]::UTF8.GetBytes('Forbidden')
                Write-Response $stream '403 Forbidden' 'text/plain; charset=utf-8' $body $isHead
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
                Write-Response $stream '404 Not Found' 'text/plain; charset=utf-8' $body $isHead
                continue
            }

            $bytes = [System.IO.File]::ReadAllBytes($full)
            Write-Response $stream '200 OK' (Get-ContentType $full) $bytes $isHead
        }
        catch {
            # Один оборванный запрос не должен останавливать сервер.
        }
        finally {
            if ($null -ne $client) { $client.Close() }
        }
    }
}
finally {
    if ($null -ne $listener) { $listener.Stop() }
}
