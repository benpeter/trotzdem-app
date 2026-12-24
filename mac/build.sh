#!/bin/bash
# Build Trotzdem.app with all it needs inside: mac/build.sh full|store -> mac/build/<edition>/Trotzdem.app
#   full   the download: every feature, com.benpeter.tro
#   store  the App Store edition: sandboxed, without Slack, com.benpeter.trotzdem
# Run npm ci first. In the environment:
#   SIGN              the certificate to sign with (default: ad hoc; macOS then asks for its permissions again after each build)
#   PROFILE           the provisioning profile to put into the store edition
#   VERSION, BUILD    version (0.1.0) and build number (1)
#   TROTZDEM_ID, TROTZDEM_PORT, TROTZDEM_DATA, TROTZDEM_SCHEME
#                     another bundle id, port, data folder and link scheme, for a build next to one in use
#   TROTZDEM_GATEWAY  a checkout to serve server, core and web from while working on them (full only)
set -euo pipefail
cd "$(dirname "$0")"
edition="${1:-}"
case "$edition" in
  full)  id=com.benpeter.tro; port=47821; data=TRO ;;
  store) id=com.benpeter.trotzdem; port=47823; data=Trotzdem ;;
  *) sed -n 2,14p "$0"; exit 1 ;;
esac
id="${TROTZDEM_ID:-$id}"; port="${TROTZDEM_PORT:-$port}"; data="${TROTZDEM_DATA:-$data}"
sign="${SIGN:--}"
modules=../node_modules

# Fixed downloads, checked and kept in build/cache.
cache="$PWD/build/cache"
fetch() { # <sha256> <url> <file>
  mkdir -p "$(dirname "$cache/$3")"
  [ -f "$cache/$3" ] || curl -fsSL --retry 3 "$2" -o "$cache/$3"
  echo "$1  $cache/$3" | shasum -a 256 -c - >/dev/null || { rm "$cache/$3"; echo "$3: wrong checksum" >&2; exit 1; }
}
node=node-v24.22.1-darwin-arm64
fetch 89c682593d76cd44233fa53b1563264e7de9cbb189cad169135c5b4fadfbc0a7 "https://nodejs.org/dist/v24.22.1/$node.tar.gz" "$node.tar.gz"
e5=models/Xenova/multilingual-e5-small
hf=https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78
fetch cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1 "$hf/config.json" "$e5/config.json"
fetch 0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39 "$hf/tokenizer.json" "$e5/tokenizer.json"
fetch a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b "$hf/tokenizer_config.json" "$e5/tokenizer_config.json"
fetch f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193 "$hf/onnx/model_quantized.onnx" "$e5/onnx/model_quantized.onnx"

app="build/$edition/Trotzdem.app"
rm -rf "$app"
macos="$app/Contents/MacOS"; res="$app/Contents/Resources"
mkdir -p "$macos" "$res/gateway/node_modules"

# The gateway, and of its packages what it loads.
cp -R ../server ../core ../web ../package.json "$res/gateway/"
# The App Store updates its edition: nothing in it may do that by itself.
if [ "$edition" = store ]; then
  rm "$res/gateway/server/update.js" "$res/gateway/server/swap.js"
  # Nor may it load code that isn't in it: plugins are left out whole, with the lines that lead to them.
  rm -r "$res/gateway/server/plugins" "$res/gateway/web/plugins.js"
  find "$res/gateway" -name '*.js' -not -path '*/node_modules/*' -exec sed -i '' '/\/\/ Download only, from here$/,/\/\/ to here\.$/d; /\/\/ download only$/d' {} +
fi
cp -R "$cache/models" "$res/models"
pack() { # <package> <path>...
  local from="$modules/$1" to="$res/gateway/node_modules/$1"; shift
  for path in package.json "$@"; do
    mkdir -p "$(dirname "$to/$path")"
    cp -R "$from/$path" "$to/$path"
  done
}
ort=bin/napi-v6/darwin/arm64
pack @huggingface/transformers dist/transformers.node.mjs
pack onnxruntime-node dist "$ort/onnxruntime_binding.node" "$ort/libonnxruntime.1.dylib"
pack onnxruntime-common dist/cjs dist/esm
pack rrule dist/es5/rrule.js
pack tslib tslib.js
cp -R sharp "$res/gateway/node_modules/sharp"
find "$res/gateway" -name '*.map' -delete

