#!/bin/bash
# What the linker keeps of ONNX Runtime: merged into one object, as its framework
# is, and from the same build's separate libraries. Every line is best effort.
#   measure.sh NAME DIR    (DIR: what the build job saved)
name=$1; dir=$2; here=$( cd "$( dirname "$0" )" && pwd )
sdk=$( xcrun --sdk iphoneos --show-sdk-path )
flags=( -arch arm64 -isysroot "$sdk" -miphoneos-version-min=16.2 )
cd "$dir" || exit 1
xcrun clang "${flags[@]}" -Os -I Headers -c "$here/main.c" -o main.o

echo "flags: merged"; otool -hv libs/prelinked_objects.o | tail -1
echo "inputs the linker can't split:"
for f in libs/temp/*/*.o; do otool -hv "$f" | grep -q SUBSECTIONS_VIA_SYMBOLS || echo "  $f"; done | tee whole.txt | head -20
wc -l < whole.txt

measure() {
  out=$1; shift
  if xcrun clang++ "${flags[@]}" main.o "$@" -framework Foundation -framework CoreML \
    -Wl,-dead_strip -Wl,-map,"$out.map" -o "$out" 2> "$out.err"; then
    strip -x "$out"
    echo "ORT_SIZE $name $out stripped=$( stat -f %z "$out" ) gzip=$( gzip -c "$out" | wc -c )"
  else
    echo "ORT_SIZE $name $out didn't link"; grep -v "^ld: warning" "$out.err" | head -30
  fi
}
measure merged libs/prelinked_objects.o
measure objects libs/temp/*/*.o libs/*.a
exit 0
