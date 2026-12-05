#!/bin/bash
# Compiles and runs each ios/tests/*Test.m on a Mac, against the app's native
# sources in ios/iNaturalistReactNative, with AddressSanitizer, after running
# the Clang static analyzer over it (which flags nil passed where a value is
# required). Needs only Xcode's command line tools, not a build of the app.
#   ios/tests/run.sh                    # every test
#   ios/tests/run.sh AudioClipWriter    # tests whose name contains this
set -euo pipefail
cd "$( dirname "$0" )"
src=../iNaturalistReactNative
out=$( mktemp -d )
flags=( -fobjc-arc -fmodules -I "$src" )
frameworks=( -framework Foundation -framework AVFoundation )
status=0
for test in *Test.m; do
  [[ -n "${1:-}" && "$test" != *"$1"* ]] && continue
  name=${test%.m}
  echo "== $name"
  if ! clang --analyze -Xclang -analyzer-werror -o /dev/null "${flags[@]}" "$test"; then
    echo "$name: static analyzer found problems"
    status=1
    continue
  fi
  clang -g -O1 -fsanitize=address "${flags[@]}" "${frameworks[@]}" "$test" -o "$out/$name"
  if ! "$out/$name"; then
    status=1
  fi
done
exit $status
