# Run only in a new disposable Windows Sandbox or GitHub-hosted Windows runner with a trusted checkout and local preview builds.
# Only the hosted test launches Omega. Neither path starts a print.
param(
    [Parameter(Mandatory)][string]$PreviousInstaller,
    [Parameter(Mandatory)][string]$PreviousSha256,
    [Parameter(Mandatory)][string]$CurrentInstaller,
    [Parameter(Mandatory)][string]$CurrentSha256
)
$ErrorActionPreference = 'Stop'
$hosted = $env:GITHUB_ACTIONS -eq 'true' -and $env:RUNNER_ENVIRONMENT -eq 'github-hosted' -and $env:RUNNER_OS -eq 'Windows'
if ($env:OS -ne 'Windows_NT' -or ![Environment]::Is64BitProcess -or (!$hosted -and $env:USERNAME -ne 'WDAGUtilityAccount')) {
    throw 'Use 64-bit PowerShell inside a fresh Windows Sandbox.'
}
$meta = Get-Content -Raw -LiteralPath "$PSScriptRoot/package.json" | ConvertFrom-Json
$name = $meta.productName
$target = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) "Programs/$name"
$exe = Join-Path $target "$name.exe"
$uninstall = Join-Path $target 'Uninstall.exe'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Omega3DPrintStudioPro'
$links = @('DesktopDirectory','Programs') | ForEach-Object { Join-Path ([Environment]::GetFolderPath($_)) "$name.lnk" }
$example = Join-Path $PSScriptRoot 'examples/Rotation.omega3d'
$project = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Omega lifecycle sample.omega3d'
$inside = Join-Path $target 'Omega lifecycle sample.omega3d'
$source = Join-Path $PSScriptRoot 'dist/win-unpacked'
function Get-Digest([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
}
function Check-Installer([string]$Path,[string]$Hash) {
    $item = Get-Item -LiteralPath $Path
    if ($Hash -notmatch '^[a-f0-9]{64}$' -or (Get-Digest $item.FullName) -ne $Hash) {
        throw "Preview digest mismatch for $Path"
    }
    $info = $item.VersionInfo
    if ($info.ProductName -cne $name -or $item.Name -cne "Omega3D-$($info.ProductVersion)-TestSigned-Setup.exe") {
        throw "Unexpected preview metadata for $Path"
    }
    return $info.ProductVersion
}
function Invoke-Preview([string]$Path,[string]$Hash) {
    if ((Get-Digest $Path) -ne $Hash) { throw 'Executable changed before launch.' }
    $process = Start-Process -FilePath $Path -ArgumentList '/S' -PassThru -Wait
    if ($process.ExitCode -ne 0) { throw "Failed $Path with exit code $($process.ExitCode)" }
}
function Check-Installation([string]$Version) {
    $entry = Get-ItemProperty -LiteralPath $key
    if ($entry.DisplayVersion -cne $Version -or $entry.InstallLocation -ne $target -or
        $entry.DisplayName -cne $name -or $entry.UninstallString -ne ('"' + $uninstall + '"')) {
        throw 'Unexpected uninstall registry entry.'
    }
    foreach ($file in $exe,$uninstall,(Join-Path $target 'resources/app.asar')) {
        if (!(Get-Item -LiteralPath $file).Length) { throw "Missing or empty file $file" }
    }
    $shell = New-Object -ComObject WScript.Shell
    foreach ($link in $links) {
        if (!(Test-Path -LiteralPath $link) -or $shell.CreateShortcut($link).TargetPath -ne $exe) {
            throw "Wrong or missing shortcut $link"
        }
    }
    Write-Output "Verified installation, shortcuts and registry for $Version"
}
foreach ($path in (@($target,$key,$project) + $links)) {
    if (Test-Path -LiteralPath $path) { throw "Existing data detected at $path. Use a new sandbox." }
}
$previous = Check-Installer $PreviousInstaller $PreviousSha256
$current = Check-Installer $CurrentInstaller $CurrentSha256
if ([version]$previous -ge [version]$current -or $current -cne $meta.version) { throw 'Expected an older preview and the matching current build.' }
$sampleHash = Get-Digest $example
$files = @(Get-ChildItem -LiteralPath $source -File -Force -Recurse)
if (!$files.Count -or !(Test-Path -LiteralPath "$source/resources/app.asar")) { throw 'Missing staged build.' }
Invoke-Preview $PreviousInstaller $PreviousSha256
Check-Installation $previous
foreach ($path in $inside,$project) { [IO.File]::Copy($example,$path,$false) }
Invoke-Preview $CurrentInstaller $CurrentSha256
Check-Installation $current
foreach ($path in $inside,$project) {
    if ((Get-Digest $path) -ne $sampleHash) { throw "Upgrade changed $path" }
}
foreach ($file in $files) {
    $relative = $file.FullName.Substring($source.Length + 1)
    if ((Get-Digest $file.FullName) -ne (Get-Digest (Join-Path $target $relative))) { throw "Payload mismatch $relative" }
}
$actual = @(Get-ChildItem -LiteralPath $target -File -Force -Recurse)
if ($actual.Count -ne $files.Count + 2) { throw 'Unexpected files after upgrade.' }
Write-Output "Matched $($files.Count) installed files after upgrade"
if ($hosted) {
    & node "$PSScriptRoot/installed-ui.mjs" $exe $project
    if ($LASTEXITCODE -ne 0) { throw 'Installed application smoke test failed.' }
    & node "$PSScriptRoot/verify-package.mjs" (Join-Path $target 'resources')
    if ($LASTEXITCODE -ne 0) { throw 'Installed native slicer regression failed.' }
    Write-Output 'Installed native slicing passed'
}
Invoke-Preview $uninstall (Get-Digest $uninstall)
foreach ($path in (@($key,$uninstall,$exe) + $links)) {
    if (Test-Path -LiteralPath $path) { throw "Uninstall left $path" }
}
foreach ($path in $inside,$project) {
    if ((Get-Digest $path) -ne $sampleHash) { throw "Uninstall changed $path" }
}
if (@(Get-ChildItem -LiteralPath $target -File -Recurse -Force).Count -ne 1) { throw 'Unexpected files after removal.' }
Write-Output 'Preview lifecycle passed. Both project copies remain. Discard the sandbox.'
