#!/bin/bash
# What the release workflow makes of a tag, after mac/ci-keys.sh:
#   mac/package.sh full   mac/build/Trotzdem.zip, notarised and stapled
#   mac/package.sh store  mac/build/Trotzdem.pkg, checked by App Store Connect but not uploaded
set -euo pipefail
cd "$(dirname "$0")"
keys="$RUNNER_TEMP/keys"
export VERSION; VERSION="$(sed -E 's/^v([0-9.]+).*/\1/' <<< "$GITHUB_REF_NAME")"
export API_PRIVATE_KEYS_DIR="$keys"
app="build/$1/Trotzdem.app"
case "$1" in
  full)
    ./build.sh full
    ditto -c -k --keepParent "$app" build/notarise.zip
    notary=(--key "$keys/AuthKey_$ASC_KEY_ID.p8" --key-id "$ASC_KEY_ID" --issuer "$ASC_ISSUER_ID")
    answer="$(xcrun notarytool submit build/notarise.zip "${notary[@]}" --wait --timeout 45m --output-format json)"
    echo "$answer"
    if [ "$(plutil -extract status raw - <<< "$answer")" != Accepted ]; then
      xcrun notarytool log "$(plutil -extract id raw - <<< "$answer")" "${notary[@]}"
      exit 1
    fi
    xcrun stapler staple "$app"
    spctl --assess --type execute --verbose "$app"
    ditto -c -k --keepParent "$app" build/Trotzdem.zip
    ;;
  store)
    PROFILE="$keys/store.provisionprofile" ./build.sh store
    productbuild --component "$app" /Applications --sign "$INSTALLER" build/Trotzdem.pkg
    xcrun altool --validate-app -f build/Trotzdem.pkg -t macos --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID"
    ;;
esac