# The licence, and those of what ships.
cp ../LICENSE "$res/LICENSE.txt"
cp welcome.html "$res/"
licences="$(mktemp -d)"
tar -xzf "$cache/$node.tar.gz" -C "$licences" "$node/LICENSE" "$node/bin/node"
mv "$licences/$node/bin/node" "$macos/node"
{
  echo "Trotzdem is free software under the GNU General Public License, version 3 (LICENSE.txt next to this file)."
  echo "Its source code: https://github.com/benpeter/trotzdem-app"
  echo "It ships with the following software and data."
  notice() { printf '\n\n%s\n%s\n\n' "================ $1 ================" "$2"; cat "$3"; }
  notice "Node.js 24.22.1" "https://nodejs.org" "$licences/$node/LICENSE"
  for p in @huggingface/transformers @huggingface/jinja @huggingface/tokenizers rrule tslib; do
    notice "$p" "https://www.npmjs.com/package/$p" "$(ls "$modules/$p"/LICEN[CS]E* | head -1)"
  done
  notice "onnxruntime 1.30.0" "https://onnxruntime.ai" licences/onnxruntime.txt
  notice "Third-party notices of onnxruntime" "" licences/onnxruntime-third-party.txt
  notice "multilingual-e5-small" "https://huggingface.co/intfloat/multilingual-e5-small, as converted by https://huggingface.co/Xenova/multilingual-e5-small" licences/multilingual-e5-small.txt
  notice "obsidian-tasks" "Trotzdem reads and changes task lines by its rules: https://github.com/obsidian-tasks-group/obsidian-tasks" licences/obsidian-tasks.txt
  notice "Octicons 19.44.0" "https://github.com/primer/octicons" licences/octicons.txt
} > "$res/NOTICES.txt"

cp Info.plist "$app/Contents/Info.plist"
plist() { plutil -replace "$1" "$2" "$3" "$app/Contents/Info.plist"; }
plist CFBundleIdentifier -string "$id"
plist CFBundleShortVersionString -string "${VERSION:-0.1.0}"
plist CFBundleVersion -string "${BUILD:-1}"
plist CFBundleURLTypes.0.CFBundleURLName -string "$id.task"
plist CFBundleURLTypes.0.CFBundleURLSchemes -json "[\"${TROTZDEM_SCHEME:-tro}\"]"
plist BuildMachineOSBuild -string "$(sw_vers -buildVersion)"
plist DTPlatformName -string macosx
plist DTPlatformVersion -string "$(xcrun --sdk macosx --show-sdk-version)"
plist DTSDKName -string "macosx$(xcrun --sdk macosx --show-sdk-version)"
plist DTSDKBuild -string "$(xcrun --sdk macosx --show-sdk-build-version)"
plist DTXcode -string "$(xcodebuild -version | awk 'NR==1 { split($2, v, "."); printf "%02d%d%d", v[1], v[2], v[3] }')"
plist DTXcodeBuild -string "$(xcodebuild -version | awk 'NR==2 { print $3 }')"
python3 - "$edition" "$port" "$data" "${TROTZDEM_GATEWAY:-}" > "$res/config.json" <<'PY'
import json, sys
edition, port, data, gateway = sys.argv[1:]
print(json.dumps({'store': edition == 'store', 'port': int(port), 'data': data, **({'gateway': gateway} if gateway else {})}))
PY

iconset="$(mktemp -d)/AppIcon.iconset"
mkdir -p "$iconset"
swift icon.swift "$iconset/icon_512x512@2x.png"
for n in 16 32 128 256 512; do
  sips -z $n $n "$iconset/icon_512x512@2x.png" --out "$iconset/icon_${n}x${n}.png" >/dev/null
  sips -z $((n * 2)) $((n * 2)) "$iconset/icon_512x512@2x.png" --out "$iconset/icon_${n}x${n}@2x.png" >/dev/null
done
iconutil -c icns "$iconset" -o "$res/AppIcon.icns"

