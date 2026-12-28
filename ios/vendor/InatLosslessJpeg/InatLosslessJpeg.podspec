# frozen_string_literal: true

# Lossless JPEG crop (InatLosslessJpegCrop.h) over libjpeg-turbo, whose sources
# fetch-libjpeg-turbo.sh downloads before this is read, built without its SIMD code: a crop copies DCT blocks and
# never runs the (I)DCT the SIMD code speeds up. See README.md.

# libjpeg-turbo compiles some sources once per sample precision through the
# wrappers in src/wrapper, which #include the shared .c files. Only the files
# listed here are compiled; the rest are kept for those #includes.
library_sources = File.readlines(
  File.expand_path( "sources.txt", File.dirname( __FILE__ ) ),
  chomp: true
).reject( &:empty? )

Pod::Spec.new do | s |
  s.name = "InatLosslessJpeg"
  s.version = "3.1.2"
  s.summary = "Lossless JPEG crop and rotation over libjpeg-turbo"
  s.homepage = "https://libjpeg-turbo.org"
  s.license = { type: "IJG AND BSD-3-Clause AND Zlib", file: "libjpeg-turbo/LICENSE.md" }
  s.author = "iNaturalist"
  s.platforms = { ios: "15.1" }
  s.source = { git: "https://github.com/libjpeg-turbo/libjpeg-turbo.git", tag: "3.1.2" }

  s.source_files = ["InatLosslessJpegCrop.h", "InatLosslessJpegCrop.c"] + library_sources
  s.public_header_files = "InatLosslessJpegCrop.h"
  s.preserve_paths = ["libjpeg-turbo/**/*", "sources.txt", "README.md"]
  s.pod_target_xcconfig = {
    "HEADER_SEARCH_PATHS" => [
      "\"$(PODS_TARGET_SRCROOT)/libjpeg-turbo/config\"",
      "\"$(PODS_TARGET_SRCROOT)/libjpeg-turbo/src\""
    ].join( " " ),
    # Third-party C: its warnings aren't ours to fix
    "GCC_WARN_INHIBIT_ALL_WARNINGS" => "YES"
  }
end
