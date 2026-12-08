# shrink-image.ps1 : saves an image again as a JPEG that is small enough to send.
#
# Used by images.mjs for a picture over 3 MB, or one whose width plus height is over 10,000.
# It reads one file and writes one file. It prints "OK <bytes> <width>x<height>" when it worked.
param(
  [Parameter(Mandatory = $true)][string]$In,
  [Parameter(Mandatory = $true)][string]$Out,
  [int]$MaxBytes = 3145728,
  [int]$MaxSideSum = 10000
)
$ErrorActionPreference = "Stop"
try {
  Add-Type -AssemblyName System.Drawing
  $source = [System.Drawing.Image]::FromFile((Resolve-Path -LiteralPath $In).Path)
  try {
    $scale = [Math]::Min(1.0, $MaxSideSum / [double]($source.Width + $source.Height))
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" } | Select-Object -First 1
    for ($round = 0; $round -lt 8; $round++) {
      $w = [Math]::Max(1, [int][Math]::Floor($source.Width * $scale))
      $h = [Math]::Max(1, [int][Math]::Floor($source.Height * $scale))
      $canvas = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
      try {
        $g = [System.Drawing.Graphics]::FromImage($canvas)
        try {
          # A see-through PNG gets a white ground, because a JPEG has no transparency.
          $g.Clear([System.Drawing.Color]::White)
          $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
          $g.DrawImage($source, 0, 0, $w, $h)
        } finally { $g.Dispose() }
        foreach ($quality in 85, 75, 65, 55) {
          $settings = New-Object System.Drawing.Imaging.EncoderParameters(1)
          $settings.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$quality)
          $stream = New-Object System.IO.MemoryStream
          try {
            $canvas.Save($stream, $codec, $settings)
            if ($stream.Length -le $MaxBytes) {
              [System.IO.File]::WriteAllBytes($Out, $stream.ToArray())
              Write-Output "OK $($stream.Length) ${w}x${h}"
              exit 0
            }
          } finally { $stream.Dispose() }
        }
      } finally { $canvas.Dispose() }
      $scale = $scale * 0.75
    }
    Write-Output "FAILED still too large"
    exit 1
  } finally { $source.Dispose() }
} catch {
  Write-Output "FAILED $($_.Exception.Message)"
  exit 1
}
