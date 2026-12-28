# Run on a Windows x64 build host configured for electron-builder signing.
# Fail closed on unsigned binaries, stale output, or a failed native slice.
param([string]$PublisherSha256 = $env:OMEGA_PUBLISHER_SHA256)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/release-policy.ps1"
$pin = Get-StudioPublisherPin $PublisherSha256
Set-Location -LiteralPath $PSScriptRoot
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
$output = "dist/release-$version-$([guid]::NewGuid().ToString('N'))"
& "$PSScriptRoot/test-release-policy.ps1"
Assert-StudioWindowsTrust
Invoke-StudioStep 'npm.cmd' @('ci')
Invoke-StudioStep 'npm.cmd' @('test')
Invoke-StudioStep 'npm.cmd' @('run','dist','--','--publish','never','--config.forceCodeSigning=true',"--config.directories.output=$output")
$before = Get-StudioCandidateFiles $output $metadata.productName $pin
Invoke-StudioStep 'node' @('payload.mjs','create',$output)
$inventoryHash = (Get-FileHash -LiteralPath "$output/payload.json" -Algorithm SHA256).Hash
$engine = Resolve-Path "$output/win-unpacked/resources/PrusaSlicer/prusa-slicer-console.exe"
Invoke-StudioStep 'npm.cmd' @('run','test:native','--',$engine.Path)
Invoke-StudioStep "node" @("verify-package.mjs","$output/win-unpacked/resources")
Invoke-StudioStep 'npm.cmd' @('run','test:printers','--',$engine.Path,'--report',"$output/printer-checks.json")
$files = Get-StudioCandidateFiles $output $metadata.productName $pin
Confirm-StudioFiles $before $files
$report = [ordered]@{
    schema = 3
    payloadSha256 = $inventoryHash
    version = $version
    printerReportSha256 = (Get-FileHash -LiteralPath "$output/printer-checks.json" -Algorithm SHA256).Hash
    publisherSha256 = $pin
    checkedUtc = [DateTime]::UtcNow.ToString('o')
    files = $files
}
"$($files.installer.sha256)  $($files.installer.name)" | Set-Content -LiteralPath "$output/SHA256.txt" -Encoding ascii
$report | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath "$output/acceptance.json" -Encoding utf8
& "$PSScriptRoot/verify-windows.ps1" -Directory $output -PublisherSha256 $pin
Write-Output "Signed package ready for Windows acceptance testing in $output"
