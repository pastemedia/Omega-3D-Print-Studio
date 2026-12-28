"""Compare the extracted files of a trusted local test-signed preview with staging."""
from pathlib import Path
import hashlib
import json
import os
import subprocess
import sys
import tempfile


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def inventory(directory):
    records = {}
    for path in directory.rglob('*'):
        if path.is_symlink():
            raise ValueError(f'Linked preview file: {path.name}')
        if path.is_file():
            records[path.relative_to(directory).as_posix()] = digest(path)
    return records


def compare(expected, actual):
    if not expected:
        raise ValueError('Empty preview payload')
    for name in sorted(set(expected) | set(actual)):
        if expected.get(name) != actual.get(name):
            raise ValueError(f'Unexpected, missing or modified preview file: {name}')


def verify(seven_zip):
    root = Path(__file__).resolve().parent
    dist = root / 'dist'
    version = json.loads((root / 'package.json').read_text())['version']
    installer = dist / f'Omega3D-{version}-TestSigned-Setup.exe'
    expected_hash = (dist / f'SHA256-{version}-TestSigned.txt').read_text().split()[0]
    if digest(installer) != expected_hash:
        raise ValueError('Preview installer checksum mismatch')
    expected = inventory(dist / 'win-unpacked')
    with tempfile.TemporaryDirectory(prefix='omega-preview-') as directory:
        result = subprocess.run([seven_zip, 'x', '-tNsis', '-y', '-o'+directory,
                                 str(installer)], capture_output=True, text=True,
                                env={**os.environ, 'LC_ALL': 'C.UTF-8'})
        # Authenticode appends a certificate table after the NSIS archive.
        if result.returncode and not (result.returncode == 1 and
                'There are data after the end of archive' in result.stdout and
                'Warnings: 1' in result.stdout and not result.stderr.strip()):
            raise RuntimeError((result.stdout+result.stderr)[-600:])
        actual = inventory(Path(directory))
        for member in ('$PLUGINSDIR/System.dll', 'Uninstall.exe'):
            if not (Path(directory)/member).stat().st_size:
                raise ValueError(f'Empty installer component: {member}')
            actual.pop(member)
        compare(expected, actual)
    print(f'Preview {version}: {len(expected)} payload paths and SHA-256 digests match.')


if __name__ == '__main__':
    verify(sys.argv[1] if len(sys.argv) > 1 else '7z')
