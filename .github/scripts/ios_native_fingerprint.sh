#!/bin/bash
# Prints a hash of everything the native half of a TestFlight build is made
# from, so testflight-ios.yml can reuse an earlier build's native archive when
# only JavaScript has changed since. Run it from a clean checkout.
#
# It covers every tracked file except those listed here, so a file this list
# doesn't know about means a full native build, not a stale binary. Only list
# paths that can't affect anything in the .app but main.jsbundle and assets/.
#
# DOTENV_BASE64 and GOOGLE_SERVICE_INFO_PRODUCTION_BASE64 are compiled in, and
# ASC_KEY_BASE64 encrypts the archive (ios_release.sh).
set -euo pipefail
: "${DOTENV_BASE64:?}" "${GOOGLE_SERVICE_INFO_PRODUCTION_BASE64:?}" "${ASC_KEY_BASE64:?}"
cd "$( git rev-parse --show-toplevel )"

js_only='^(src|tests|__mocks__|e2e|agent-docs|android|appstore|fastlane|flow-typed|\.claude|\.husky|\.vscode)/'
js_only+='|^(index\.js|global\.css|(babel|metro|tailwind)\.config\.js|jest\.config\.ts|tsconfig\.json)$'
js_only+='|^(nativewind-env\.d\.ts|react-native-logs\.config\.ts|\.eslintrc\.js|\.gitignore|[^/]*\.md)$'
# Of scripts/ and .github/, only these take part in the native build
native='^(scripts/add-example-model\.js|\.github/scripts/ios_release\.sh|\.github/workflows/testflight-ios-build\.yml)$'

files=$( git ls-tree -r HEAD | awk -F'\t' -v js_only="${js_only//\\/\\\\}" -v native="${native//\\/\\\\}" '
  $2 ~ native { print; next }
  $2 ~ /^(scripts|\.github)\// || $2 ~ js_only { next }
  { print }' )
[ "$( wc -l <<< "$files" )" -gt 50 ] || { echo "Too few native files; is the list broken?" >&2; exit 1; }
[ "${1:-}" = "--list" ] && { cut -f2 <<< "$files"; exit 0; }

{
  echo "$files"
  printf '%s\n' "$DOTENV_BASE64" "$GOOGLE_SERVICE_INFO_PRODUCTION_BASE64" "$ASC_KEY_BASE64"
} | sha256sum | cut -c1-40
