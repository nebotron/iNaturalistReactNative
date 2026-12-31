#!/bin/bash
set -euxo pipefail
cd "$( dirname "$0" )"
src=$PWD/../../iNaturalistReactNative; repo=$PWD/../../..; t=$( mktemp -d )
sysctl -n machdep.cpu.brand_string; sw_vers
python3 -m venv $t/v; $t/v/bin/pip -q install numpy onnx
curl -fsSL --retry 3 -o $t/ort.nupkg https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/1.26.0/microsoft.ml.onnxruntime.1.26.0.nupkg
unzip -q $t/ort.nupkg 'runtimes/ios/*' -d $t; unzip -q $t/runtimes/ios/native/onnxruntime.xcframework.zip -d $t
xc=$t/onnxruntime.xcframework; hdr=$xc/ios-arm64/onnxruntime.framework/Headers; lib=$xc/ios-arm64_x86_64-maccatalyst/onnxruntime.framework/Versions/A/onnxruntime
mac="-target $( uname -m )-apple-ios15.1-macabi -isysroot $( xcrun --sdk macosx --show-sdk-path )"
file $lib
echo "== AudioBirdId.m against the iOS SDK"
xcrun --sdk iphoneos clang -fsyntax-only -Werror=unguarded-availability-new -Werror=incomplete-implementation \
  -Werror=objc-method-access -fobjc-arc -fmodules -target arm64-apple-ios15.1 -I stubs -I "$hdr" "$src/AudioBirdId.m"
clang --analyze -o /dev/null -fobjc-arc -fmodules -I "$src" -I "$hdr" main.m
clang $mac -c -O2 -fobjc-arc -I "$src" -I "$hdr" main.m -o $t/main.o
clang++ $mac $t/main.o "$lib" -framework Foundation -framework CoreML -framework Accelerate -framework CoreVideo -o $t/check
cat > $t/in.py <<'P'
import numpy as np, sys
sr=32000; t=np.arange(160000)/sr; rng=np.random.RandomState(1); o=[]
for k in range(13):
    x=rng.randn(160000)*.01
    for _ in range(4):
        f=rng.uniform(1500,8000); x+=.2*np.sin(2*np.pi*(f*t+rng.uniform(20,400)*np.sin(2*np.pi*rng.uniform(3,20)*t)))*(np.sin(2*np.pi*rng.uniform(.5,3)*t)>0)
    o.append(np.clip(x,-.99,.99))
np.array(o,'f4').tofile(sys.argv[1])
P
$t/v/bin/python $t/in.py $t/in.f32
set +xe
r() { echo "RESULT $1"; shift; $t/check "$@" 2>&1 | grep "^load\|^per run\|FAILED\|rror" | cut -c1-700; echo "RESULT exit ${PIPESTATUS[0]}"; }
r "cpu" $src/audio_id.onnx 0 $t/in.f32 $t/cpu.f32
mkdir $t/c; for i in 1 2; do r "coreml open $i" $src/audio_id.onnx 1 $t/in.f32 $t/coreml$i.f32 $t/c; du -sm $t/c; done
mkdir $t/moved; cp $src/audio_id.onnx $t/moved; r "coreml after an app update moved the model" $t/moved/audio_id.onnx 1 $t/in.f32 $t/coreml3.f32 $t/c; du -sm $t/c
$t/v/bin/python - $t <<'P'
import numpy as np,sys
import os
r={k:np.fromfile(f'{sys.argv[1]}/{k}.f32','f4').reshape(-1,8436) for k in ('cpu','coreml1','coreml2','coreml3') if os.path.exists(f'{sys.argv[1]}/{k}.f32')}
for k in r:
    if r[k].shape==r['cpu'].shape: print('RESULT max diff vs cpu',k,np.nanmax(abs(r[k]-r['cpu'])),'nan',np.isnan(r[k]).any())
P
# recheck
