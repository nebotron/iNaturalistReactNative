// Which frames of a video a GIF is made from, and how large they are drawn.
// Header-only and free of React Native, so ios/tests/GifClipTest.m can compile
// and run it on its own, on a Mac, without building the app (see
// .github/workflows/native-tests-ios.yml).

#include <math.h>

// Used when the caller gives no clip, as when a video is first imported
#define INAT_GIF_DEFAULT_FPS 2.0
#define INAT_GIF_MAX_FPS 15.0
#define INAT_GIF_MAX_SECONDS 10.0
#define INAT_GIF_MAX_DIMENSION 640.0
// Every frame of an animated image is decoded and held at once, in each cell
// that draws it, so a GIF with more frames gets smaller ones.
#define INAT_GIF_MAX_DECODED_BYTES ( 48.0 * 1024 * 1024 )

typedef struct {
  // Seconds into the video of the first frame
  double start;
  double fps;
  int frames;
} InatGifClip;

// The part of a `videoSeconds` long video to use, clamped to what it has.
// fps or duration of 0 means the default.
static inline InatGifClip InatGifClipMake(
  double videoSeconds, double start, double duration, double fps )
{
  if ( !isfinite( videoSeconds ) || videoSeconds <= 0 ) videoSeconds = 1.0;
  if ( !isfinite( fps ) || fps <= 0 ) fps = INAT_GIF_DEFAULT_FPS;
  fps = fmin( fmax( fps, 1.0 ), INAT_GIF_MAX_FPS );
  if ( !isfinite( duration ) || duration <= 0 ) duration = INAT_GIF_MAX_SECONDS;
  if ( !isfinite( start ) || start < 0 ) start = 0;
  // Leaves at least one frame of video after the start
  start = fmin( start, fmax( 0, videoSeconds - 1.0 / fps ) );
  duration = fmin( fmin( duration, INAT_GIF_MAX_SECONDS ), videoSeconds - start );
  // The epsilon keeps a frame that rounding error would otherwise drop
  int frames = ( int )floor( duration * fps + 1e-6 );
  InatGifClip clip = { start, fps, frames < 1 ? 1 : frames };
  return clip;
}

static inline double InatGifClipFrameTime( InatGifClip clip, int index )
{
  return clip.start + index / clip.fps;
}

// The longest side, in pixels, to draw each frame at. Never larger than the
// video, or than maxDimension (0 for the default).
static inline double InatGifClipMaxSide(
  InatGifClip clip, double videoWidth, double videoHeight, double maxDimension )
{
  if ( !isfinite( maxDimension ) || maxDimension <= 0 || maxDimension > INAT_GIF_MAX_DIMENSION ) {
    maxDimension = INAT_GIF_MAX_DIMENSION;
  }
  // Size unknown: allow for the most pixels a frame could have
  if ( !( videoWidth > 0 ) || !( videoHeight > 0 ) ) {
    videoWidth = maxDimension;
    videoHeight = maxDimension;
  }
  double longest = fmax( videoWidth, videoHeight );
  double decodedBytes = videoWidth * videoHeight * 4.0 * clip.frames;
  double scale = fmin( 1.0, maxDimension / longest );
  scale = fmin( scale, sqrt( INAT_GIF_MAX_DECODED_BYTES / decodedBytes ) );
  return fmax( 1.0, floor( longest * scale ) );
}
