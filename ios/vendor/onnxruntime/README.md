# ONNX Runtime

The app's own build of ONNX Runtime 1.26.0, in place of Microsoft's
`onnxruntime-c` pod. It runs `audio_id.onnx`, `audio_geo.onnx` and
`subject_detector.onnx`, and takes about 12 MB of the app instead of 20, because:

- It has only the operations in `scripts/ops.config`. **A model that needs
  another one won't open.**
- Microsoft's library is one merged object that the linker can't divide, so
  the app kept all of it. `scripts/package.sh` says why, and how this avoids it.

Everything else is as Microsoft builds it, except that XNNPACK, which the app
doesn't use, is left out.

`pod install` unpacks `onnxruntime.xcframework.tar.xz` into `built/`.

## Changing a model

The `ONNX Runtime (iOS)` workflow (`.github/workflows/onnxruntime-ios.yml`) runs
all three models in the simulator when a model or this folder changes, and
compares their answers with the complete ONNX Runtime's. If it reports an
operation that isn't implemented, add it to `scripts/ops.config` and rebuild. ONNX
Runtime rewrites models as it opens them, so the operation may not be one the
file itself uses.
On an Intel Mac's simulator it adds five more, in `scripts/ops-intel.config`.

## Rebuilding

1. Push the change to `scripts/` on a branch other than `main`, or run the workflow
   by hand. A build takes about an hour.
2. When its "verify" jobs pass, download the `onnxruntime-xcframework` artifact
   and commit the file in it here.

For another version, change it in `scripts/build.sh` (with its commit),
`onnxruntime-c.podspec`, `verify/reference.py`, the workflow and
`ios/Podfile.lock`.

CoreML on a phone's Neural Engine can't be checked this way. The simulator run
only shows that the CoreML path opens and runs.
