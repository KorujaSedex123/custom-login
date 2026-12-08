#Requires -Version 5.1
<#
.SYNOPSIS
    Packages Custom Login (Tarot) into dist\module.zip with POSIX (/) entry paths
    for compatibility with Linux / Oracle Cloud Foundry VTT servers.
#>

$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$root    = $PSScriptRoot
$distDir = Join-Path $root "dist"
$zipPath = Join-Path $distDir "module.zip"
$manifestSrc = Join-Path $root "module.json"
$manifestDst = Join-Path $distDir "module.json"

if (-not (Test-Path $distDir)) {
  New-Item -ItemType Directory -Path $distDir | Out-Null
}
if (Test-Path $zipPath) {
  Remove-Item $zipPath -Force
}

$includeItems = @(
  "module.json",
  "scripts",
  "styles",
  "templates",
  "assets",
  "docs",
  "patch-foundry",
  "README.md",
  "LICENSE",
  "CHANGELOG.md"
)

$zip = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)
$entryCount = 0

try {
  foreach ($item in $includeItems) {
    $fullPath = Join-Path $root $item
    if (-not (Test-Path $fullPath)) { continue }

    if ((Get-Item $fullPath) -is [System.IO.DirectoryInfo]) {
      $files = Get-ChildItem -Path $fullPath -Recurse -File | Where-Object {
        $rel = $_.FullName.Substring($root.Length + 1)
        -not ($rel -match '(^|[\\/])storage([\\/]|$)')
      }
      foreach ($f in $files) {
        $entryName = $f.FullName.Substring($root.Length + 1).Replace('\', '/')
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
          $zip,
          $f.FullName,
          $entryName,
          [System.IO.Compression.CompressionLevel]::Optimal
        ) | Out-Null
        $entryCount++
      }
    } else {
      $entryName = $item.Replace('\', '/')
      [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
        $zip,
        $fullPath,
        $entryName,
        [System.IO.Compression.CompressionLevel]::Optimal
      ) | Out-Null
      $entryCount++
    }
  }
} finally {
  $zip.Dispose()
}

Copy-Item -Path $manifestSrc -Destination $manifestDst -Force

Write-Host "Created $zipPath ($entryCount entries)" -ForegroundColor Green
Write-Host "Copied  $manifestDst" -ForegroundColor Green
