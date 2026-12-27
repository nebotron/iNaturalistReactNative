// Tests for ios/iNaturalistReactNative/GifClip.h, which picks the frames a GIF
// is made from. Runs on a Mac without building the app: ios/tests/run.sh
// compiles it with clang and AddressSanitizer, and
// .github/workflows/native-tests-ios.yml runs it on every push that touches
// ios/.

#import <Foundation/Foundation.h>
#import "GifClip.h"

static int failures = 0;

#define CHECK( cond, ... ) do { \
  if ( !( cond ) ) { \
    failures++; \
    fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
    fprintf( stderr, __VA_ARGS__ ); \
    fprintf( stderr, "\n" ); \
  } \
} while ( 0 )

static void testDefaultsToTheFirstTenSecondsAtTwoFps( void )
{
  InatGifClip clip = InatGifClipMake( 60, 0, 0, 0 );
  CHECK( clip.start == 0 && clip.fps == 2 && clip.frames == 20,
         "got start %f fps %f frames %d", clip.start, clip.fps, clip.frames );
  CHECK( InatGifClipFrameTime( clip, 19 ) == 9.5, "last frame at the wrong time" );
}

static void testUsesTheTrimmedRange( void )
{
  InatGifClip clip = InatGifClipMake( 60, 12.3, 3, 10 );
  CHECK( clip.frames == 30, "got %d frames", clip.frames );
  CHECK( fabs( InatGifClipFrameTime( clip, 0 ) - 12.3 ) < 1e-9, "starts at the wrong time" );
  CHECK( fabs( InatGifClipFrameTime( clip, 29 ) - 15.2 ) < 1e-9, "ends at the wrong time" );
}

static void testRoundingDoesNotDropAFrame( void )
{
  // 0.3 * 10 and 0.7 * 10 aren't exact in floating point
  CHECK( InatGifClipMake( 60, 0, 0.7, 10 ).frames == 7, "dropped a frame of 0.7s" );
  CHECK( InatGifClipMake( 60, 5.6, 5.9 - 5.6, 10 ).frames == 3, "dropped a frame of 0.3s" );
}

static void testClampsToTheVideo( void )
{
  double videoSeconds = 4;
  double starts[] = { -5, 0, 3.9, 4, 100, NAN };
  double durations[] = { -1, 0, 0.01, 2, 1000, NAN };
  double rates[] = { -1, 0, 2, 5, 15, 500, NAN };
  for ( size_t s = 0; s < 6; s++ ) {
    for ( size_t d = 0; d < 6; d++ ) {
      for ( size_t r = 0; r < 7; r++ ) {
        InatGifClip clip = InatGifClipMake( videoSeconds, starts[s], durations[d], rates[r] );
        CHECK( clip.frames >= 1 && clip.frames <= 150, "%d frames", clip.frames );
        CHECK( clip.start >= 0, "starts before the video" );
        CHECK( InatGifClipFrameTime( clip, clip.frames - 1 ) < videoSeconds,
               "asks for a frame after the end (%f, %f, %f)", starts[s], durations[d], rates[r] );
      }
    }
  }
  CHECK( InatGifClipMake( 0, 0, 0, 0 ).frames >= 1, "no frames when the length is unknown" );
  CHECK( InatGifClipMake( 60, 0, 60, 15 ).frames == 150, "longer than ten seconds" );
}

static void testFrameSizeStaysWithinMemory( void )
{
  InatGifClip few = InatGifClipMake( 60, 0, 10, 2 );
  CHECK( InatGifClipMaxSide( few, 1920, 1080, 0 ) == 640, "shrank a short GIF" );
  CHECK( InatGifClipMaxSide( few, 1920, 1080, 320 ) == 320, "ignored the size asked for" );
  CHECK( InatGifClipMaxSide( few, 200, 100, 0 ) == 200, "enlarged a small video" );
  CHECK( InatGifClipMaxSide( few, 0, 0, 0 ) >= 1, "no size for an unknown one" );

  InatGifClip many = InatGifClipMake( 60, 0, 10, 15 );
  double sizes[][2] = { { 1920, 1080 }, { 1080, 1920 }, { 2000, 2000 }, { 0, 0 } };
  for ( size_t i = 0; i < 4; i++ ) {
    double width = sizes[i][0];
    double height = sizes[i][1];
    double side = InatGifClipMaxSide( many, width, height, 0 );
    double aspect = width > 0 ? fmin( width, height ) / fmax( width, height ) : 1;
    double bytes = side * side * aspect * 4 * many.frames;
    CHECK( bytes <= INAT_GIF_MAX_DECODED_BYTES, "%f bytes at %f px", bytes, side );
    CHECK( side > 200, "only %f px", side );
  }
}

int main( void )
{
  @autoreleasepool {
    testDefaultsToTheFirstTenSecondsAtTwoFps( );
    testUsesTheTrimmedRange( );
    testRoundingDoesNotDropAFrame( );
    testClampsToTheVideo( );
    testFrameSizeStaysWithinMemory( );
  }
  if ( failures ) {
    fprintf( stderr, "GifClipTest: %d failure(s)\n", failures );
    return 1;
  }
  printf( "GifClipTest: ok\n" );
  return 0;
}
