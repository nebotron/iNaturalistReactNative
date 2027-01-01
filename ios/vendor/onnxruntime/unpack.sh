#!/bin/bash
# Unpacks the ONNX Runtime library the app links into built/ (gitignored). Does
# nothing when this one is already there. Run by `pod install` (see ios/Podfile).
set -euo pipefail
cd "$( dirname "$0" )"
sum=$( shasum -a 256 onnxruntime.xcframework.tar.xz | cut -d " " -f 1 )
[[ -f built/.sha256 && "$( cat built/.sha256 )" == "$sum" ]] && exit 0
rm -rf built
mkdir built
tar -xJf onnxruntime.xcframework.tar.xz -C built
echo "$sum" > built/.sha256
