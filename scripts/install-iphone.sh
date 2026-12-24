#!/bin/bash
# Builds this fork and installs it on the paired iPhone, signed with a free Apple account.
# A free signature lasts 7 days, so a LaunchAgent runs this every 6 hours and it reinstalls after 4 days.
# Usage: scripts/install-iphone.sh [--if-due]. LFT_TEAM_ID comes from the environment or ~/.liftosaur-iphone.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG="$HOME/.liftosaur-iphone"
STATE="$HOME/Library/Application Support/LiftosaurIphone"
STAMP="$STATE/last-install"
LOCK="$STATE/lock"
DERIVED="$ROOT/ios/build/iphone"
BUNDLE_ID="com.malorocher.liftosaur"
RENEW_AFTER_HOURS=96
WARN_AFTER_HOURS=132

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export LANG=en_US.UTF-8
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
export RCT_USE_PREBUILT_RNCORE=1 RCT_NEW_ARCH_ENABLED=1 USE_FRAMEWORKS=static NODE_ENV=production

# shellcheck source=/dev/null
[ -f "$CONFIG" ] && . "$CONFIG"
: "${LFT_TEAM_ID:?Set LFT_TEAM_ID in $CONFIG}"
# Read by babel.config.js. Empty until scripts/deploy-coach.sh has run, and the app then contacts no coach server.
export LFT_COACH_URL="${LFT_COACH_URL:-}" LFT_COACH_KEY="${LFT_COACH_KEY:-}"

mkdir -p "$STATE"
cd "$ROOT"

notify() {
  osascript -e "display notification \"$1\" with title \"Liftosaur\"" || true
}

hours_since_install() {
  [ -f "$STAMP" ] || { echo 9999; return; }
  echo $((($(date +%s) - $(stat -f %m "$STAMP")) / 3600))
}

reachable_iphone() {
  local json="$STATE/devices.json"
  xcrun devicectl list devices --json-output "$json" >/dev/null
  node -e '
    const { result } = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const phone = result.devices.find(
      (d) =>
        d.hardwareProperties?.deviceType === "iPhone" &&
        d.hardwareProperties?.reality !== "simulated" &&
        d.connectionProperties?.pairingState === "paired" &&
        d.connectionProperties?.tunnelState !== "unavailable"
    );
    if (phone) console.log(phone.identifier);
  ' "$json"
}

# Xcode keeps a profile until it expires, so a renewal has to drop the current one first.
drop_current_profiles() {
  local dir profile
  for dir in "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles" "$HOME/Library/MobileDevice/Provisioning Profiles"; do
    [ -d "$dir" ] || continue
    for profile in "$dir"/*.mobileprovision; do
      [ -f "$profile" ] || continue
      if security cms -D -i "$profile" 2>/dev/null | grep -q "<string>$LFT_TEAM_ID\.$BUNDLE_ID"; then
        rm -f "$profile"
      fi
    done
  done
}

if [ "${1:-}" = "--if-due" ] && [ "$(hours_since_install)" -lt "$RENEW_AFTER_HOURS" ]; then
  exit 0
fi

if ! mkdir "$LOCK" 2>/dev/null; then
  echo "Another install is running ($LOCK)." >&2
  exit 1
fi
trap 'rmdir "$LOCK"' EXIT

PHONE="$(reachable_iphone)"
if [ -z "$PHONE" ]; then
  echo "No reachable iPhone." >&2
  if [ "$(hours_since_install)" -ge "$WARN_AFTER_HOURS" ]; then
    notify "Signature bientôt expirée : approche ou branche ton iPhone."
  fi
  exit 1
fi
trap 'status=$?; rmdir "$LOCK"; [ "$status" -eq 0 ] || notify "Le renouvellement a échoué."' EXIT

[ -d node_modules ] || npm ci --include=dev
npm run ensure:localdomain
npm run build:theme
npm run build:markdown
cmp -s ios/Podfile.lock ios/Pods/Manifest.lock || npm run pod-install

drop_current_profiles
xcodebuild \
  -workspace ios/Liftosaur.xcworkspace \
  -scheme Liftosaur \
  -configuration Release \
  -destination 'generic/platform=iOS' \
  -derivedDataPath "$DERIVED" \
  -allowProvisioningUpdates \
  DEVELOPMENT_TEAM="$LFT_TEAM_ID" \
  SWIFT_ACTIVE_COMPILATION_CONDITIONS='$(inherited) DISABLE_OTA' \
  build

xcrun devicectl device install app --device "$PHONE" "$DERIVED/Build/Products/Release-iphoneos/Liftosaur.app"
touch "$STAMP"
echo "Installed on the iPhone."
