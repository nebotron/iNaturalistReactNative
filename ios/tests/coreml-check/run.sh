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
mkdir -p $t/new/ios/iNaturalistReactNative; cp $src/audio_id.* $t/new/ios/iNaturalistReactNative/
$t/v/bin/python $repo/scripts/bird_audio/birdnet/compute_fp32.py $t/new
mkdir -p $t/one; $t/v/bin/python -c "import onnx,sys; onnx.save(onnx.load(sys.argv[1]),sys.argv[2])" $t/new/ios/iNaturalistReactNative/audio_id.onnx $t/one/audio_id.onnx; ls -l $t/one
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
for m in old new one; do for c in 0 1; do
  dir=$src; [ $m = new ] && dir=$t/new/ios/iNaturalistReactNative; [ $m = one ] && dir=$t/one
  echo "RESULT $m coreml=$c"; $t/check $dir/audio_id.onnx $c $t/in.f32 $t/$m$c.f32 2>&1 | grep "^load\|^per run\|FAILED\|rror" | cut -c1-900; echo "RESULT exit ${PIPESTATUS[0]}"
done; done
$t/v/bin/python - $t <<'P'
import numpy as np,sys
import os
r={k:np.fromfile(f'{sys.argv[1]}/{k}.f32','f4').reshape(-1,8436) for k in ('old0','old1','new0','new1','one0','one1') if os.path.exists(f'{sys.argv[1]}/{k}.f32')}
for k in r:
    if r[k].shape==r['old0'].shape: print('RESULT max diff vs old cpu',k,np.nanmax(abs(r[k]-r['old0'])),'nan',np.isnan(r[k]).any())
P
# recheck
