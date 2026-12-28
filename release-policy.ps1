# Shared by the Windows build and the independent acceptance check.
function Get-StudioPublisherPin {
    param([string]$Fingerprint)
    if ($Fingerprint -cnotmatch '\A[0-9a-fA-F]{64}\z') {
        throw 'Supply the expected signing certificate SHA-256 fingerprint as 64 hexadecimal digits.'
    }
    return $Fingerprint.ToUpperInvariant()
}

function Assert-StudioCertificatePurpose {
    param($Certificate, [string]$Purpose, [string]$Role)
    $extensions = @($Certificate.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' })
    if ($extensions.Count -ne 1 -or
        $extensions[0] -isnot [System.Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension] -or
        $extensions[0].EnhancedKeyUsages.Value -notcontains $Purpose) {
        throw "Missing or invalid $Role certificate purpose."
    }
}

function Confirm-StudioSignature {
    param($Signature, [string]$Fingerprint)
    $expected = Get-StudioPublisherPin $Fingerprint
    if (!$Signature -or $Signature.Status -ne 'Valid' -or $Signature.SignatureType -ne 'Authenticode') {
        throw 'A valid embedded Windows Authenticode signature is required.'
    }
    $cert = $Signature.SignerCertificate
    if (!$cert -or !$Signature.TimeStamperCertificate) {
        throw 'Missing signer or timestamp certificate.'
    }
    if (!$cert.Subject -or !$cert.Issuer -or $cert.Subject -eq $cert.Issuer -or $cert.Subject -match 'Local Test Only') {
        throw 'Test or self-issued signing certificate rejected.'
    }
    Assert-StudioCertificatePurpose $cert '1.3.6.1.5.5.7.3.3' 'code signing'
    Assert-StudioCertificatePurpose $Signature.TimeStamperCertificate '1.3.6.1.5.5.7.3.8' 'timestamp'
    $hash = [System.Security.Cryptography.SHA256]::Create()
    try {
        $actual = [BitConverter]::ToString($hash.ComputeHash([byte[]]$cert.RawData)).Replace('-', '')
    } finally {
        $hash.Dispose()
    }
    if ($actual -cne $expected) { throw 'Unexpected signing certificate fingerprint.' }
}

function Get-StudioCandidateFiles {
    param([string]$Directory, [string]$ProductName, [string]$Fingerprint)
    $setup = @(Get-ChildItem -LiteralPath $Directory -Filter '*.exe' -File)
    if ($setup.Count -ne 1) { throw 'Expected exactly one installer.' }
    if ($setup[0].Name -match 'TestSigned') { throw 'Test installer rejected.' }
    $files = [ordered]@{
        installer = $setup[0].FullName
        application = Join-Path $Directory "win-unpacked/$ProductName.exe"
        archive = Join-Path $Directory 'win-unpacked/resources/app.asar'
        slicer = Join-Path $Directory 'win-unpacked/resources/PrusaSlicer/prusa-slicer-console.exe'
    }
    $result = [ordered]@{}
    foreach ($role in $files.Keys) {
        $file = Get-Item -LiteralPath $files[$role] -ErrorAction Stop
        if ($file.PSIsContainer -or !$file.Length) { throw "Empty or invalid $role file." }
        if ($role -in 'installer','application') {
            $signature = Get-AuthenticodeSignature -LiteralPath $file.FullName -ErrorAction Stop
            try { Confirm-StudioSignature $signature $Fingerprint }
            catch { throw "Rejected $role signature. $($_.Exception.Message)" }
        }
        $result[$role] = [pscustomobject]@{
            name = $file.Name
            sha256 = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256 -ErrorAction Stop).Hash
        }
    }
    return [pscustomobject]$result
}

function Confirm-StudioFiles {
    param($Expected, $Actual)
    foreach ($role in 'installer','application','archive','slicer') {
        if ($Expected.$role.name -isnot [string] -or $Expected.$role.sha256 -isnot [string] -or
            !$Actual.$role.name -or $Actual.$role.sha256 -cnotmatch '\A[A-F0-9]{64}\z' -or
            $Actual.$role.name -cne $Expected.$role.name -or $Actual.$role.sha256 -cne $Expected.$role.sha256) {
            throw "Missing or changed $role file."
        }
    }
}

