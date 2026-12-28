#!/usr/bin/env bash
# Sign an internal preview with a one-use key. This does not establish
# publisher identity or install a trust root. Use release-windows.ps1 for release.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
version=$(node -p 'require("./package.json").version')
stem="Omega3D-$version"
tool=${OSSLSIGNCODE:-osslsigncode}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cert="dist/$stem-TestCertificate.pem"
app="dist/win-unpacked/Omega 3D Print Studio Pro.exe"
setup="dist/$stem-Setup.exe"
signed="dist/$stem-TestSigned-Setup.exe"
openssl req -new -newkey rsa:3072 -nodes -x509 -sha256 -days 90 \
  -subj '/CN=Omega 3D Print Studio - Local Test Only' \
  -addext 'basicConstraints=critical,CA:FALSE' \
  -addext 'keyUsage=critical,digitalSignature' \
  -addext 'extendedKeyUsage=codeSigning' \
  -keyout "$tmp/preview.key" -out "$tmp/test.pem" 2>/dev/null
sign() {
  "$tool" sign -certs "$tmp/test.pem" -key "$tmp/preview.key" -h sha256 \
    -n "Omega 3D $version - TEST ONLY" -in "$1" -out "$2"
  "$tool" verify -CAfile "$tmp/test.pem" -in "$2"
}
sign "$app" "$tmp/app.exe"
mv "$tmp/app.exe" "$app"
python setup.py
python verify_setup.py
sign "$setup" "$tmp/setup.exe"
mv "$tmp/test.pem" "$cert"
mv "$tmp/setup.exe" "$signed"
(cd dist && sha256sum "$stem-TestSigned-Setup.exe" "$stem-TestCertificate.pem" > "SHA256-$version-TestSigned.txt")
