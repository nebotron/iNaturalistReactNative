#!/bin/bash
# Builds the iOS release JS bundle into ios/build/js, on Linux or a Mac, the way
# react-native-xcode.sh does inside an Xcode build:
#   app/main.jsbundle, app/assets  go into the .app (ios_release.sh finish)
#   main.jsbundle.map.gz           names JS profile frames (scripts/symbolicate.py --js)
#   commit                         what it was built from
# METRO_CACHE_DIR, read by metro.config.js, keeps Metro's transforms between runs.
set -euo pipefail
cd "$( git rev-parse --show-toplevel )"
out=ios/build/js
work=$( mktemp -d )
trap 'rm -rf "$work"' EXIT
rm -rf "$out"
mkdir -p "$out/app"

node node_modules/react-native/scripts/bundle.js bundle \
  --entry-file index.js --platform ios --dev false --minify false \
  --bundle-output "$work/main.jsbundle" \
  --sourcemap-output "$work/main.jsbundle.map" \
  --assets-dest "$out/app" \
  --config-cmd "node node_modules/react-native/cli.js config"

case "$( uname )" in Darwin) host=osx-bin ;; *) host=linux64-bin ;; esac
# Its warnings about undeclared globals run to thousands of lines
"node_modules/hermes-compiler/hermesc/$host/hermesc" -emit-binary -O -w \
  -out "$out/app/main.jsbundle" "$work/main.jsbundle"
gzip -9 -c "$work/main.jsbundle.map" > "$out/main.jsbundle.map.gz"
git rev-parse HEAD > "$out/commit"
test -s "$out/app/main.jsbundle"
test -d "$out/app/assets"
du -sh "$out"
