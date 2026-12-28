# This script never runs the installer or sends a print job.
param(
    [Parameter(Mandatory)][ValidateSet('prepare','review')][string]$Action,
    [Parameter(Mandatory)][string]$Directory,
    [Parameter(Mandatory)][string]$TrialDirectory,
    [Parameter(Mandatory)][string]$InstalledDirectory,
    [string]$PublisherSha256 = $env:OMEGA_PUBLISHER_SHA256
)
$ErrorActionPreference = 'Stop'
& "$PSScriptRoot/verify-windows.ps1" -Directory $Directory -InstalledDirectory $InstalledDirectory -PublisherSha256 $PublisherSha256
& node "$PSScriptRoot/trial.mjs" $Action.ToLowerInvariant() (Resolve-Path -LiteralPath $Directory).Path (Resolve-Path -LiteralPath $TrialDirectory).Path
if ($LASTEXITCODE -eq 2) { throw 'Trial outside criteria. Keep review.json for investigation.' }
if ($LASTEXITCODE -ne 0) { throw 'Trial record check failed.' }
