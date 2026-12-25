# InatLosslessJpeg

Crops and rotates JPEGs without re-encoding them (`InatLosslessJpegCrop.h`),
for saving a faved USB photo to Photos with its crop at the original's quality
(`saveCroppedAsset` in `ios/iNaturalistReactNative/ImageCropper.m`). Built as a
local CocoaPod (`InatLosslessJpeg.podspec`, listed in `ios/Podfile`).

`libjpeg-turbo/src` is libjpeg-turbo 3.1.2, unmodified and not in this
repository: `fetch-libjpeg-turbo.sh` downloads the release from
https://github.com/libjpeg-turbo/libjpeg-turbo/releases/tag/3.1.2, checks its
SHA-256 and unpacks its `src/` and licenses. `pod install` and
`ios/tests/run.sh` run it, and it does nothing once the sources are there. The
build leaves out the command-line programs, TurboJPEG, the tests and the SIMD
code (a crop copies DCT coefficients and never runs the transforms SIMD speeds
up).

`libjpeg-turbo/config/` holds the headers CMake generates, made on Linux with
`cmake -DWITH_SIMD=0 -DWITH_TURBOJPEG=0 -DENABLE_SHARED=0`. They are the same
on any 64-bit target, iOS included.

`sources.txt` lists the files to compile: CMake's `JPEG_SOURCES`, the
arithmetic coders and `transupp.c`. Some of the other `.c` files are compiled
only through `#include`, once per sample precision, from `src/wrapper`.

## Tests

`ios/tests/LosslessJpegCropTest.m` crops test JPEGs under every EXIF
orientation and checks the pixels against the original's:
`ios/tests/run.sh LosslessJpegCrop` (macOS). The file is plain C, so it builds
anywhere: compile it as C with `-I.`, `-Ilibjpeg-turbo/config` and
`-Ilibjpeg-turbo/src` (after running `fetch-libjpeg-turbo.sh`), and link it with `InatLosslessJpegCrop.c`, the files in
`sources.txt` and `-lm`.

## Updating libjpeg-turbo

Set the new release's version and SHA-256 in `fetch-libjpeg-turbo.sh` (and the
version in the podspec) and run it, regenerate
`config/` with the CMake command above, rebuild `sources.txt` from the new
`CMakeLists.txt`, and run the test.
