$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$compiler = Join-Path $projectRoot 'vendor/tinycc/tcc/tcc.exe'
if (!(Test-Path -LiteralPath $compiler)) { throw 'TinyCC missing: see native/bridge/README.md' }
$outputDir = Join-Path $projectRoot 'native/bridge-bin'
New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
$dllPath = Join-Path $outputDir 'DDMCPBridge-v9.dll'
& $compiler -shared (Join-Path $PSScriptRoot 'bridge.c') -o $dllPath -luser32
if ($LASTEXITCODE -ne 0) { throw 'Bridge compilation failed' }
$manifest = @{
  abi = 9
  exe_sha256 = 'f9d914ca1d7d9ad3ff4f151a46e4853e532ce1f5f109f700b0c1381a3f7e0d12'
  dll_sha256 = (Get-FileHash -LiteralPath $dllPath -Algorithm SHA256).Hash.ToLowerInvariant()
}
$manifest | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $outputDir 'manifest.json') -Encoding UTF8
