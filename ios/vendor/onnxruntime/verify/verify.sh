#!/bin/bash
# On a Mac: links the packaged library as the app does, reports its size for a
# phone, and runs the app's models with it in the simulator:
#   verify.sh ARCH CASES    (ARCH: this Mac's; CASES: reference.py's output)
set -euo pipefail
arch=$1
cases=$( cd "$2" && pwd )
cd "$( dirname "$0" )"
../unpack.sh
models=$( cd ../../../iNaturalistReactNative && pwd )
xcframework=$( cd ../built/onnxruntime.xcframework && pwd )
work=$( mktemp -d )
link() { # SDK TARGET SLICE OUTPUT
  local flags=( -target "$2" -isysroot "$( xcrun --sdk "$1" --show-sdk-path )" )
  xcrun clang "${flags[@]}" -Os -Wall -I ../built/Headers -c run_models.c -o "$4.o"
  xcrun clang++ "${flags[@]}" "$4.o" "$xcframework/$3/onnxruntime.framework/onnxruntime" \
    -framework Foundation -weak_framework CoreML -Wl,-dead_strip -o "$4"
}
link iphoneos arm64-apple-ios16.2 ios-arm64 "$work/device"
strip -x "$work/device"
size=$( stat -f %z "$work/device" )
echo "ORT_SIZE stripped=$size gzip=$( gzip -c "$work/device" | wc -c )"
# Microsoft's comes to 20.4 MB; much over 12 means the linker stopped dropping code
[[ "$size" -lt 14000000 ]]

link iphonesimulator "$arch-apple-ios16.2-simulator" ios-arm64_x86_64-simulator "$work/run_models"
codesign -s - "$work/run_models"
device=$( xcrun simctl list devices available -j | python3 -c '
import json, sys
print( next( d["udid"] for runtime, devices in json.load( sys.stdin )["devices"].items( )
             if "iOS" in runtime for d in devices if "iPhone" in d["name"] ) )' )
xcrun simctl bootstatus "$device" -b > /dev/null
xcrun simctl spawn "$device" "$work/run_models" "$models" "$cases"
mkdir "$work/cache"
xcrun simctl spawn "$device" "$work/run_models" "$models" "$cases" coreml "$work/cache"
