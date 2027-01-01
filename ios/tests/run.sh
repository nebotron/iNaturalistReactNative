#!/bin/bash
# Compiles and runs each ios/tests/*Test.m (and *Test.mm, as C++17) on a Mac, against the app's native
# sources in ios/iNaturalistReactNative, with AddressSanitizer, after running
# the Clang static analyzer over it (which flags nil passed where a value is
# required). Needs only Xcode's command line tools, not a build of the app.
# A test that needs more than the app's headers lists its include paths and
# sources in <Test>.sources (see LosslessJpegCropTest.sources).
#   ios/tests/run.sh                    # every test
#   ios/tests/run.sh AudioClipWriter    # tests whose name contains this
set -euo pipefail
cd "$( dirname "$0" )"
src=../iNaturalistReactNative
# LosslessJpegCropTest compiles these
../vendor/InatLosslessJpeg/fetch-libjpeg-turbo.sh
out=$( mktemp -d )
flags=( -fobjc-arc -fmodules -I "$src" )
frameworks=( -framework Foundation -framework AVFoundation )
status=0
shopt -s nullglob
# Its test replaces the BackgroundTasks classes, which macOS lacks, so check it
# against the real ones here
echo "== ContinuedTask.h against the iOS SDK"
if ! xcrun --sdk iphoneos clang -fsyntax-only -Werror=unguarded-availability-new -fobjc-arc \
  -fmodules -target arm64-apple-ios15.1 -include "$src/ContinuedTask.h" -x objective-c /dev/null; then
  status=1
fi
# These need UIKit, ActivityKit or React Native, so they are only compiled, not
# run, with stand-ins for the few React Native macros they use
if [[ -z "${1:-}" ]]; then
  echo "== Background progress, habitat map, location and video trimming modules against the iOS SDK"
  mkdir -p "$out/stubs/React"
  cat > "$out/stubs/React/RCTBridgeModule.h" <<'STUB'
#import <Foundation/Foundation.h>
typedef void ( ^RCTPromiseResolveBlock )( id result );
typedef void ( ^RCTPromiseRejectBlock )( NSString *code, NSString *message, NSError *error );
@protocol RCTBridgeModule <NSObject>
@end
#define RCT_EXPORT_MODULE( name ) + (NSString *)moduleName { return @""; }
#define RCT_EXPORT_METHOD( method ) - (void)method
STUB
  cat > "$out/stubs/React/RCTComponent.h" <<'STUB'
#import <Foundation/Foundation.h>
typedef void ( ^RCTDirectEventBlock )( NSDictionary *body );
STUB
  cat > "$out/stubs/React/RCTViewManager.h" <<'STUB'
#import <React/RCTBridgeModule.h>
#import <UIKit/UIKit.h>
@interface RCTViewManager : NSObject <RCTBridgeModule>
- (UIView *)view;
@end
#define RCT_EXPORT_VIEW_PROPERTY( name, type ) + (NSArray *)propConfig_##name { return @[@#type]; }
STUB
  if ! xcrun --sdk iphoneos swiftc -typecheck -parse-as-library -target arm64-apple-ios15.1 \
    -swift-version 5 -module-name iNaturalistReactNative \
    -import-objc-header ../iNaturalistReactNative-Bridging-Header.h \
    -emit-objc-header -emit-objc-header-path "$out/stubs/iNaturalistReactNative-Swift.h" \
    "$src/ProgressActivity.swift" "$src/ProgressActivityAttributes.swift"; then
    status=1
  fi
  for module in ContinuedTask HabitatMap LocationRelaunch VideoTrimViews; do
    if ! xcrun --sdk iphoneos clang -fsyntax-only -Werror=unguarded-availability-new \
      -Werror=incomplete-implementation -Werror=objc-method-access -fobjc-arc -fmodules \
      -target arm64-apple-ios15.1 -I "$out/stubs" "$src/$module.m"; then
      status=1
    fi
  done
  echo "== ImageCropper.m against the iOS SDK"
  ../vendor/onnxruntime/unpack.sh
  if ! xcrun --sdk iphoneos clang -fsyntax-only -Werror=unguarded-availability-new \
    -Werror=incomplete-implementation -Werror=objc-method-access -fobjc-arc -fmodules \
    -target arm64-apple-ios15.1 -I "$out/stubs" -I ../vendor/onnxruntime/built/Headers \
    -I ../vendor/InatLosslessJpeg "$src/ImageCropper.m"; then
    status=1
  fi
  echo "== Progress widget extension"
  if ! xcodebuild build -quiet -project ../iNaturalistReactNative.xcodeproj \
    -target iNaturalistReactNative-ProgressWidget -configuration Release -sdk iphoneos \
    CODE_SIGNING_ALLOWED=NO SYMROOT="$out/widget" OBJROOT="$out/widget-obj"; then
    status=1
  fi
fi
for test in *Test.m *Test.mm; do
  [[ -n "${1:-}" && "$test" != *"$1"* ]] && continue
  name=${test%.*}
  compiler=( clang )
  [[ "$test" == *.mm ]] && compiler=( clang++ -std=c++17 )
  echo "== $name"
  includes=()
  sources=()
  if [[ -f "$name.sources" ]]; then
    while IFS= read -r line || [[ -n "$line" ]]; do
      case "$line" in
        ""|"#"*) ;;
        -I*) includes+=( "$line" ) ;;
        @*)
          list=${line#@}
          while IFS= read -r source || [[ -n "$source" ]]; do
            [[ -n "$source" ]] && sources+=( "$( dirname "$list" )/$source" )
          done < "$list"
          ;;
        *) sources+=( "$line" ) ;;
      esac
    done < "$name.sources"
  fi
  if ! "${compiler[@]}" --analyze -Xclang -analyzer-werror -o /dev/null "${flags[@]}" \
    ${includes[@]+"${includes[@]}"} "$test"; then
    echo "$name: static analyzer found problems"
    status=1
    continue
  fi
  "${compiler[@]}" -g -O1 -fsanitize=address "${flags[@]}" "${frameworks[@]}" \
    ${includes[@]+"${includes[@]}"} "$test" \
    ${sources[@]+"${sources[@]}"} -o "$out/$name"
  if ! "$out/$name"; then
    status=1
  fi
done
exit $status
