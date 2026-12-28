# Run on a Windows x64 build host configured for electron-builder signing.
# Fail closed on unsigned binaries, stale output, or a failed native slice.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (-not [Environment]::Is64BitOperatingSystem -or $env:OS -ne 'Windows_NT') {
    throw 'Windows x64 required.'
}
function Invoke-StudioStep {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed with exit code $LASTEXITCODE" }
}
$metadata = Get-Content package.json -Raw | ConvertFrom-Json
$version = $metadata.version
$output = "dist/release-$version-$(Get-Date -Format yyyyMMddHHmmss)"
Invoke-StudioStep 'npm.cmd' @('ci')
Invoke-StudioStep 'npm.cmd' @('test')
Invoke-StudioStep 'npm.cmd' @('run','dist','--','--config.forceCodeSigning=true',"--config.directories.output=$output")
$setup = @(Get-ChildItem $output -Filter '*.exe' -File)
if ($setup.Count -ne 1) { throw 'Expected exactly one installer.' }
$binary = Join-Path $output "win-unpacked/$($metadata.productName).exe"
foreach ($target in @($binary,$setup[0].FullName)) {
    $signature = Get-AuthenticodeSignature -FilePath $target
    if ($signature.Status -ne 'Valid' -or -not $signature.TimeStamperCertificate) {
        throw "Missing valid timestamped signature for $target"
    }
}
$engine = Resolve-Path "$output/win-unpacked/resources/PrusaSlicer/prusa-slicer-console.exe"
Invoke-StudioStep 'npm.cmd' @('run','test:native','--',$engine.Path)
Invoke-StudioStep "node" @("verify-package.mjs","$output/win-unpacked/resources")
Invoke-StudioStep 'npm.cmd' @('run','test:printers','--',$engine.Path)
$hash = Get-FileHash -Path $setup[0].FullName -Algorithm SHA256
"$($hash.Hash)  $($setup[0].Name)" | Set-Content "$output/SHA256.txt" -Encoding ascii
Write-Output "Signed package ready for Windows acceptance testing in $output"
