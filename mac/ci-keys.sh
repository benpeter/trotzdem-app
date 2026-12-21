#!/bin/bash
# On a CI runner: put the named certificates (base64 .p12 files in the environment) into a keychain of their
# own, and the API key and store profile into files. --remove deletes them again.
set -euo pipefail
umask 077
keys="${RUNNER_TEMP:?only on a CI runner}/keys"
chain="$keys/release.keychain-db"
if [ "${1:-}" = --remove ]; then
  security delete-keychain "$chain" 2>/dev/null || true
  rm -rf "$keys"
  exit
fi
mkdir -p "$keys"
pass="$(uuidgen)"
security create-keychain -p "$pass" "$chain"
security set-keychain-settings -lut 7200 "$chain"
security unlock-keychain -p "$pass" "$chain"
for name in "$@"; do
  [ -n "${!name:-}" ] || { echo "the secret $name is not set" >&2; exit 1; }
  printf %s "${!name}" | base64 --decode > "$keys/cert.p12"
  security import "$keys/cert.p12" -k "$chain" -P "$APPLE_P12_PASSWORD" -T /usr/bin/codesign -T /usr/bin/productbuild >/dev/null
  rm "$keys/cert.p12"
done
# Apple's intermediates, which make the certificates valid.
for ca in DeveloperIDG2CA AppleWWDRCAG3; do
  curl -fsSL "https://www.apple.com/certificateauthority/$ca.cer" -o "$keys/$ca.cer"
  security import "$keys/$ca.cer" -k "$chain" >/dev/null 2>&1 || true
done
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$pass" "$chain" >/dev/null
security list-keychains -d user -s "$chain" login.keychain-db
printf %s "$ASC_KEY_P8" | base64 --decode > "$keys/AuthKey_$ASC_KEY_ID.p8"
[ -z "${APPLE_STORE_PROFILE:-}" ] || printf %s "$APPLE_STORE_PROFILE" | base64 --decode > "$keys/store.provisionprofile"
