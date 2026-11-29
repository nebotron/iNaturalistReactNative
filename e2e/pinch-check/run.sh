#!/usr/bin/env bash
# Pinches a photo in the Group Photos grid on an iOS Simulator and checks the
# recording for a frame where the photo flashes black (see pinch.py). Run on
# a Mac with Xcode, Maestro and Java, with a simulator build of the app:
#
#   e2e/pinch-check/run.sh APP OUT_DIR
set -euo pipefail
REPO="$( cd "$( dirname "$0" )/../.." && pwd )"
APP="$1"
mkdir -p "$2"
OUT="$( cd "$2" && pwd )"
CONFIG="$REPO/appstore/config.json"
conf() { python3 -c "import json,sys; c=json.load(open('$CONFIG')); print(eval(sys.argv[1]))" "$1"; }

python3 -m venv "$OUT/venv"
"$OUT/venv/bin/pip" install --quiet -r "$REPO/appstore/requirements.txt" \
  imageio-ffmpeg numpy pillow pyobjc-framework-Quartz
PY="$OUT/venv/bin/python"
mkdir -p "$OUT/media" "$OUT/debug"
"$PY" "$REPO/appstore/bin/fetch_media.py" "$CONFIG" "$OUT/media"

APP_ID="$( /usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Info.plist" )"
DEVICE="$( conf 'c["device"]' )"
RUNTIME="$( xcrun simctl list runtimes -j | python3 -c '
import json, sys
runtimes = [r for r in json.load(sys.stdin)["runtimes"] if r["platform"] == "iOS" and r["isAvailable"]]
print(sorted(runtimes, key=lambda r: [int(p) for p in r["version"].split(".")])[-1]["identifier"])' )"
UDID="$( xcrun simctl create "pinch-$$" "$DEVICE" "$RUNTIME" )"
trap 'xcrun simctl shutdown "$UDID" >/dev/null 2>&1 || true; xcrun simctl delete "$UDID" >/dev/null 2>&1 || true' EXIT
xcrun simctl boot "$UDID"
xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl ui "$UDID" appearance light
xcrun simctl location "$UDID" set "$( conf '",".join(map(str, c["location"]))' )"
xcrun simctl install "$UDID" "$APP"
for service in location-always photos camera microphone; do
  xcrun simctl privacy "$UDID" grant "$service" "$APP_ID"
done
xcrun simctl addmedia "$UDID" "$OUT"/media/*.jpg

flow() {
  local name="$1" file="$2" attempt
  for attempt in 1 2 3; do
    if maestro --device "$UDID" test -e APP_ID="$APP_ID" \
        --debug-output "$OUT/debug/$name-$attempt" "$file"; then
      return 0
    fi
  done
  return 1
}
flow onboarding "$REPO/appstore/flows/onboarding.yaml"
flow group-photos "$REPO/e2e/pinch-check/group-photos.yaml"
xcrun simctl io "$UDID" screenshot "$OUT/before-pinch.png"

# The window, without the device's bezel, is the screen: pinch.py maps the
# drag onto it
defaults write com.apple.iphonesimulator ShowChrome -bool false
open -a Simulator --args -CurrentDeviceUDID "$UDID"
sleep 8
status=0
"$PY" "$REPO/e2e/pinch-check/pinch.py" "$UDID" "$OUT" || status=$?
xcrun simctl io "$UDID" screenshot "$OUT/after-pinch.png"
exit $status
