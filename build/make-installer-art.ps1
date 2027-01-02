# Генерация баннеров установщика NSIS Mirvella (BMP 24 бит, без прозрачности).
# Бумага #F6F1E7 + плоский знак жжёной охрой #B55A1B из build\brand\mark.svg.
# Запуск: powershell -ExecutionPolicy Bypass -File build\make-installer-art.ps1

Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'

$outDir = $PSScriptRoot
$paper = [System.Drawing.Color]::FromArgb(246, 241, 231)   # #F6F1E7
$ochre = [System.Drawing.Color]::FromArgb(181, 90, 27)     # #B55A1B

$markPoints = @(
    @(83, 0), @(0, 314), @(18, 314), @(65, 284), @(122, 66), @(249, 232),
    @(378, 66), @(441, 314), @(500, 314), @(417, 0), @(353, 0), @(278, 103),
    @(277, 140), @(251, 171), @(222, 140), @(222, 103), @(147, 0)
)

function New-Banner {
    param([int]$Width, [int]$Height, [double]$MarkWidth, [double]$CenterX, [double]$CenterY, [double]$RuleGap)
    $bmp = New-Object System.Drawing.Bitmap $Width, $Height, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.Clear($paper)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

    $markHeight = $MarkWidth * 314.0 / 500.0
    $scale = $MarkWidth / 500.0
    $left = $CenterX - $MarkWidth / 2.0
    $top = $CenterY - $markHeight / 2.0
    $pts = New-Object 'System.Drawing.PointF[]' $markPoints.Count
    for ($i = 0; $i -lt $markPoints.Count; $i++) {
        $pts[$i] = New-Object System.Drawing.PointF ([single]($left + $markPoints[$i][0] * $scale)), ([single]($top + $markPoints[$i][1] * $scale))
    }
    $brush = New-Object System.Drawing.SolidBrush $ochre
    $g.FillPolygon($brush, $pts)
    $brush.Dispose()

    if ($RuleGap -gt 0) {
        $pen = New-Object System.Drawing.Pen $ochre, 2
        $y = [single]($top + $markHeight + $RuleGap)
        $g.DrawLine($pen, [single]($CenterX - $MarkWidth * 0.28), $y, [single]($CenterX + $MarkWidth * 0.28), $y)
        $pen.Dispose()
    }
    $g.Dispose()
    return $bmp
}

$sidebar = New-Banner -Width 164 -Height 314 -MarkWidth 92 -CenterX 82 -CenterY 128 -RuleGap 22
$sidebar.Save((Join-Path $outDir 'installerSidebar.bmp'), [System.Drawing.Imaging.ImageFormat]::Bmp)
$sidebar.Dispose()

$header = New-Banner -Width 150 -Height 57 -MarkWidth 62 -CenterX 34 -CenterY 28.5 -RuleGap 0
$header.Save((Join-Path $outDir 'installerHeader.bmp'), [System.Drawing.Imaging.ImageFormat]::Bmp)
$header.Dispose()

Write-Output 'installer art: installerSidebar.bmp (164x314), installerHeader.bmp (150x57)'
