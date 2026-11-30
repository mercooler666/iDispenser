# Downloads a portable Node.js (official nodejs.org build, SHA-256 verified) into -Dest.
# Nothing is installed system-wide and no administrator rights are needed.
param(
  [Parameter(Mandatory = $true)][string]$Dest,
  [string]$Channel = 'latest-v24.x'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # Invoke-WebRequest is very slow with the progress bar on PS 5.1
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'arm64' }
        elseif ([Environment]::Is64BitOperatingSystem) { 'x64' }
        else { 'x86' }

$base = "https://nodejs.org/dist/$Channel"
Write-Host "[INFO] Looking up the latest Node.js ($Channel, win-$arch)..."
$sums = (Invoke-WebRequest "$base/SHASUMS256.txt" -UseBasicParsing).Content
$line = ($sums -split "`n") | Where-Object { $_ -match "node-v[\d.]+-win-$arch\.zip\s*$" } | Select-Object -First 1
if (-not $line) { throw "No Node.js build found for win-$arch" }
$expected, $file = $line.Trim() -split '\s+'

$parent = Split-Path -Parent $Dest
New-Item -ItemType Directory -Force -Path $parent | Out-Null
$zip = Join-Path $parent $file
$extract = "$Dest.extract"

try {
  Write-Host "[INFO] Downloading $file (~30 MB)..."
  Invoke-WebRequest "$base/$file" -OutFile $zip -UseBasicParsing

  $actual = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
  if ($actual -ne $expected.ToLower()) { throw "Checksum mismatch for $file - download corrupted, try again" }
  Write-Host '[INFO] Checksum OK, unpacking...'

  if (Test-Path $extract) { Remove-Item $extract -Recurse -Force }
  Expand-Archive -Path $zip -DestinationPath $extract
  if (Test-Path $Dest) { Remove-Item $Dest -Recurse -Force }
  # Same drive as $Dest, so this is a fast rename.
  Move-Item (Join-Path $extract ($file -replace '\.zip$', '')) $Dest
  Write-Host "[INFO] Portable Node.js ready: $Dest"
}
finally {
  if (Test-Path $zip) { Remove-Item $zip -Force }
  if (Test-Path $extract) { Remove-Item $extract -Recurse -Force }
}
