#!/bin/bash
# Downloads the libjpeg-turbo sources the InatLosslessJpeg pod compiles into
# libjpeg-turbo/ (gitignored), checking them against the release's SHA-256.
# Does nothing when that release is already there. Run by `pod install` (see
# ios/Podfile) and ios/tests/run.sh.
set -euo pipefail
cd "$( dirname "$0" )"
version=3.1.2
sha256=8f0012234b464ce50890c490f18194f913a7b1f4e6a03d6644179fa0f867d0cf
marker=libjpeg-turbo/src/.fetched-sha256
[[ -f "$marker" && "$( cat "$marker" )" == "$sha256" ]] && exit 0

echo "Fetching libjpeg-turbo $version"
tmp=$( mktemp -d )
trap 'rm -rf "$tmp"' EXIT
curl --fail --silent --show-error --location --retry 4 --output "$tmp/source.tar.gz" \
  "https://github.com/libjpeg-turbo/libjpeg-turbo/releases/download/$version/libjpeg-turbo-$version.tar.gz"
echo "$sha256  $tmp/source.tar.gz" | shasum -a 256 -c - >/dev/null || {
  echo "libjpeg-turbo $version: the download doesn't match its checksum" >&2
  exit 1
}
top="libjpeg-turbo-$version"
tar -xzf "$tmp/source.tar.gz" -C "$tmp" "$top/src" "$top/LICENSE.md" "$top/README.ijg"
rm -rf libjpeg-turbo/src
mv "$tmp/$top/src" "$tmp/$top/LICENSE.md" "$tmp/$top/README.ijg" libjpeg-turbo/
echo "$sha256" > "$marker"
