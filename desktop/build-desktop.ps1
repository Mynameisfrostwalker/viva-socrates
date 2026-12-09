param(
    [string]$Url = "",
    [switch]$CreateShortcut
)

$ErrorActionPreference = "Stop"

$DesktopDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$CsPath = Join-Path $DesktopDir "VivaSocrates.cs"
$ExePath = Join-Path $DesktopDir "VivaSocrates.exe"
$IcoPath = Join-Path $DesktopDir "viva-socrates.ico"
$ConfigPath = Join-Path $DesktopDir "viva-config.json"

# 1. Optional target URL config (points to Vercel deployment or custom host)
if (-not [string]::IsNullOrWhiteSpace($Url)) {
    @{ url = $Url.Trim() } | ConvertTo-Json | Set-Content -Path $ConfigPath -Encoding UTF8
    Write-Output "Saved desktop target URL to $ConfigPath -> $Url"
}

# 2. Generate crisp 64x64 Obsidian & Antique Brass ECG Seal .ico via System.Drawing
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap 64, 64
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.Clear([System.Drawing.Color]::FromArgb(255, 7, 8, 10))

$penFrame = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(200, 196, 154, 76), 2)
$g.DrawRectangle($penFrame, 4, 4, 56, 56)

$penRing = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(180, 226, 198, 135), 1.5)
$g.DrawEllipse($penRing, 14, 14, 36, 36)

$penEcg = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 214, 40, 57), 3)
$penEcg.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
$penEcg.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
$penEcg.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
$pts = @(
    (New-Object System.Drawing.PointF 9, 34),
    (New-Object System.Drawing.PointF 21, 34),
    (New-Object System.Drawing.PointF 25, 28),
    (New-Object System.Drawing.PointF 29, 43),
    (New-Object System.Drawing.PointF 34, 19),
    (New-Object System.Drawing.PointF 39, 39),
    (New-Object System.Drawing.PointF 43, 34),
    (New-Object System.Drawing.PointF 55, 34)
)
$g.DrawLines($penEcg, $pts)
$g.Dispose()

$msPng = New-Object System.IO.MemoryStream
$bmp.Save($msPng, [System.Drawing.Imaging.ImageFormat]::Png)
$pngBytes = $msPng.ToArray()
$msPng.Dispose()
$bmp.Dispose()

$fs = [System.IO.File]::Open($IcoPath, [System.IO.FileMode]::Create)
$bw = New-Object System.IO.BinaryWriter($fs)
$bw.Write([UInt16]0)
$bw.Write([UInt16]1)
$bw.Write([UInt16]1)
$bw.Write([Byte]64)
$bw.Write([Byte]64)
$bw.Write([Byte]0)
$bw.Write([Byte]0)
$bw.Write([UInt16]1)
$bw.Write([UInt16]32)
$bw.Write([UInt32]$pngBytes.Length)
$bw.Write([UInt32]22)
$bw.Write($pngBytes)
$bw.Close()
$fs.Close()
Write-Output "Generated icon: $IcoPath"

# 3. Stop any running VivaSocrates.exe before rebuilding
Get-Process -Name "VivaSocrates" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 250

# 4. Compile native Windows GUI executable using built-in .NET csc.exe
$Csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $Csc)) {
    throw "Could not find .NET Framework csc.exe at $Csc"
}

& $Csc /nologo /target:winexe /optimize+ /r:System.Windows.Forms.dll /win32icon:$IcoPath /out:$ExePath $CsPath
if ($LASTEXITCODE -ne 0) {
    throw "csc.exe failed with exit code $LASTEXITCODE"
}
Write-Output "Built native desktop launcher: $ExePath"

# 5. Optional Desktop shortcut
if ($CreateShortcut) {
    $DesktopPath = [Environment]::GetFolderPath("Desktop")
    $ShortcutPath = Join-Path $DesktopPath "Viva Socrates — MBBS II Oral Hall.lnk"
    $wsh = New-Object -ComObject WScript.Shell
    $sc = $wsh.CreateShortcut($ShortcutPath)
    $sc.TargetPath = $ExePath
    $sc.WorkingDirectory = $DesktopDir
    $sc.Description = "Launch Viva Socrates — UI MBBS II Oral Viva Examination Hall"
    $sc.IconLocation = "$ExePath,0"
    $sc.Save()
    Write-Output "Created Desktop shortcut: $ShortcutPath"
}
