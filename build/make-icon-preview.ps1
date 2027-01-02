# Preview of the 16 px and 32 px Mirvella icon on dark and light taskbar panels.
# Run: powershell -ExecutionPolicy Bypass -File build\make-icon-preview.ps1

Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$srcPath = Join-Path $root 'build\icon-256.png'
$outDir = Join-Path $root 'verification\brand'
$src = [System.Drawing.Image]::FromFile($srcPath)

$specs = @(
    @('dark', 31, 29, 25),
    @('light', 246, 241, 231)
)
foreach ($spec in $specs) {
    $name = $spec[0]
    $bmp = New-Object System.Drawing.Bitmap 160, 64, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.Clear([System.Drawing.Color]::FromArgb([int]$spec[1], [int]$spec[2], [int]$spec[3]))
    $small = New-Object System.Drawing.Bitmap $src, 16, 16
    $g.DrawImage($small, 24, 24)
    $small.Dispose()
    $big = New-Object System.Drawing.Bitmap $src, 32, 32
    $g.DrawImage($big, 88, 16)
    $big.Dispose()
    $g.Dispose()
    $bmp.Save((Join-Path $outDir "icon-16-$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
}
$src.Dispose()
Write-Output "icon previews written to $outDir"
