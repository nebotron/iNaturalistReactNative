#!/bin/bash
# Prints a hash of everything the native half of a TestFlight build is made
# from, so testflight-ios.yml can reuse an earlier build's native archive when
# only JavaScript has changed since. Run it from a clean checkout.
#
# It covers every tracked file except those listed here, so a file this list
# doesn't know about means a full native build, not a stale binary. Only list
# paths that can't affect anything in the .app but main.jsbundle and assets/.
#
# Fonts, models and data that Xcode copies into the .app as they are count by
# name only: `ios_release.sh finish` replaces them with this commit's, so new
# contents don't need a compile. Adding, renaming or removing one does.
#   --resources  lists those files
#   --list       lists every file that counts, by contents or by name
#
# DOTENV_BASE64 and GOOGLE_SERVICE_INFO_PRODUCTION_BASE64 are compiled in, and
# ASC_KEY_BASE64 encrypts the archive (ios_release.sh).
set -euo pipefail
cd "$( git rev-parse --show-toplevel )"

resources='^(assets/fonts/[^/]*\.ttf|ios/iNaturalistReactNative/[^/]*\.(onnx|data[0-9]+|bin))$'
if [ "${1:-}" = "--resources" ]; then
  git ls-tree -r --name-only HEAD | grep -E "$resources"
  exit
fi

js_only='^(src|tests|__mocks__|e2e|agent-docs|android|appstore|fastlane|flow-typed|\.claude|\.husky|\.vscode)/'
js_only+='|^(index\.js|global\.css|(babel|metro|tailwind)\.config\.js|jest\.config\.ts|tsconfig\.json)$'
# Records the fonts' hashes for react-native-asset; nothing in a build reads it
js_only+='|^ios/link-assets-manifest\.json$'
js_only+='|^(nativewind-env\.d\.ts|react-native-logs\.config\.ts|\.eslintrc\.js|\.gitignore|[^/]*\.md)$'
# Of scripts/ and .github/, only these take part in the native build
native='^(scripts/add-example-model\.js|\.github/scripts/ios_release\.sh|\.github/workflows/testflight-ios-build\.yml)$'

files=$( git ls-tree -r HEAD | awk -F'\t' -v js_only="${js_only//\\/\\\\}" -v native="${native//\\/\\\\}" \
  -v resources="${resources//\\/\\\\}" '
  $2 ~ native { print; next }
  $2 ~ resources { print "resource\t" $2; next }
  $2 ~ /^(scripts|\.github)\// || $2 ~ js_only { next }
  { print }' )
[ "$( wc -l <<< "$files" )" -gt 50 ] || { echo "Too few native files; is the list broken?" >&2; exit 1; }
[ "${1:-}" = "--list" ] && { cut -f2 <<< "$files"; exit 0; }

: "${DOTENV_BASE64:?}" "${GOOGLE_SERVICE_INFO_PRODUCTION_BASE64:?}" "${ASC_KEY_BASE64:?}"
{
  echo "$files"
  printf '%s\n' "$DOTENV_BASE64" "$GOOGLE_SERVICE_INFO_PRODUCTION_BASE64" "$ASC_KEY_BASE64"
} | sha256sum | cut -c1-40
