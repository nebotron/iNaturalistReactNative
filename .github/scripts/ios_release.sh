#!/bin/bash
# The parts of a TestFlight build that a full build and a repack of an earlier
# build's native code share (testflight-ios-build.yml). Runs on a Mac.
#
#   signing       install the App Store Connect key and signing certificates
#   build-number  pick this build's number
#   symbols       write the archive's symbol table, then drop its dSYMs
#   pack          encrypt the native archive, without JavaScript, for the cache
#   unpack        the reverse
#   finish        add the JS bundle, this commit's fonts and models, and the
#                 build number to the archive and sign it
#   export        upload the archive, or with UPLOAD=false check the .ipa
#
# The archive is made unsigned and without JavaScript, so the same one can carry
# any later bundle. The .env and GoogleService-Info values are compiled into it,
# and caches of a public repo aren't private, hence the encryption.
set -euo pipefail

: "${ARCHIVE_PATH:?}" "${RUNNER_TEMP:?}"
APP="$ARCHIVE_PATH/Products/Applications/iNaturalistReactNative.app"
APPEX="$APP/PlugIns/iNaturalistReactNative-ShareExtension.appex"
WIDGET="$APP/PlugIns/iNaturalistReactNative-ProgressWidget.appex"
JS=ios/build/js
NATIVE=ios/build/native
SYMBOLS="$RUNNER_TEMP/symbols"
plist() { /usr/libexec/PlistBuddy -c "$1" "$2"; }
cipher() { openssl enc "$@" -aes-256-cbc -md sha256 -pbkdf2 -iter 100000 -pass env:ASC_KEY_BASE64; }

signing() {
  # altool and xcodebuild both look for the key in ~/.appstoreconnect
  mkdir -p "$HOME/.appstoreconnect/private_keys"
  printf '%s' "$ASC_KEY_BASE64" | base64 --decode \
    > "$HOME/.appstoreconnect/private_keys/AuthKey_$ASC_KEY_ID.p8"
  if [ -z "${DIST_CERT_P12_BASE64:-}" ]; then
    echo "::warning::No DIST_CERT_P12_BASE64 secret; xcodebuild will create a new certificate"
    return
  fi
  # A throwaway keychain holding the reusable certificates, which xcodebuild
  # then finds instead of creating new ones
  local keychain="$RUNNER_TEMP/signing.keychain-db" password
  password=$( uuidgen )
  printf '%s' "$DIST_CERT_P12_BASE64" | base64 --decode > "$RUNNER_TEMP/dist.p12"
  security create-keychain -p "$password" "$keychain"
  security set-keychain-settings -lut 21600 "$keychain"
  security unlock-keychain -p "$password" "$keychain"
  security import "$RUNNER_TEMP/dist.p12" -P "$DIST_CERT_PASSWORD" \
    -A -t cert -f pkcs12 -k "$keychain"
  security set-key-partition-list -S apple-tool:,apple: -k "$password" "$keychain" > /dev/null
  # shellcheck disable=SC2046
  security list-keychains -d user -s "$keychain" $( security list-keychains -d user | tr -d '"' )
  rm "$RUNNER_TEMP/dist.p12"
}

# A UTC timestamp is unique and always increasing, so no bump gets committed
build_number() {
  echo "BUILD_NUMBER=$( date -u +%Y.%m%d.%H%M%S )" >> "$GITHUB_ENV"
}

# The dSYM's function table, demangled and gzipped, is a few MB rather than the
# dSYM's hundreds, and is all scripts/symbolicate.py needs to name the frames in
# crash logs and MetricKit stacks
symbols() {
  mkdir -p "$NATIVE"
  xcrun nm -n -U "$ARCHIVE_PATH/dSYMs/iNaturalistReactNative.app.dSYM/Contents/Resources/DWARF/iNaturalistReactNative" \
    | c++filt | xcrun swift-demangle --simplified | gzip -9 > "$NATIVE/symbols.txt.gz"
  rm -rf "$ARCHIVE_PATH/dSYMs"
  echo "$BUILD_NUMBER" > "$NATIVE/build"
  # finish changes the archive in place, so keep a copy-on-write clone to pack
  cp -cR "$ARCHIVE_PATH" "$NATIVE/app.xcarchive"
}

