param(
    [int]$Port = 47831
)

$ErrorActionPreference = 'Stop'

$playerPath = Join-Path $PSScriptRoot 'yt-player.html'
if (-not (Test-Path -LiteralPath $playerPath)) {
    Write-Host 'yt-player.html was not found next to server.ps1.'
    Start-Sleep -Seconds 5
    exit 1
}

$playerBytes = [System.IO.File]::ReadAllBytes($playerPath)

# 1x1 transparent PNG used for the availability probe from file:// pages.
$pingBytes = [Convert]::FromBase64String(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
)

$listener = $null
try {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
    $listener.Start()
}
catch {
    try {
        $probe = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 2
        if ($probe.StatusCode -eq 200 -and $probe.Content.Trim() -eq 'ok') {
            Write-Host "Video server is already running on port $Port."
            Start-Sleep -Seconds 2
            exit 0
        }
    }
    catch { }

    Write-Host "Cannot start the video server on port $Port."
    Write-Host $_.Exception.Message
    Start-Sleep -Seconds 5
    exit 1
}

try {
    $Host.UI.RawUI.WindowTitle = "Whiteboard video server (port $Port)"
}
catch { }

Write-Host ''
Write-Host '  Whiteboard video server is running.'
Write-Host "  YouTube player: http://127.0.0.1:$Port/yt-player.html"
Write-Host ''
Write-Host '  Keep this window open while using YouTube videos on the board.'
Write-Host '  Close it to stop the server.'
Write-Host ''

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

            $line = $null
            do {
                $line = $reader.ReadLine()
            } while ($null -ne $line -and $line -ne '')

            $parts = $requestLine -split ' '
            if ($parts.Length -lt 2) { continue }

            $method = $parts[0].ToUpperInvariant()
            $target = $parts[1]
            $path = ($target -split '\?')[0]
            try { $path = [System.Uri]::UnescapeDataString($path) } catch { }

            $status = 200
            $statusText = 'OK'
            $contentType = 'text/plain; charset=utf-8'
            $body = [System.Text.Encoding]::UTF8.GetBytes('not found')

            if ($path -eq '/health') {
                $body = [System.Text.Encoding]::UTF8.GetBytes('ok')
            }
            elseif ($path -eq '/ping.png') {
                $contentType = 'image/png'
                $body = $pingBytes
            }
            elseif ($path -eq '/yt-player.html' -or $path -eq '/') {
                $contentType = 'text/html; charset=utf-8'
                $body = $playerBytes
            }
            else {
                $status = 404
                $statusText = 'Not Found'
                $body = [System.Text.Encoding]::UTF8.GetBytes('Not found')
            }

            $headers = "HTTP/1.1 $status $statusText`r`n" +
                "Content-Type: $contentType`r`n" +
                "Content-Length: $($body.Length)`r`n" +
                "Cache-Control: no-store, max-age=0`r`n" +
                "Referrer-Policy: strict-origin-when-cross-origin`r`n" +
                "Access-Control-Allow-Origin: *`r`n" +
                "X-Content-Type-Options: nosniff`r`n" +
                "Connection: close`r`n`r`n"

            $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($headers)
            $stream.Write($headerBytes, 0, $headerBytes.Length)
            if ($method -ne 'HEAD' -and $body.Length -gt 0) {
                $stream.Write($body, 0, $body.Length)
            }
            $stream.Flush()
        }
        catch {
            # One broken connection must not stop the server.
        }
        finally {
            if ($null -ne $client) { $client.Close() }
        }
    }
}
finally {
    if ($null -ne $listener) { $listener.Stop() }
}