target=arm64-apple-macos14.0
swift=(swiftc -O -swift-version 5 -target "$target")
sources=("$PWD/main.swift" "$PWD/intents.swift" "$PWD/focus.swift" "$PWD/text-size.swift" "$PWD/notice.swift" "$PWD/presence.swift" "$PWD/window.swift")
if [ "$edition" = store ]; then define=(-D STORE); else define=(); sources+=("$PWD/slack.swift" "$PWD/huddle.swift" "$PWD/selection.swift"); fi
values="$(mktemp -d)"
# The compiler writes down what intents.swift declares, and Xcode's tools make of it what Shortcuts, Spotlight
# and Siri read (Metadata.appintents): the steps Xcode takes when it builds an app.
echo '["AppIntent", "AppShortcutsProvider", "DynamicOptionsProvider"]' > "$values/protocols.json"
"${swift[@]}" ${define[@]+"${define[@]}"} -module-name Trotzdem -whole-module-optimization -emit-const-values-path "$values/Trotzdem.swiftconstvalues" \
  -Xfrontend -const-gather-protocols-file -Xfrontend "$values/protocols.json" "${sources[@]}" -o "$macos/Trotzdem"
printf '%s\n' "${sources[@]}" > "$values/sources"
echo "$values/Trotzdem.swiftconstvalues" > "$values/list"
cp -R strings/ "$res/"
xcrun appintentsmetadataprocessor --output "$res" --toolchain-dir "$(xcode-select -p)/Toolchains/XcodeDefault.xctoolchain" \
  --module-name Trotzdem --bundle-identifier "$id" --binary-file "$macos/Trotzdem" --sdk-root "$(xcrun --sdk macosx --show-sdk-path)" \
  --xcode-version "$(plutil -extract DTXcodeBuild raw "$app/Contents/Info.plist")" --platform-family macOS --deployment-target 14.0 \
  --target-triple "$target" --source-file-list "$values/sources" --swift-const-vals-list "$values/list" \
  --compile-time-extraction --deployment-aware-processing --force
xcrun appintentsnltrainingprocessor --infoplist-path "$app/Contents/Info.plist" --temp-dir-path "$values/ssu" --bundle-id "$id" \
  --product-path "$res" --extracted-metadata-path "$res/Metadata.appintents" --archive-ssu-assets
"${swift[@]}" -parse-as-library reminders.swift places.swift -o "$macos/tro-reminders"
"${swift[@]}" calendar.swift -o "$macos/tro-calendar"
"${swift[@]}" keychain.swift -o "$macos/tro-keychain"

# From the inside out. The hardened runtime, which notarisation wants, needs one team for all, so not ad hoc.
[ -z "${PROFILE:-}" ] || cp "$PROFILE" "$app/Contents/embedded.provisionprofile"
xattr -cr "$app"
chmod -R u+w,go+rX "$app"
code() { # <entitlements or -> <file>
  local with=(--force --sign "$sign")
  [ "$1" = - ] || with+=(--entitlements "$1")
  [ "$sign" = - ] || with+=(--timestamp)
  [ "$sign" = - ] || [ "$edition" = store ] || with+=(--options runtime)
  codesign "${with[@]}" "$2"
}
code - "$res/gateway/node_modules/onnxruntime-node/$ort/libonnxruntime.1.dylib"
code - "$res/gateway/node_modules/onnxruntime-node/$ort/onnxruntime_binding.node"
main=entitlements/full.plist
if [ "$edition" = store ]; then
  code entitlements/store-child.plist "$macos/node"
  code entitlements/store-child.plist "$macos/tro-reminders"
  code entitlements/store-child.plist "$macos/tro-calendar"
  code entitlements/store-child.plist "$macos/tro-keychain"
  main="$(mktemp)"
  cp entitlements/store.plist "$main"
  if [ -n "${PROFILE:-}" ]; then
    team="$(security cms -D -i "$PROFILE" | plutil -extract TeamIdentifier.0 raw -)"
    plutil -replace 'com\.apple\.application-identifier' -string "$team.$id" "$main"
    plutil -replace 'com\.apple\.developer\.team-identifier' -string "$team" "$main"
  fi
else
  code entitlements/full-node.plist "$macos/node"
  code entitlements/full.plist "$macos/tro-reminders"
  code entitlements/full.plist "$macos/tro-calendar"
  code - "$macos/tro-keychain"
fi
code "$main" "$app"
echo "$PWD/$app ($id, port $port, $(du -sh "$app" | cut -f1 | tr -d ' '))"
