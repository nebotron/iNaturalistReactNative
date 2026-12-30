// Tests ExposurePreview.h: the exposure cube must hold exactly what working out
// each entry on its own gives, and a slider frame must cover everything on
// screen, at screen resolution, without drawing the whole photo. Plain C, so it
// also runs off a Mac:
//   clang -x c ios/tests/ExposurePreviewTest.m -I ios/iNaturalistReactNative -lm

#include <stdio.h>
#include <stdlib.h>

#include "ExposurePreview.h"

static int failures = 0;

#define CHECK( cond, ... ) do { \
    if ( !( cond ) ) { \
      failures++; \
      fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
      fprintf( stderr, __VA_ARGS__ ); \
      fprintf( stderr, "\n" ); \
    } \
  } while ( 0 )

static void testCube( float k )
{
  const int n = kExposureCubeSize;
  float *cube = malloc( sizeof( float ) * 4 * n * n * n );
  if ( !cube ) abort( );
  exposureFillCube( k, cube );
  int wrong = 0;
  for ( int i = 0; i < n * n * n; i++ ) {
    int steps[3] = { i % n, ( i / n ) % n, i / ( n * n ) };
    float linear[3];
    for ( int c = 0; c < 3; c++ ) {
      linear[c] = exposureSrgbToLinear( (float)steps[c] / ( n - 1 ) ) * k;
    }
    float m = fmaxf( linear[0], fmaxf( linear[1], linear[2] ) );
    float scale = m > 0 ? exposureShoulder( m, k ) / m : 1;
    for ( int c = 0; c < 3; c++ ) {
      if ( fabsf( cube[i * 4 + c] - exposureLinearToSrgb( linear[c] * scale ) ) > 1e-6f ) wrong++;
    }
    if ( cube[i * 4 + 3] != 1.0f ) wrong++;
  }
  CHECK( wrong == 0, "gain %g: %d cube values differ", k, wrong );
  free( cube );
}

static void testDraft( void )
{
  ExposureDraft draft;
  // All of a 12MP photo on a 1200 pixel wide screen
  CHECK( exposureDraftFor( 4096, 3072, 0, 0, 4096, 3072, 1200.0 / 4096, &draft ), "fitted" );
  CHECK( draft.x == 0 && draft.y == 0 && draft.width == 4096 && draft.height == 3072,
         "fitted: covers the photo" );
  CHECK( draft.drawWidth == 1200 && draft.drawHeight == 900, "fitted: drawn at %dx%d",
         draft.drawWidth, draft.drawHeight );

  // Zoomed past the photo's own pixels: only the visible part, unscaled
  CHECK( exposureDraftFor( 4096, 3072, 1000.5, 500.5, 1400.5, 900.5, 3, &draft ), "zoomed" );
  CHECK( draft.x <= 1000 && draft.y <= 500 && draft.x + draft.width >= 1401
    && draft.y + draft.height >= 901, "zoomed: covers what's visible" );
  CHECK( draft.width < 420 && draft.drawWidth == draft.width
    && draft.drawHeight == draft.height, "zoomed: drawn at the photo's resolution" );

  // Panned past the photo's edge
  CHECK( exposureDraftFor( 4096, 3072, -300, -300, 500, 500, 1, &draft ), "edge" );
  CHECK( draft.x == 0 && draft.y == 0 && draft.width <= 510, "edge: kept inside the photo" );

  ExposureDraft same = draft;
  CHECK( exposureDraftsEqual( same, draft ), "equal" );
  same.drawWidth++;
  CHECK( !exposureDraftsEqual( same, draft ), "different" );

  // Nothing gained, or nothing to draw
  CHECK( !exposureDraftFor( 800, 600, 0, 0, 800, 600, 1.5, &draft ), "small photo" );
  CHECK( !exposureDraftFor( 4096, 3072, 5000, 0, 6000, 100, 1, &draft ), "off the photo" );
  CHECK( !exposureDraftFor( 4096, 3072, 10, 10, 10, 10, 1, &draft ), "no area" );
  CHECK( !exposureDraftFor( 0, 0, 0, 0, 10, 10, 1, &draft ), "no photo" );
  CHECK( !exposureDraftFor( 4096, 3072, 0, 0, 100, 100, 0, &draft ), "no scale" );
  CHECK( !exposureDraftFor( 4096, 3072, NAN, 0, 100, 100, 1, &draft ), "not a number" );
}

int main( void )
{
  const float gains[] = { 0.5f, 0.9f, 1.0f, 1.3f, 4.0f, 16.0f };
  for ( size_t i = 0; i < sizeof( gains ) / sizeof( gains[0] ); i++ ) testCube( gains[i] );
  testDraft( );
  if ( failures == 0 ) printf( "ExposurePreview: all passed\n" );
  return failures ? 1 : 0;
}