function Confirm-StudioReport {
    param($Report, $Files, [string]$Version, [string]$Fingerprint, [string]$Checksum)
    if (($Report.schema -isnot [int] -and $Report.schema -isnot [long]) -or
        $Report.version -isnot [string] -or $Report.publisherSha256 -isnot [string] -or
        $Report.schema -ne 3 -or $Report.version -cne $Version -or
        $Report.publisherSha256 -cne (Get-StudioPublisherPin $Fingerprint)) {
        throw 'Candidate report does not match this checkout and publisher.'
    }
    Confirm-StudioFiles $Report.files $Files
    if ($Checksum.TrimEnd([char[]]"`r`n") -cne "$($Files.installer.sha256)  $($Files.installer.name)") {
        throw 'Installer checksum file does not match this candidate.'
    }
}

function Assert-StudioWindowsTrust {
    $command = Get-Command Get-AuthenticodeSignature -ErrorAction Stop
    if ($command.CommandType -ne 'Cmdlet' -or $command.ModuleName -ne 'Microsoft.PowerShell.Security') {
        throw 'Windows Authenticode cmdlet required.'
    }
}

function Confirm-StudioPrinterReport {
    param([string]$Path, [string]$ExpectedHash, [string]$Version)
    if ($ExpectedHash -cne (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash) {
        throw 'Printer report hash mismatch.'
    }
    $record = Get-Content -LiteralPath $Path -Encoding UTF8 -Raw | ConvertFrom-Json
    if ($record.schema -ne 1 -or $record.version -cne $Version -or $record.host -cne 'win32' -or
        $record.nativeProfiles -ne 6 -or $record.printers.Count -ne 10 -or
        @($record.printers.printer | Sort-Object -Unique).Count -ne 10 -or
        @($record.printers | Where-Object { $_.level -ceq 'native-slice' }).Count -ne 6) {
        throw 'Unexpected printer matrix.'
    }
    foreach ($row in $record.printers) {
        $count = if ($row.level -ceq 'native-slice') { 2 } else { 0 }
        if ($row.physicalTesting -cne 'not-performed' -or $row.native.Count -ne $count -or
            $row.level -cnotin 'native-slice','simulation-only','contours-only') {
            throw 'Unexpected printer evidence.'
        }
        foreach ($job in $row.native) {
            if ($job.layers -le 0 -or $job.uploadHolds.Count -or $job.islandCandidates -or $job.blankLayers) {
                throw 'Failed printer fixture.'
            }
        }
    }
    $detail = & node "$PSScriptRoot/verify-fixtures.mjs" (Resolve-Path -LiteralPath $Path).Path
    if ($LASTEXITCODE -ne 0) { throw "Printer fixture mismatch. $detail" }
}

function Confirm-StudioPayload {
    param([string]$Directory, [string]$ExpectedHash, [string]$ProductName, [string]$Fingerprint, [string]$InstalledDirectory)
    $manifest = Join-Path $Directory 'payload.json'
    if ($ExpectedHash -cne (Get-FileHash -LiteralPath $manifest -Algorithm SHA256 -ErrorAction Stop).Hash) {
        throw 'Payload inventory hash mismatch.'
    }
    $arguments = @("$PSScriptRoot/payload.mjs", 'verify', (Resolve-Path -LiteralPath $Directory).Path)
    if ($InstalledDirectory) {
        $arguments += (Resolve-Path -LiteralPath $InstalledDirectory).Path
    }
    & node @arguments
    if ($LASTEXITCODE -ne 0) { throw 'Payload file verification failed.' }
    if ($InstalledDirectory) {
        foreach ($name in "$ProductName.exe", "Uninstall $ProductName.exe") {
            $signature = Get-AuthenticodeSignature -LiteralPath (Join-Path $InstalledDirectory $name) -ErrorAction Stop
            try { Confirm-StudioSignature $signature $Fingerprint }
            catch { throw "Rejected installed signature for $name. $($_.Exception.Message)" }
        }
    }
}
