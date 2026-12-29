# Windows preview lifecycle test

This test targets the local test-signed NSIS previews made by `sign-preview.sh`. It installs two versions and runs the generated uninstaller. For manual testing, run it only in a fresh disposable Windows Sandbox with networking disabled and a trusted, read-only checkout. Never run the test on a working installation. The user name check is a guard against mistakes and cannot establish isolation.

## GitHub-hosted Windows check

The [workflow](../../.github/workflows/windows-preview.yml) runs on a disposable Windows Server 2025 runner after pushes to develop that change the version manifest, dependency lock, packaging tools or workflow. It uses a pinned 1.60.0 checkout as the upgrade source. The current checkout must have a higher version. When changing the upgrade baseline, choose a reviewed earlier commit compatible with the staging script.

The job builds both previews locally, generates a temporary test certificate, checks the current packaged slicer, and invokes the same lifecycle test as the manual procedure. It uses read-only repository permissions. It does not publish builds, install a trust root, use a production signing key or communicate with printers. The hosted check also launches the upgraded application with a temporary profile and software graphics, puts the renderer offline, opens the example, exports STL and generates a layer preview. It runs native slicing regressions against the installed application archive and slicer executable before removal.

A successful job covers its own generated Windows builds. Recheck separately distributed files and production publisher trust independently. A failed run records the failed step in the Actions log. The runner is discarded at job completion.

## Independent file comparison

Run `python verify_preview.py /path/to/7z` with Python 3.11 or later and a current full 7-Zip installation with NSIS support. Allow approximately 700 MB for temporary extraction. This compares the current installer checksum to the local build record and extracts to a temporary directory. It checks each staged file by relative name and digest and requires the NSIS System plugin and generated uninstaller. It does not establish publisher trust. Run `python -m unittest test_verify_preview` for the offline comparison cases.

## Sandbox setup

1. Copy the trusted script, package.json, examples/Rotation.omega3d, current dist/win-unpacked and both locally built test-signed installers into a dedicated staging folder. Keep the original relative paths. Map only that folder read-only into the sandbox. Exclude private keys, printer credentials and personal projects.
2. Obtain both SHA-256 installer hashes independently from trusted build records. Confirm the filenames and versions. The script refuses a matching or older second version and checks the current version against package.json. Never add a test certificate to a trusted root store.
3. In 64-bit PowerShell inside the sandbox, change to the staging directory. For the 1.60 to 1.61 test, use the following commands.

```powershell
$oldHash = Read-Host 'Trusted 1.60.0 preview SHA-256'
$newHash = Read-Host 'Trusted 1.61.0 preview SHA-256'
./test-preview-lifecycle.ps1 -PreviousInstaller "$PWD/dist/Omega3D-1.60.0-TestSigned-Setup.exe" -PreviousSha256 $oldHash -CurrentInstaller "$PWD/dist/Omega3D-1.61.0-TestSigned-Setup.exe" -CurrentSha256 $newHash
```

The script stops if the target folder, uninstall registry entry, sample project or shortcuts already exist. After installation it checks the current-user uninstall registration and both shortcut targets. It creates two copies of the rotation example, one in Documents and one alongside the installed application. After upgrade it checks both projects, compares the installed tree with the current staged application and checks for unexpected files. After removal it verifies that shortcuts, registration and application files are gone and both projects remain unchanged.

Save the console result and Windows build number externally before discarding the sandbox. On any failure, inspect the failure in that sandbox, then discard it. Use a fresh sandbox for the next attempt.

The manual Sandbox test does not launch Omega, exercise graphics or open a project. Verify those behaviors separately on a supported Windows system. Use the [publisher verification workflow](../README.md#windows-publisher-verification) for release candidates.
