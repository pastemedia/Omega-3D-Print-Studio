# Recheck a locally built candidate. This script never runs the installer.
param(
    [Parameter(Mandatory)][string]$Directory,
    [string]$PublisherSha256 = $env:OMEGA_PUBLISHER_SHA256
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/release-policy.ps1"
$pin = Get-StudioPublisherPin $PublisherSha256
if ($env:OS -ne 'Windows_NT') { throw 'Windows Authenticode verification required.' }
$metadata = Get-Content -LiteralPath "$PSScriptRoot/package.json" -Raw | ConvertFrom-Json
$report = Get-Content -LiteralPath (Join-Path $Directory 'acceptance.json') -Raw | ConvertFrom-Json
Assert-StudioWindowsTrust
$checksum = Get-Content -LiteralPath (Join-Path $Directory 'SHA256.txt') -Raw
$files = Get-StudioCandidateFiles $Directory $metadata.productName $pin
Confirm-StudioReport $report $files $metadata.version $pin $checksum
Confirm-StudioPrinterReport (Join-Path $Directory 'printer-checks.json') $report.printerReportSha256 $metadata.version
Write-Output "Verified local candidate $($metadata.version) for Windows acceptance testing."
