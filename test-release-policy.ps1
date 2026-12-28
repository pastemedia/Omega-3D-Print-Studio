# Windows trust is simulated here. Run as a separate script, never dot-source.
if ($MyInvocation.InvocationName -eq '.') { throw 'Run this test as a separate script.' }
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/release-policy.ps1"
$script:checks = 0
function Assert-Rejected {
    param([scriptblock]$Action, [string]$Reason)
    try { & $Action }
    catch {
        if ($_.Exception.Message -notmatch $Reason) { throw }
        $script:checks++
        return
    }
    throw "Expected rejection matching $Reason"
}
foreach ($scriptName in 'release-windows.ps1','verify-windows.ps1','printer-trial.ps1','release-policy.ps1') {
    $parseErrors = $null
    $null = [System.Management.Automation.Language.Parser]::ParseFile(
        (Join-Path $PSScriptRoot $scriptName), [ref]$null, [ref]$parseErrors)
    if ($parseErrors) { throw $parseErrors[0] }
}
$validPin = 'BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD'
function New-TestSignature {
    return [pscustomobject]@{
        Status = 'Valid'
        SignatureType = 'Authenticode'
        SignerCertificate = [pscustomobject]@{
            RawData = [byte[]](97,98,99)
            Subject = 'CN=Fixture Publisher'
            Issuer = 'CN=Fixture Issuer'
        }
        TimeStamperCertificate = [pscustomobject]@{ Subject = 'CN=Fixture Timestamp' }
    }
}
Confirm-StudioSignature (New-TestSignature) $validPin.ToLowerInvariant()
foreach ($bad in '', 'ABC', ('Z'*64), "$validPin`n") {
    Assert-Rejected { Get-StudioPublisherPin $bad } '64 hexadecimal'
}
foreach ($state in 'NotSigned','NotTrusted','HashMismatch','UnknownError') {
    $sig = New-TestSignature
    $sig.Status = $state
    Assert-Rejected { Confirm-StudioSignature $sig $validPin } 'valid embedded'
}
$sig = New-TestSignature
$sig.SignatureType = 'Catalog'
Assert-Rejected { Confirm-StudioSignature $sig $validPin } 'valid embedded'
$sig = New-TestSignature
$sig.TimeStamperCertificate = $null
Assert-Rejected { Confirm-StudioSignature $sig $validPin } 'timestamp'
$sig = New-TestSignature
$sig.SignerCertificate.Subject = $sig.SignerCertificate.Issuer
Assert-Rejected { Confirm-StudioSignature $sig $validPin } 'self-issued'
$sig = New-TestSignature
$sig.SignerCertificate.Subject = 'CN=Omega 3D Print Studio - Local Test Only'
Assert-Rejected { Confirm-StudioSignature $sig $validPin } 'Test or self-issued'
Assert-Rejected { Confirm-StudioSignature (New-TestSignature) ('A'*64) } 'unexpected signing'

