#!/bin/bash
# Compiles and runs each ios/tests/*Test.m (and *Test.mm, as C++17) on a Mac, against the app's native
# sources in ios/iNaturalistReactNative, with AddressSanitizer, after running
# the Clang static analyzer over it (which flags nil passed where a value is
# required). Needs only Xcode's command line tools, not a build of the app.
# A test that needs more than the app's headers lists its include paths and
# sources in <Test>.sources (see LosslessJpegCropTest.sources).
#   ios/tests/run.sh                    # every test
#   ios/tests/run.sh AudioClipWriter    # tests whose name contains this
set -euo pipefail
cd "$( dirname "$0" )"
src=../iNaturalistReactNative
# LosslessJpegCropTest compiles these
../vendor/InatLosslessJpeg/fetch-libjpeg-turbo.sh
out=$( mktemp -d )
flags=( -fobjc-arc -fmodules -I "$src" )
frameworks=( -framework Foundation -framework AVFoundation )
status=0
shopt -s nullglob
# Its test replaces the BackgroundTasks classes, which macOS lacks, so check it
# against the real ones here
echo "== ContinuedTask.h against the iOS SDK"
if ! xcrun --sdk iphoneos clang -fsyntax-only -Werror=unguarded-availability-new -fobjc-arc \
  -fmodules -target arm64-apple-ios15.1 -include "$src/ContinuedTask.h" -x objective-c /dev/null; then
  status=1
fi
for test in *Test.m *Test.mm; do
  [[ -n "${1:-}" && "$test" != *"$1"* ]] && continue
  name=${test%.*}
  compiler=( clang )
  [[ "$test" == *.mm ]] && compiler=( clang++ -std=c++17 )
  echo "== $name"
  includes=()
  sources=()
  if [[ -f "$name.sources" ]]; then
    while IFS= read -r line || [[ -n "$line" ]]; do
      case "$line" in
        ""|"#"*) ;;
        -I*) includes+=( "$line" ) ;;
        @*)
          list=${line#@}
          while IFS= read -r source || [[ -n "$source" ]]; do
            [[ -n "$source" ]] && sources+=( "$( dirname "$list" )/$source" )
          done < "$list"
          ;;
        *) sources+=( "$line" ) ;;
      esac
    done < "$name.sources"
  fi
  if ! "${compiler[@]}" --analyze -Xclang -analyzer-werror -o /dev/null "${flags[@]}" \
    ${includes[@]+"${includes[@]}"} "$test"; then
    echo "$name: static analyzer found problems"
    status=1
    continue
  fi
  "${compiler[@]}" -g -O1 -fsanitize=address "${flags[@]}" "${frameworks[@]}" \
    ${includes[@]+"${includes[@]}"} "$test" \
    ${sources[@]+"${sources[@]}"} -o "$out/$name"
  if ! "$out/$name"; then
    status=1
  fi
done
exit $status
