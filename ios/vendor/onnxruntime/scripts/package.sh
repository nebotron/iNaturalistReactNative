#!/bin/bash
# Makes the pod's onnxruntime.xcframework.tar.xz from build.sh's three slices, so
# that the app's linker can leave out what the app doesn't use:
#   package.sh SLICES OUTPUT
#
# ONNX Runtime merges all of it into one object with `ld -r`, which keeps its
# symbols from clashing with other libraries'. The merged object is only
# divisible (SUBSECTIONS_VIA_SYMBOLS) if everything in it is, and the assembly in
# MLAS and KleidiAI isn't, so the app kept all 20 MB. Here the indivisible
# objects stay separate and the rest is merged as before.
#
# The Intel simulator's is merged whole, as its assembly uses constants that
# merging hides. No phone gets it, so its size doesn't matter.
set -euo pipefail
slices=$( cd "$1" && pwd ) output=$2
work=$( mktemp -d )
# Whether the linker can leave out parts of an object
divisible() { otool -hv "$1" | grep -q SUBSECTIONS_VIA_SYMBOLS; }

# make_library SYSROOT ARCH [whole]: leaves $work/SYSROOT_ARCH.a
make_library() {
  local libs="$slices/$1_$2/libs" merge=() separate=() object copy library headers
  for object in "$libs"/temp/*/*.o; do
    if [[ "${3:-}" == whole ]] || divisible "$object"; then
      merge+=( "$object" )
    else
      # libtool wants a different name for each
      copy="$work/$1_$2-$( basename "$( dirname "$object" )" )-$( basename "$object" )"
      cp "$object" "$copy"
      separate+=( "$copy" )
    fi
  done
  # KleidiAI's assembly isn't divisible either
  for library in "$libs"/*.a; do
    headers=$( otool -hv "$library" )
    if [[ "${3:-}" == whole \
      || "$( grep -c " OBJECT " <<< "$headers" )" == "$( grep -c SUBSECTIONS_VIA_SYMBOLS <<< "$headers" )" ]]; then
      merge+=( "$library" )
    else
      separate+=( "$library" )
    fi
  done
  echo "$1 $2: ${#merge[@]} files to merge, ${#separate[@]} to keep separate"
  xcrun ld -r -arch "$2" -o "$work/$1_$2.o" "${merge[@]}"
  [[ "${3:-}" == whole ]] || divisible "$work/$1_$2.o" || {
    echo "The merged object isn't divisible" >&2
    exit 1
  }
  libtool -static -o "$work/$1_$2.a" "$work/$1_$2.o" ${separate[@]+"${separate[@]}"}
}
make_library iphoneos arm64
make_library iphonesimulator arm64
make_library iphonesimulator x86_64 whole

mkdir -p "$work/iphoneos" "$work/iphonesimulator" "$work/pod"
cp -R "$slices/iphoneos_arm64/onnxruntime.framework" "$work/iphoneos/"
cp "$work/iphoneos_arm64.a" "$work/iphoneos/onnxruntime.framework/onnxruntime"
cp -R "$slices/iphonesimulator_arm64/onnxruntime.framework" "$work/iphonesimulator/"
lipo -create "$work/iphonesimulator_arm64.a" "$work/iphonesimulator_x86_64.a" \
  -output "$work/iphonesimulator/onnxruntime.framework/onnxruntime"
xcodebuild -create-xcframework -output "$work/pod/onnxruntime.xcframework" \
  -framework "$work/iphoneos/onnxruntime.framework" \
  -framework "$work/iphonesimulator/onnxruntime.framework"
cp -R "$slices/iphoneos_arm64/onnxruntime.framework/Headers" "$work/pod/Headers"
cp "$slices/iphoneos_arm64/LICENSE" "$work/pod/"
tar -cf - -C "$work/pod" LICENSE Headers onnxruntime.xcframework | xz -9 -T0 > "$output"
ls -l "$output"
