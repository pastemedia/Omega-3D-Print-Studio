"""Stage the unmodified upstream Windows distribution for electron-builder."""
import hashlib
import shutil
import sys
import urllib.request
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parent
vendor = root / "vendor"
vendor.mkdir(exist_ok=True)
version = "2.9.8"
name = f"PrusaSlicer-{version}"
upstream = f"https://github.com/prusa3d/PrusaSlicer/releases/download/version_{version}/{name}.zip"
archive = Path(sys.argv[1]) if len(sys.argv)>1 else vendor / (name+".zip")
digest = "225b91c988d06b0d6a41baf3bbe213dd6c0b6d4d3513f2f693d564207d080246"
if not archive.exists() and len(sys.argv)==1:
    urllib.request.urlretrieve(upstream, archive)
with archive.open("rb") as src:
    if hashlib.file_digest(src, "sha256").hexdigest()!=digest:
        raise ValueError("PrusaSlicer archive checksum mismatch")
target = vendor / name
if target.exists():
    shutil.rmtree(target)
with zipfile.ZipFile(archive) as z:
    z.extractall(vendor)
if not (target/"prusa-slicer-console.exe").is_file():
    raise ValueError("Missing console executable")
shutil.copy(root/"license.prusaslicer.txt",target/"LICENSE.txt")
shutil.copy(root/"slicer-source.txt",target/"SOURCE.txt")