# This function is local to this script. The production parent process must
# still call the operating system command when this test script returns.
function Get-AuthenticodeSignature {
    [CmdletBinding()]
    param([string]$LiteralPath)
    $sig = New-TestSignature
    if ($LiteralPath.EndsWith('Fixture.exe') -and $script:mismatch) {
        $sig.SignerCertificate.RawData = [byte[]](120,121,122)
    }
    return $sig
}
Assert-Rejected { Assert-StudioWindowsTrust } 'cmdlet required'
$dir = Join-Path ([IO.Path]::GetTempPath()) ("omega-accept-" + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $dir
try {
    $null = New-Item -ItemType Directory -Path "$dir/win-unpacked/resources/PrusaSlicer" -Force
    $paths = [ordered]@{
        installer = "$dir/Setup.exe"
        application = "$dir/win-unpacked/Fixture.exe"
        archive = "$dir/win-unpacked/resources/app.asar"
        slicer = "$dir/win-unpacked/resources/PrusaSlicer/prusa-slicer-console.exe"
    }
    Assert-Rejected { Get-StudioCandidateFiles $dir Fixture $validPin } 'exactly one'
    foreach ($path in $paths.Values) { [IO.File]::WriteAllText($path,'fixture') }
    $script:mismatch = $true
    Assert-Rejected { Get-StudioCandidateFiles $dir Fixture $validPin } 'application signature'
    $script:mismatch = $false
    $initial = Get-StudioCandidateFiles $dir Fixture $validPin
    $saved = $initial | ConvertTo-Json -Depth 5 | ConvertFrom-Json
    Confirm-StudioFiles $saved (Get-StudioCandidateFiles $dir Fixture $validPin)
    $report = [pscustomobject]@{ schema = 2; version = '1.2.3'; publisherSha256 = $validPin; files = $saved }
    $sum = "$($initial.installer.sha256)  Setup.exe"
    Confirm-StudioReport $report $initial '1.2.3' $validPin $sum
    Assert-Rejected { Confirm-StudioReport $report $initial '1.2.4' $validPin $sum } 'checkout and publisher'
    Assert-Rejected { Confirm-StudioReport $report $initial '1.2.3' ('B'*64) $sum } 'checkout and publisher'
    Assert-Rejected { Confirm-StudioReport $report $initial '1.2.3' $validPin "$sum extra" } 'checksum file'
    foreach ($role in $paths.Keys) {
        [IO.File]::WriteAllText($paths[$role],'changed')
        Assert-Rejected { Confirm-StudioFiles $saved (Get-StudioCandidateFiles $dir Fixture $validPin) } "changed $role"
        [IO.File]::WriteAllText($paths[$role],'fixture')
    }
    $path = "$dir/printer-checks.json"
    $matrix = Get-Content -LiteralPath "$PSScriptRoot/docs/printer-checks-1.56.0.json" -Raw -Encoding UTF8 | ConvertFrom-Json
    function Save-TestMatrix {
        $matrix | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $path -Encoding UTF8
        return (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
    }
    Assert-Rejected { Confirm-StudioPrinterReport $path (Save-TestMatrix) $matrix.version } 'printer matrix'
    $matrix.host = 'win32'
    $hash = Save-TestMatrix
    Confirm-StudioPrinterReport $path $hash $matrix.version
    Assert-Rejected { Confirm-StudioPrinterReport $path '' $matrix.version } 'hash mismatch'
    Assert-Rejected { Confirm-StudioPrinterReport $path $hash 'wrong' } 'printer matrix'
    $matrix.printers[0].printer = 'Unknown'
    Assert-Rejected { Confirm-StudioPrinterReport $path (Save-TestMatrix) $matrix.version } 'fixture mismatch'
    $matrix.printers[0].printer = 'Prusa MK4S'
    $matrix.printers[2].native[1].heaters[0].target = 200
    Assert-Rejected { Confirm-StudioPrinterReport $path (Save-TestMatrix) $matrix.version } 'fixture mismatch'
    $matrix.printers[2].native[1].heaters[0].target = 0
    $matrix.printers[0].physicalTesting = 'passed'
    Assert-Rejected { Confirm-StudioPrinterReport $path (Save-TestMatrix) $matrix.version } 'printer evidence'
    $matrix.printers[0].physicalTesting = 'not-performed'
    $matrix.printers[0].native[0].uploadHolds = @('hold')
    Assert-Rejected { Confirm-StudioPrinterReport $path (Save-TestMatrix) $matrix.version } 'Failed printer fixture'
    $matrix.nativeProfiles = 5
    Assert-Rejected { Confirm-StudioPrinterReport $path (Save-TestMatrix) $matrix.version } 'printer matrix'
    [IO.File]::WriteAllText("$dir/Extra.exe",'fixture')
    Assert-Rejected { Get-StudioCandidateFiles $dir Fixture $validPin } 'exactly one'
    [IO.File]::Delete("$dir/Extra.exe")
    [IO.File]::Move($paths.installer,"$dir/Fixture-TestSigned-Setup.exe")
    Assert-Rejected { Get-StudioCandidateFiles $dir Fixture $validPin } 'Test installer'
} finally {
    [IO.Directory]::Delete($dir,$true)
}
Write-Output "Release policy passed positive fixtures and $script:checks rejection cases."
