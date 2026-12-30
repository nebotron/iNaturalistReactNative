// The plain-C parts of the brightness slider's exposure filter (ImageCropper.m):
// the colour lookup table, and which part of the photo a slider frame has to
// draw. Free of UIKit and Core Image so ios/tests/ExposurePreviewTest.m can run
// them.

#ifndef ExposurePreview_h
#define ExposurePreview_h

#include <math.h>
#include <stdbool.h>

static const float kExposureKnee = 0.5f;  // linear light
enum { kExposureCubeSize = 32 };

static inline float exposureSrgbToLinear( float v )
{
  return v <= 0.04045f ? v / 12.92f : powf( ( v + 0.055f ) / 1.055f, 2.4f );
}

static inline float exposureLinearToSrgb( float v )
{
  if ( v <= 0.0f ) return 0.0f;
  if ( v >= 1.0f ) return 1.0f;
  return v <= 0.0031308f ? v * 12.92f : 1.055f * powf( v, 1.0f / 2.4f ) - 0.055f;
}

// Where the brightest channel m (linear, already multiplied by k, so 0...k)
// lands: unchanged up to the knee, then a rational curve that leaves the knee
// with slope 1 and reaches 1 exactly at m = k.
static inline float exposureShoulder( float m, float k )
{
  if ( k <= 1.0f || m <= kExposureKnee ) return m;
  float a = ( k - kExposureKnee ) / ( 1.0f - kExposureKnee );
  float u = fminf( 1.0f, ( m - kExposureKnee ) / ( k - kExposureKnee ) );
  float g = a * u / ( 1.0f + ( a - 1.0f ) * u );
  return kExposureKnee + ( 1.0f - kExposureKnee ) * g;
}

// Fills out (4 floats for each of kExposureCubeSize^3 entries) with the lookup
// cube for gain k, red varying fastest, then green, then blue. An output
// depends only on its own channel's step and the brightest channel's, so the
// costly encoding is done once per such pair rather than for every entry: the
// slider needs a new cube every frame.
static inline void exposureFillCube( float k, float *out )
{
  enum { n = kExposureCubeSize };
  float axis[n];
  for ( int i = 0; i < n; i++ ) axis[i] = exposureSrgbToLinear( (float)i / ( n - 1 ) ) * k;
  float encoded[n][n];  // [brightest channel's step][this channel's step]
  for ( int m = 0; m < n; m++ ) {
    float scale = axis[m] > 0.0f ? exposureShoulder( axis[m], k ) / axis[m] : 1.0f;
    for ( int c = 0; c < n; c++ ) {
      encoded[m][c] = c <= m ? exposureLinearToSrgb( axis[c] * scale ) : 0.0f;
    }
  }
  for ( int b = 0; b < n; b++ ) {
    for ( int g = 0; g < n; g++ ) {
      for ( int r = 0; r < n; r++ ) {
        int m = r > g ? r : g;
        if ( b > m ) m = b;
        *out++ = encoded[m][r];
        *out++ = encoded[m][g];
        *out++ = encoded[m][b];
        *out++ = 1.0f;
      }
    }
  }
}

// The part of a photo that's on screen, in the photo's pixels from its top
// left, and the size to draw it at.
typedef struct {
  int x, y, width, height;
  int drawWidth, drawHeight;
} ExposureDraft;

static inline bool exposureDraftsEqual( ExposureDraft a, ExposureDraft b )
{
  return a.x == b.x && a.y == b.y && a.width == b.width && a.height == b.height
    && a.drawWidth == b.drawWidth && a.drawHeight == b.drawHeight;
}

// Works out what a slider frame has to draw of a photo of photoWidth x
// photoHeight pixels. left, top, right, bottom bound what's visible, in the
// photo's pixels (they may lie outside it), and screenScale is how many screen
// pixels each photo pixel covers. Returns false when nothing is visible, or
// when drawing the whole photo would cost about the same.
static inline bool exposureDraftFor( int photoWidth, int photoHeight,
                                     double left, double top, double right, double bottom,
                                     double screenScale, ExposureDraft *draft )
{
  if ( photoWidth <= 0 || photoHeight <= 0 ) return false;
  if ( !isfinite( left ) || !isfinite( top ) || !isfinite( right ) || !isfinite( bottom )
    || !isfinite( screenScale ) || screenScale <= 0 ) return false;
  // Never drawn larger than the photo's own pixels; the layer enlarges it
  double scale = fmin( 1.0, screenScale );
  // A couple of drawn pixels past the edge, so scaling never shows a seam
  double margin = ceil( 2.0 / scale );
  double x0 = fmax( 0, floor( left - margin ) );
  double y0 = fmax( 0, floor( top - margin ) );
  double x1 = fmin( photoWidth, ceil( right + margin ) );
  double y1 = fmin( photoHeight, ceil( bottom + margin ) );
  if ( right <= left || bottom <= top || x1 <= x0 || y1 <= y0 ) return false;
  ExposureDraft result = {
    .x = (int)x0,
    .y = (int)y0,
    .width = (int)( x1 - x0 ),
    .height = (int)( y1 - y0 ),
    .drawWidth = (int)fmax( 1, ceil( ( x1 - x0 ) * scale ) ),
    .drawHeight = (int)fmax( 1, ceil( ( y1 - y0 ) * scale ) ),
  };
  double drawn = (double)result.drawWidth * result.drawHeight;
  if ( drawn > 0.75 * photoWidth * photoHeight ) return false;
  *draft = result;
  return true;
}

#endif
