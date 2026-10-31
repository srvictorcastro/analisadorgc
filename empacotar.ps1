# Gera dist\GC-Analisador-v<versão>.zip com só os arquivos que a extensão usa, para enviar aos colegas.
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$version = (Get-Content manifest.json -Raw -Encoding UTF8 | ConvertFrom-Json).version
$files = "manifest.json", "background.js", "core.js", "card.js", "content.js",
  "popup.html", "popup.css", "popup.js", "dashboard.html", "dashboard.css", "INSTALAR.txt",
  "icons/icon16.png", "icons/icon32.png", "icons/icon48.png", "icons/icon128.png"
$folder = "GC-Analisador-v$version"
New-Item -ItemType Directory -Force dist | Out-Null
$zip = Join-Path $PSScriptRoot "dist\$folder.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
# Every file goes under one folder, so extracting gives a ready-to-load folder. Entries are written one by one with
# "/" separators, which every unzip tool reads (Windows PowerShell 5.1 writes "\").
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::Open($zip, [IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($file in $files) {
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $PSScriptRoot $file), "$folder/$file",
      [IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
} finally { $archive.Dispose() }
Write-Output $zip
