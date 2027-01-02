# Генерация иконки приложения Mirvella (PNG 512/256 + многоканный ICO 16..256).
# Знак — плоский «росчерк-М» из build\brand\mark.svg (единый контур, без градиентов,
# теней и текста); фон — однотонный скруглённый квадрат цвета обожжённой охры.
# Запуск: powershell -ExecutionPolicy Bypass -File build\make-icon.ps1

Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'

$outDir = $PSScriptRoot
$tileColor = [System.Drawing.Color]::FromArgb(181, 90, 27)      # #B55A1B — accent
$markColor = [System.Drawing.Color]::FromArgb(255, 253, 248)    # #FFFDF8 — paper
$cornerRadius = 108.0

# Контур знака в системе 500x314 (совпадает с build\brand\mark.svg).
$markPoints = @(
    @(83, 0), @(0, 314), @(18, 314), @(65, 284), @(122, 66), @(249, 232),
    @(378, 66), @(441, 314), @(500, 314), @(417, 0), @(353, 0), @(278, 103),
    @(277, 140), @(251, 171), @(222, 140), @(222, 103), @(147, 0)
)

function New-RoundedPath {
    param([float]$X, [float]$Y, [float]$W, [float]$H, [float]$R)
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $R * 2
    $path.AddArc($X, $Y, $d, $d, 180, 90)
    $path.AddArc($X + $W - $d, $Y, $d, $d, 270, 90)
    $path.AddArc($X + $W - $d, $Y + $H - $d, $d, $d, 0, 90)
    $path.AddArc($X, $Y + $H - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

# Иконка рисуется с утолщением контура: на 16 px штрих знака остаётся ~2 px.
function New-IconBitmap {
    param([int]$Size, [double]$Embolden = 18.0, [double]$FillRatio = 0.70)
    $bitmap = New-Object System.Drawing.Bitmap $Size, $Size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.Clear([System.Drawing.Color]::Transparent)
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $graphics.ScaleTransform([single]$Size / 512.0, [single]$Size / 512.0)

    $tile = New-RoundedPath 0 0 512 512 $cornerRadius
    $tileBrush = New-Object System.Drawing.SolidBrush $tileColor
    $graphics.FillPath($tileBrush, $tile)
    $tileBrush.Dispose()
    $tile.Dispose()

    # Границы знака с учётом утолщения контура.
    $minX = 9999.0; $maxX = -9999.0; $minY = 9999.0; $maxY = -9999.0
    foreach ($p in $markPoints) {
        if ($p[0] -lt $minX) { $minX = $p[0] }
        if ($p[0] -gt $maxX) { $maxX = $p[0] }
        if ($p[1] -lt $minY) { $minY = $p[1] }
        if ($p[1] -gt $maxY) { $maxY = $p[1] }
    }
    $minX -= $Embolden; $maxX += $Embolden; $minY -= $Embolden; $maxY += $Embolden
    $w = $maxX - $minX
    $h = $maxY - $minY
    $targetW = 512.0 * $FillRatio
    $scale = $targetW / $w
    if ($h * $scale -gt 512.0 * $FillRatio) { $scale = (512.0 * $FillRatio) / $h }
    $offsetX = (512.0 - $w * $scale) / 2.0 - $minX * $scale
    $offsetY = (512.0 - $h * $scale) / 2.0 - $minY * $scale

    $graphics.TranslateTransform([single]$offsetX, [single]$offsetY)
    $graphics.ScaleTransform([single]$scale, [single]$scale)

    $pts = New-Object 'System.Drawing.PointF[]' $markPoints.Count
    for ($i = 0; $i -lt $markPoints.Count; $i++) {
        $pts[$i] = New-Object System.Drawing.PointF ([single]$markPoints[$i][0]), ([single]$markPoints[$i][1])
    }
    $markBrush = New-Object System.Drawing.SolidBrush $markColor
    $graphics.FillPolygon($markBrush, $pts)
    if ($Embolden -gt 0) {
        $pen = New-Object System.Drawing.Pen $markColor, ([single]($Embolden * 2.0))
        $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Miter
        $pen.MiterLimit = 8
        $graphics.DrawPolygon($pen, $pts)
        $pen.Dispose()
    }
    $markBrush.Dispose()
    $graphics.Dispose()
    return $bitmap
}

function Write-Png {
    param([System.Drawing.Bitmap]$Bitmap, [string]$Path)
    $Bitmap.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
}

# Основные PNG.
foreach ($spec in @(@(512, 'icon.png'), @(256, 'icon-256.png'))) {
    $bmp = New-IconBitmap -Size $spec[0]
    Write-Png $bmp (Join-Path $outDir $spec[1])
    $bmp.Dispose()
}

# Многоканный ICO: PNG-кадры 16, 20, 24, 32, 48, 64, 128, 256.
$sizes = @(16, 20, 24, 32, 48, 64, 128, 256)
$frames = @()
foreach ($size in $sizes) {
    $bmp = New-IconBitmap -Size $size
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $frames += ,@($size, $ms.ToArray())
    $ms.Dispose()
    $bmp.Dispose()
}

$icoPath = Join-Path $outDir 'icon.ico'
$fs = [System.IO.File]::Create($icoPath)
$bw = New-Object System.IO.BinaryWriter $fs
$bw.Write([uint16]0)
$bw.Write([uint16]1)
$bw.Write([uint16]$frames.Count)
$offset = 6 + 16 * $frames.Count
foreach ($frame in $frames) {
    $size = $frame[0]
    $data = $frame[1]
    $bw.Write([byte]($(if ($size -ge 256) { 0 } else { $size })))
    $bw.Write([byte]($(if ($size -ge 256) { 0 } else { $size })))
    $bw.Write([byte]0)
    $bw.Write([byte]0)
    $bw.Write([uint16]1)
    $bw.Write([uint16]32)
    $bw.Write([uint32]$data.Length)
    $bw.Write([uint32]$offset)
    $offset += $data.Length
}
foreach ($frame in $frames) {
    $bw.Write([byte[]]$frame[1])
}
$bw.Flush()
$bw.Dispose()
$fs.Dispose()

Write-Output "icon: $(Join-Path $outDir 'icon.png')"
Write-Output "icon: $(Join-Path $outDir 'icon.ico') ($($sizes -join ', '))"
