#!/bin/bash
# Build mac/build/Trotzdem.app. TRO_VAULT and TRO_PORT pick the vault and gateway port (defaults: ~/vault, 47821).
# TRO_SIGN_IDENTITY signs with a certificate instead of ad hoc, so macOS keeps Trotzdem's Reminders access
# across builds (an ad-hoc build is a new app to it).
set -euo pipefail
cd "$(dirname "$0")"
repo="$(cd .. && pwd)"
app=build/Trotzdem.app
vault="${TRO_VAULT:-${OBSIDIAN_VAULT:-$HOME/vault}}"
port="${TRO_PORT:-47821}"

rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp Info.plist "$app/Contents/Info.plist"
python3 -c 'import json, sys; print(json.dumps({"repo": sys.argv[1], "vault": sys.argv[2], "port": int(sys.argv[3])}))' \
  "$repo" "$vault" "$port" > "$app/Contents/Resources/config.json"
iconset="$(mktemp -d)/AppIcon.iconset"
mkdir -p "$iconset"
swift icon.swift "$iconset/icon_512x512@2x.png"
for n in 16 32 128 256 512; do
  sips -z $n $n "$iconset/icon_512x512@2x.png" --out "$iconset/icon_${n}x${n}.png" >/dev/null
  sips -z $((n * 2)) $((n * 2)) "$iconset/icon_512x512@2x.png" --out "$iconset/icon_${n}x${n}@2x.png" >/dev/null
done
iconutil -c icns "$iconset" -o "$app/Contents/Resources/AppIcon.icns"
swiftc -O -swift-version 5 -target arm64-apple-macos14.0 main.swift slack.swift -o "$app/Contents/MacOS/Trotzdem"
swiftc -O -swift-version 5 -target arm64-apple-macos14.0 reminders.swift -o "$app/Contents/MacOS/tro-reminders"
identity="${TRO_SIGN_IDENTITY:--}"
codesign --force --sign "$identity" "$app/Contents/MacOS/tro-reminders" 2>/dev/null
codesign --force --sign "$identity" "$app" 2>/dev/null
echo "$(pwd)/$app (vault $vault, port $port)"
