# frozen_string_literal: true

# ONNX Runtime with only the operations the app's models use, packaged so the
# linker can drop unused code. It takes the place of Microsoft's onnxruntime-c pod, whose
# podspec this follows. unpack.sh makes built/ before this is read. See README.md.
Pod::Spec.new do | s |
  s.name = "onnxruntime-c"
  s.version = "1.26.0"
  s.summary = "ONNX Runtime C/C++ Pod, reduced to what the app uses"
  s.homepage = "https://github.com/microsoft/onnxruntime"
  s.license = { type: "MIT", file: "built/LICENSE" }
  s.author = { "ONNX Runtime" => "onnxruntime@microsoft.com" }
  s.platforms = { ios: "15.1" }
  s.source = { git: "https://github.com/microsoft/onnxruntime.git", tag: "v1.26.0" }

  s.vendored_frameworks = "built/onnxruntime.xcframework"
  s.static_framework = true
  s.source_files = "built/Headers/*.h"
  s.preserve_paths = ["built/LICENSE", "README.md"]
  s.weak_frameworks = ["CoreML"]
  s.libraries = "c++"
end
