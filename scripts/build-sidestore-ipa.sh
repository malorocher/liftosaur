#!/bin/bash
# Builds Liftosaur.ipa for SideStore, which re-signs it with a free Apple account.
#
# The build is unsigned, then ad-hoc signed only to carry the app group entitlement: SideStore reads
# it from the binaries and registers the group. DISABLE_OTA keeps this fork's JS from being replaced
# by the official bundle from liftosaur.com.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

DERIVED="$ROOT/ios/build/sidestore"
OUT="$ROOT/output"
IPA="$OUT/Liftosaur.ipa"
ENTITLEMENTS="$ROOT/ios/sidestore/SideStore.entitlements"

[ -d node_modules ] || npm ci
npm run ensure:localdomain
npm run build:theme
npm run build:markdown
npm run pod-install

NODE_ENV=production RCT_USE_PREBUILT_RNCORE=1 RCT_NEW_ARCH_ENABLED=1 USE_FRAMEWORKS=static xcodebuild \
  -workspace ios/Liftosaur.xcworkspace \
  -scheme Liftosaur \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -derivedDataPath "$DERIVED" \
  CODE_SIGNING_ALLOWED=NO \
  SWIFT_ACTIVE_COMPILATION_CONDITIONS='$(inherited) DISABLE_OTA' \
  build

APP="$DERIVED/Build/Products/Release-iphoneos/Liftosaur.app"
WIDGET="$APP/PlugIns/LiftosaurWorkoutWidgetExtension.appex"
for required in "$APP/main.jsbundle" "$WIDGET"; do
  [ -e "$required" ] || { echo "ERROR: missing $required" >&2; exit 1; }
done

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/Payload" "$OUT"
ditto "$APP" "$STAGE/Payload/Liftosaur.app"
APP="$STAGE/Payload/Liftosaur.app"

find "$APP/Frameworks" -maxdepth 1 \( -name '*.framework' -o -name '*.dylib' \) -print0 2>/dev/null |
  while IFS= read -r -d '' item; do codesign --force --sign - "$item"; done
codesign --force --sign - --entitlements "$ENTITLEMENTS" "$APP/PlugIns/LiftosaurWorkoutWidgetExtension.appex"
codesign --force --sign - --entitlements "$ENTITLEMENTS" "$APP"

rm -f "$IPA"
(cd "$STAGE" && zip -qry "$IPA" Payload)
echo "Built $IPA"
