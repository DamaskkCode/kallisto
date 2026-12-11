# Генерация иконки приложения Kallisto (512×512 PNG).
# Рисуется средствами System.Drawing, чтобы не тянуть графические редакторы.
# Запуск: powershell -ExecutionPolicy Bypass -File build\make-icon.ps1

Add-Type -AssemblyName System.Drawing

$ErrorActionPreference = 'Stop'
$outDir = Join-Path $PSScriptRoot ''
$outPath = Join-Path $outDir 'icon.png'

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

$size = 512
$bitmap = New-Object System.Drawing.Bitmap $size, $size
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAlias

# Фон — скруглённый квадрат с вертикальным градиентом.
$background = New-RoundedPath 0 0 $size $size 108
$graphics.SetClip($background)
$gradient = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
    (New-Object System.Drawing.Rectangle 0, 0, $size, $size),
    [System.Drawing.Color]::FromArgb(34, 48, 78),
    [System.Drawing.Color]::FromArgb(10, 15, 27),
    [single]60
)
$graphics.FillRectangle($gradient, 0, 0, $size, $size)
$graphics.ResetClip()

# Лист бумаги, повёрнутый на -7 градусов.
$graphics.TranslateTransform(256, 256)
$graphics.RotateTransform([single]-7)
$graphics.TranslateTransform(-256, -256)

$sheet = New-Object System.Drawing.Rectangle 108, 74, 296, 364
$sheetBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(248, 250, 253))
$graphics.FillRectangle($sheetBrush, $sheet)

# Тонкая рамка листа (рисуется в повёрнутой системе координат).
$edgePen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(24, 36, 58), [single]4)
$graphics.DrawRectangle($edgePen, $sheet)

# Сетка на листе.
$gridPen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(34, 48, 74), [single]1.2)
for ($x = 128; $x -lt 404; $x += 40) { $graphics.DrawLine($gridPen, $x, 74, $x, 438) }
for ($y = 106; $y -lt 438; $y += 40) { $graphics.DrawLine($gridPen, 108, $y, 404, $y) }

# Кривая функции.
$curve = New-Object System.Drawing.Drawing2D.GraphicsPath
$curve.StartFigure()
$curve.AddBezier(132, 392, 196, 150, 268, 128, 380, 250)
$curvePen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(56, 214, 184), [single]11)
$curvePen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
$curvePen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
$curvePen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
$graphics.DrawPath($curvePen, $curve)

# Точка на кривой.
$dot = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 190, 92))
$graphics.FillEllipse($dot, 356, 226, 24, 24)

$graphics.ResetTransform()

# Тонкая рамка листа.
$edgePen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(26, 38, 62), [single]3)
$graphics.DrawRectangle($edgePen, $sheet)

$bitmap.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)
$bitmap.Dispose()
$graphics.Dispose()

Write-Output "icon: $outPath"