pack() {
  tar -C "$NATIVE" -cf - app.xcarchive symbols.txt.gz build | zstd -T0 -6 -q \
    | cipher -salt > "$NATIVE/archive.enc"
  ls -lh "$NATIVE/archive.enc"
}

unpack() {
  cipher -d < "$NATIVE/archive.enc" | zstd -d -q | tar -C "$NATIVE" -xf -
  mkdir -p "$( dirname "$ARCHIVE_PATH" )"
  mv "$NATIVE/app.xcarchive" "$ARCHIVE_PATH"
  # find_build_run.py reads this line to find the commit the native code is from
  echo "Native code from build $( cat "$NATIVE/build" )"
}

entitlements() { # FILE BUNDLE_ID OUT
  sed -e "s/\$(TeamIdentifierPrefix)/$TEAM_ID./g" -e "s/\$(CFBundleIdentifier)/$2/g" "$1" > "$3"
  # shellcheck disable=SC2016
  if grep -F '$(' "$3"; then
    echo "::error::$1 uses a variable ios_release.sh doesn't expand"
    exit 1
  fi
  plist "Add :application-identifier string $TEAM_ID.$2" "$3"
  plist "Add :com.apple.developer.team-identifier string $TEAM_ID" "$3"
}

finish() {
  [ "$( cat "$JS/commit" )" = "$( git rev-parse HEAD )" ] \
    || { echo "::error::The JS bundle is from another commit"; exit 1; }
  [ ! -e "$APP/main.jsbundle" ] && [ ! -e "$APP/assets" ] \
    || { echo "::error::The native archive already holds a JS bundle"; exit 1; }
  cp "$JS/app/main.jsbundle" "$APP/"
  cp -R "$JS/app/assets" "$APP/"

  # The archive may be from a commit with older fonts, models or data
  # (ios_native_fingerprint.sh). The extension has the icon font too.
  local resources file bundle copies
  resources=$( .github/scripts/ios_native_fingerprint.sh --resources )
  while IFS= read -r file; do
    copies=0
    for bundle in "$APP" "$APPEX"; do
      [ -e "$bundle/${file##*/}" ] || continue
      cp "$file" "$bundle/"
      copies=$(( copies + 1 ))
    done
    [ "$copies" -gt 0 ] || { echo "::error::The archive has no ${file##*/}"; exit 1; }
  done <<< "$resources"

  plist "Set :CFBundleVersion $BUILD_NUMBER" "$APP/Info.plist"
  plist "Set :CFBundleVersion $BUILD_NUMBER" "$APPEX/Info.plist"
  plist "Set :CFBundleVersion $BUILD_NUMBER" "$WIDGET/Info.plist"
  plist "Set :ApplicationProperties:CFBundleVersion $BUILD_NUMBER" "$ARCHIVE_PATH/Info.plist"

  # The export signs again for distribution, but reads the entitlements to ask
  # for from this signature. An archive exported unsigned loses them.
  local identity target bundle_id
  identity=$( security find-identity -v -p codesigning | awk '/^ *1\)/ { print $2 }' )
  for target in "$APP"/Frameworks/*; do
    [ -e "$target" ] && codesign --force --sign "${identity:--}" "$target"
  done
  bundle_id=$( plist "Print :CFBundleIdentifier" "$APPEX/Info.plist" )
  entitlements ios/iNaturalistReactNative-ShareExtension/iNaturalistReactNative-ShareExtension.entitlements \
    "$bundle_id" "$RUNNER_TEMP/appex.entitlements"
  codesign --force --sign "${identity:--}" --entitlements "$RUNNER_TEMP/appex.entitlements" "$APPEX"
  # The widget has no entitlements beyond the ones every target gets
  bundle_id=$( plist "Print :CFBundleIdentifier" "$WIDGET/Info.plist" )
  echo '<plist version="1.0"><dict></dict></plist>' > "$RUNNER_TEMP/none.entitlements"
  entitlements "$RUNNER_TEMP/none.entitlements" "$bundle_id" "$RUNNER_TEMP/widget.entitlements"
  codesign --force --sign "${identity:--}" --entitlements "$RUNNER_TEMP/widget.entitlements" "$WIDGET"
  bundle_id=$( plist "Print :CFBundleIdentifier" "$APP/Info.plist" )
  entitlements ios/iNaturalistReactNative/iNaturalistReactNativeFork.entitlements \
    "$bundle_id" "$RUNNER_TEMP/app.entitlements"
  codesign --force --sign "${identity:--}" --entitlements "$RUNNER_TEMP/app.entitlements" "$APP"
  codesign --verify --deep --strict "$APP"

  # For the symbols-<build> artifact
  mkdir -p "$SYMBOLS"
  cp "$NATIVE/symbols.txt.gz" "$SYMBOLS/$BUILD_NUMBER.txt.gz"
  cp "$JS/main.jsbundle.map.gz" "$SYMBOLS/$BUILD_NUMBER.jsbundle.map.gz"
}

# destination=upload has the export sign the IPA and send it to App Store
# Connect itself, saving a separate altool upload's repackaging pass.
export_archive() {
  local options="$RUNNER_TEMP/ExportOptions.plist" out="$RUNNER_TEMP/export" destination=upload
  [ "${UPLOAD:-true}" = "false" ] && destination="export"
  cat > "$options" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key>
  <string>app-store-connect</string>
  <key>destination</key>
  <string>$destination</string>
  <key>teamID</key>
  <string>$TEAM_ID</string>
  <key>signingStyle</key>
  <string>automatic</string>
  <key>uploadSymbols</key>
  <false/>
  <key>manageAppVersionAndBuildNumber</key>
  <false/>
</dict>
</plist>
PLIST
  xcodebuild -exportArchive \
    -archivePath "$ARCHIVE_PATH" \
    -exportPath "$out" \
    -exportOptionsPlist "$options" \
    -allowProvisioningUpdates \
    -authenticationKeyPath "$HOME/.appstoreconnect/private_keys/AuthKey_$ASC_KEY_ID.p8" \
    -authenticationKeyID "$ASC_KEY_ID" \
    -authenticationKeyIssuerID "$ASC_ISSUER_ID"
  if [ "$destination" = upload ]; then
    echo "Uploaded build $BUILD_NUMBER to TestFlight" >> "$GITHUB_STEP_SUMMARY"
    return
  fi

  # A dry run: show what would have been uploaded, and fail if it's incomplete
  local app target
  unzip -q "$out"/*.ipa -d "$out"
  app=$( echo "$out"/Payload/*.app )
  ls -l "$out"/*.ipa "$app/main.jsbundle"
  find "$app/assets" -type f | wc -l
  for target in "$app" "$app"/PlugIns/*.appex; do
    codesign --verify --strict "$target"
    [ "$( plist "Print :CFBundleVersion" "$target/Info.plist" )" = "$BUILD_NUMBER" ]
    codesign -d --verbose=2 "$target" 2>&1 | grep -E "^(Identifier|Authority|TeamIdentifier)"
    codesign -d --entitlements - --xml "$target" 2>/dev/null | plutil -convert xml1 -o "$out/signed.plist" -
    cat "$out/signed.plist"
    [[ "$target" = *ProgressWidget.appex ]] \
      || grep -q com.apple.security.application-groups "$out/signed.plist"
    [[ "$target" = *.appex ]] \
      || grep -q com.apple.developer.ubiquity-kvstore-identifier "$out/signed.plist"
  done
  echo "Dry run of build $BUILD_NUMBER: exported, not uploaded" >> "$GITHUB_STEP_SUMMARY"
}

case "${1:-}" in
  signing|symbols|pack|unpack|finish) "$1" ;;
  build-number) build_number ;;
  export) export_archive ;;
  *) echo "unknown command: ${1:-}" >&2; exit 2 ;;
esac
