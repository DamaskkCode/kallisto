# Mirvella social preview 1280x640: paper background, flat mark, slogan and a real board screenshot.
# No gradients, no 3D renders. Run:
#   powershell -ExecutionPolicy Bypass -File build\make-social-preview.ps1

Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$outPath = Join-Path $root 'docs\screenshots\social-preview.jpg'
$shotPath = Join-Path $root 'docs\screenshots\shot_board_dark.png'

$paper = [System.Drawing.Color]::FromArgb(246, 241, 231)   # #F6F1E7
$ink = [System.Drawing.Color]::FromArgb(29, 27, 24)        # #1D1B18
$muted = [System.Drawing.Color]::FromArgb(107, 100, 88)    # #6B6458
$line = [System.Drawing.Color]::FromArgb(220, 211, 196)    # #DCD3C4
$ochre = [System.Drawing.Color]::FromArgb(181, 90, 27)     # #B55A1B

$markPoints = @(
    @(83, 0), @(0, 314), @(18, 314), @(65, 284), @(122, 66), @(249, 232),
    @(378, 66), @(441, 314), @(500, 314), @(417, 0), @(353, 0), @(278, 103),
    @(277, 140), @(251, 171), @(222, 140), @(222, 103), @(147, 0)
)

$bmp = New-Object System.Drawing.Bitmap 1280, 640, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$g.Clear($paper)

$markW = 120.0
$scale = $markW / 500.0
$pts = New-Object 'System.Drawing.PointF[]' $markPoints.Count
for ($i = 0; $i -lt $markPoints.Count; $i++) {
    $pts[$i] = New-Object System.Drawing.PointF ([single](64 + $markPoints[$i][0] * $scale)), ([single](92 + $markPoints[$i][1] * $scale))
}
$markBrush = New-Object System.Drawing.SolidBrush $ochre
$g.FillPolygon($markBrush, $pts)
$markBrush.Dispose()

$nameFont = New-Object System.Drawing.Font 'Segoe UI', 64, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
$sloganFont = New-Object System.Drawing.Font 'Segoe UI', 25, ([System.Drawing.FontStyle]::Regular), ([System.Drawing.GraphicsUnit]::Pixel)
$metaFont = New-Object System.Drawing.Font 'Segoe UI', 19, ([System.Drawing.FontStyle]::Regular), ([System.Drawing.GraphicsUnit]::Pixel)
$inkBrush = New-Object System.Drawing.SolidBrush $ink
$mutedBrush = New-Object System.Drawing.SolidBrush $muted

$g.DrawString('Mirvella', $nameFont, $inkBrush, 62, 205)
$g.DrawString('A notebook, a canvas and', $sloganFont, $inkBrush, 64, 305)
$g.DrawString('a blackboard in one window.', $sloganFont, $inkBrush, 64, 339)
$g.DrawString('Your files stay on your PC.', $metaFont, $mutedBrush, 64, 405)
$g.DrawString('Windows / Apache-2.0', $metaFont, $mutedBrush, 64, 437)

$shot = [System.Drawing.Image]::FromFile($shotPath)
$x = 520; $y = 96; $w = 696; $h = 435
$borderPen = New-Object System.Drawing.Pen $line, 1
$g.DrawRectangle($borderPen, $x - 1, $y - 1, $w + 1, $h + 1)
$g.DrawImage($shot, (New-Object System.Drawing.Rectangle $x, $y, $w, $h))
$borderPen.Dispose()
$shot.Dispose()

$g.Dispose()
$bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Jpeg)
$bmp.Dispose()
$nameFont.Dispose(); $sloganFont.Dispose(); $metaFont.Dispose()
$inkBrush.Dispose(); $mutedBrush.Dispose()
Write-Output "social preview: $outPath"
