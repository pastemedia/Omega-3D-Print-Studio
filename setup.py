"""Build an unsigned x64 user installer from electron-builder's unpacked directory."""
from pathlib import Path
import subprocess, os, json
root=Path(__file__).resolve().parent
os.chdir(root)
folder=Path('dist/win-unpacked')
meta=json.loads(Path('package.json').read_text())
name=meta['productName']
version=meta['version']
assert (folder/(name+'.exe')).is_file() and (folder/'resources/app.asar').is_file()
files=sorted(p.relative_to(folder) for p in folder.rglob('*') if p.is_file())
dirs=sorted({parent for p in files for parent in p.parents if parent!=Path('.')},reverse=True)
def win(path):
    return str(path).replace('/','\\')
remove='\n'.join([f'Delete "$INSTDIR\\{win(p)}"' for p in files]+[f'RMDir "$INSTDIR\\{win(p)}"' for p in dirs])
script=Path('dist/setup.nsi')
script.write_text(fr'''
Unicode true
Name "{name}"
Icon "../studio.ico"
OutFile "Omega3D-{version}-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\{name}"
RequestExecutionLevel user
SetCompressor /SOLID lzma
!include "x64.nsh"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Omega3DPrintStudioPro"
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
Section
  ${{If}} ${{RunningX64}}
  ${{Else}}
    MessageBox MB_OK "Windows x64 required."
    Abort
  ${{EndIf}}
  SetOutPath "$INSTDIR"
  File /r "win-unpacked\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$DESKTOP\{name}.lnk" "$INSTDIR\{name}.exe"
  CreateShortCut "$SMPROGRAMS\{name}.lnk" "$INSTDIR\{name}.exe"
  WriteRegStr HKCU ${{KEY}} "DisplayName" "{name}"
  WriteRegStr HKCU ${{KEY}} "DisplayVersion" "{version}"
  WriteRegStr HKCU ${{KEY}} "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd
Section "Uninstall"
  Delete "$DESKTOP\{name}.lnk"
  Delete "$SMPROGRAMS\{name}.lnk"
  DeleteRegKey HKCU ${{KEY}}
  {remove}
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
''')
subprocess.run([os.getenv('MAKENSIS','makensis'),str(script)],check=True)
