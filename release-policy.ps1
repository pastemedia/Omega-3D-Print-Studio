# Shared by the Windows build and the independent acceptance check.
function Get-StudioPublisherPin {
    param([string]$Fingerprint)
    if ($Fingerprint -cnotmatch '\A[0-9a-fA-F]{64}\z') {
        throw 'Supply the expected signing certificate SHA-256 fingerprint as 64 hexadecimal digits.'
    }
    return $Fingerprint.ToUpperInvariant()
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
        if (!$Actual.$role.name -or $Actual.$role.sha256 -cnotmatch '\A[A-F0-9]{64}\z' -or
            $Actual.$role.name -cne $Expected.$role.name -or $Actual.$role.sha256 -cne $Expected.$role.sha256) {
            throw "Missing or changed $role file."
        }
    }
}

function Confirm-StudioReport {
    param($Report, $Files, [string]$Version, [string]$Fingerprint, [string]$Checksum)
    if ($Report.schema -ne 1 -or $Report.version -cne $Version -or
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
