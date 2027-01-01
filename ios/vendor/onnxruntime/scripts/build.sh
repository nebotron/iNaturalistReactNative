#!/bin/bash
# Builds one slice of the reduced ONNX Runtime, on a Mac (about 45 minutes):
#   build.sh SYSROOT ARCH OUT    e.g. build.sh iphoneos arm64 out
# Leaves OUT/SYSROOT_ARCH, with the framework's headers and the libraries that
# package.sh makes the framework from.
set -euo pipefail
sysroot=$1 arch=$2
here=$( cd "$( dirname "$0" )" && pwd )
mkdir -p "$3"
out=$( cd "$3" && pwd )
version=1.26.0
commit=8c546c37b43caaca1fa25db430dab94b901cf277
work=$( mktemp -d )

git clone -q --depth 1 --branch "v$version" https://github.com/microsoft/onnxruntime.git "$work/ort"
[[ "$( git -C "$work/ort" rev-parse HEAD )" == "$commit" ]] || {
  echo "onnxruntime v$version isn't the commit expected" >&2
  exit 1
}
python3 -m venv "$work/venv"
. "$work/venv/bin/activate"
pip install -q flatbuffers numpy packaging setuptools wheel "cmake>=3.28,<4"

# As ONNX Runtime's own pod is built, less XNNPACK, which the app doesn't use
cat > "$work/settings.json" <<J
{ "build_osx_archs": { "$sysroot": ["$arch"] },
  "build_params": {
    "base": ["--parallel", "--use_xcode", "--build_apple_framework", "--use_coreml",
      "--skip_tests", "--compile_no_warning_as_error",
      "--cmake_extra_defines=onnxruntime_BUILD_UNIT_TESTS=OFF"],
    "$sysroot": ["--ios", "--apple_deploy_target=15.1"] } }
J
cd "$work/ort"
python tools/ci_build/github/apple/build_apple_framework.py --config Release \
  --include_ops_by_config "$here/ops.config" \
  --only_build_single_sysroot_arch_framework "$sysroot" "$arch" \
  --build_dir "$work/out" "$work/settings.json" > "$work/build.log" 2>&1 || {
  grep -nE "error:|Error|FAILED" "$work/build.log" | head -40
  tail -60 "$work/build.log"
  exit 1
}

slice="$out/${sysroot}_$arch"
rm -rf "$slice"
mkdir -p "$slice"
cp -RL "$( find "$work/out/intermediates" -type d -path "*static_framework/onnxruntime.framework" | head -1 )" "$slice/"
rm "$slice/onnxruntime.framework/onnxruntime"
cp LICENSE "$slice/"
cp -RL "$( find "$work/out/intermediates" -type d -name static_libraries | head -1 )" "$slice/libs"
rm -f "$slice/libs/prelinked_objects.o"
