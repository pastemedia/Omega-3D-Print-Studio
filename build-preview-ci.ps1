# Disposable GitHub-hosted Windows machines only. No publishing or trust-store changes.
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT' -or $env:GITHUB_ACTIONS -ne 'true' -or
    $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'A GitHub-hosted Windows runner is required.'
}
$env:MAKENSIS = (Get-Item -LiteralPath "${env:ProgramFiles(x86)}\NSIS\makensis.exe").FullName
function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed with exit code $LASTEXITCODE" }
}
function Sign-PreviewFile([string]$Path) {
    $null = Set-AuthenticodeSignature -LiteralPath $Path -Certificate $certificate -HashAlgorithm SHA256
    $result = Get-AuthenticodeSignature -LiteralPath $Path
    if ($result.SignerCertificate.Thumbprint -ne $certificate.Thumbprint -or $result.SignatureType -ne 'Authenticode') {
        throw "Test signature missing: $Path"
    }
}
$certificate = New-SelfSignedCertificate -Type CodeSigningCert -Subject 'CN=Omega 3D Print Studio - Local Test Only' -CertStoreLocation Cert:\CurrentUser\My -KeyExportPolicy NonExportable -NotAfter (Get-Date).AddDays(1)
$builds = @()
foreach ($checkout in 'previous','current') {
    Push-Location -LiteralPath (Join-Path $env:GITHUB_WORKSPACE $checkout)
    try {
        $meta = Get-Content -Raw package.json | ConvertFrom-Json
        Invoke-Checked 'npm.cmd' @('ci','--no-audit')
        if ($checkout -eq 'current') {
            Invoke-Checked 'npm.cmd' @('test')
            Invoke-Checked 'python' @('-m','unittest','test_build_catalog','test_verify_preview')
            & "$PSScriptRoot/test-release-policy.ps1"
        }
        if ($checkout -eq 'previous') {
            Invoke-Checked 'python' @('bundle_slicer.py')
            $archive = (Get-Item 'vendor/PrusaSlicer-2.9.8.zip').FullName
        } else {
            Invoke-Checked 'python' @('bundle_slicer.py',$archive)
        }
        Invoke-Checked 'npm.cmd' @('run','build')
        Invoke-Checked 'npx.cmd' @('--no-install','electron-builder','--win','--dir','--x64','--publish','never','--config.win.signAndEditExecutable=false')
        $app = (Get-Item -LiteralPath "dist/win-unpacked/$($meta.productName).exe").FullName
        Sign-PreviewFile $app
        if ($checkout -eq 'current') {
            $engine = (Get-Item 'dist/win-unpacked/resources/PrusaSlicer/prusa-slicer-console.exe').FullName
            Invoke-Checked 'node' @('verify-package.mjs','dist/win-unpacked/resources')
            Invoke-Checked 'node' @('compatibility.mjs',$engine,'--report','dist/printer-checks.json')
            Invoke-Checked 'node' @('support-check.mjs',$engine)
            Invoke-Checked 'node' @('verify-fixtures.mjs','dist/printer-checks.json')
        }
        Invoke-Checked 'python' @('setup.py')
        Invoke-Checked 'python' @('verify_setup.py')
        $stem = "dist/Omega3D-$($meta.version)"
        Copy-Item -LiteralPath "$stem-Setup.exe" -Destination "$stem-TestSigned-Setup.exe"
        $setup = (Get-Item -LiteralPath "$stem-TestSigned-Setup.exe").FullName
        Sign-PreviewFile $setup
        $builds += [pscustomobject]@{path=$setup; hash=(Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash}
    } finally { Pop-Location }
}
& "$PSScriptRoot/test-preview-lifecycle.ps1" -PreviousInstaller $builds[0].path -PreviousSha256 $builds[0].hash -CurrentInstaller $builds[1].path -CurrentSha256 $builds[1].hash
