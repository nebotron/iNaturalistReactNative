// Tests InatLosslessJpegCrop (ios/vendor/InatLosslessJpeg): a cropped photo's
// pixels must decode exactly as the same region of the original, shown upright
// whatever its EXIF orientation, and the region reported must be the one kept.
// Plain C over libjpeg-turbo, so it also runs off a Mac:
//   ios/tests/run.sh LosslessJpegCrop
// Built with the sources in ios/vendor/InatLosslessJpeg/sources.txt (see
// LosslessJpegCropTest.sources).

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "jpeglib.h"
#include "InatLosslessJpegCrop.h"

static int failures = 0;

#define CHECK( cond, ... ) do { \
    if ( !( cond ) ) { \
      failures++; \
      fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
      fprintf( stderr, __VA_ARGS__ ); \
      fprintf( stderr, "\n" ); \
    } \
  } while ( 0 )

// ─── Fixtures ────────────────────────────────────────────────────────────────

// Texture with detail in every block, so a misplaced block can't go unnoticed
static unsigned char *patternRgb( int width, int height )
{
  unsigned char *rgb = malloc( (size_t)width * height * 3 );
  unsigned seed = 12345;
  for ( int y = 0; y < height; y++ ) {
    for ( int x = 0; x < width; x++ ) {
      seed = seed * 1103515245u + 12345u;
      unsigned noise = ( seed >> 16 ) & 0x3F;
      unsigned char *p = rgb + ( (size_t)y * width + x ) * 3;
      p[0] = (unsigned char)( ( x * 255 / width + noise ) & 0xFF );
      p[1] = (unsigned char)( ( y * 255 / height + 2 * noise ) & 0xFF );
      p[2] = (unsigned char)( ( ( x ^ y ) * 3 + noise ) & 0xFF );
    }
  }
  return rgb;
}

static void put16( unsigned char *p, unsigned v, int be )
{
  p[be ? 0 : 1] = (unsigned char)( v >> 8 );
  p[be ? 1 : 0] = (unsigned char)v;
}

static void put32( unsigned char *p, unsigned long v, int be )
{
  for ( int i = 0; i < 4; i++ ) {
    p[be ? i : 3 - i] = (unsigned char)( v >> ( 8 * ( 3 - i ) ) );
  }
}

// "Exif\0\0" + a TIFF with IFD0 = { Orientation } linking to an IFD1 (the
// thumbnail's) = { Compression }
static size_t exifSegment( unsigned char *out, int orientation, int bigEndian )
{
  memset( out, 0, 64 );
  memcpy( out, "Exif\0\0", 6 );
  unsigned char *t = out + 6;
  t[0] = t[1] = bigEndian ? 'M' : 'I';
  put16( t + 2, 42, bigEndian );
  put32( t + 4, 8, bigEndian );
  put16( t + 8, 1, bigEndian );                  // IFD0: one entry
  put16( t + 10, 0x0112, bigEndian );            // Orientation
  put16( t + 12, 3, bigEndian );                 // SHORT
  put32( t + 14, 1, bigEndian );
  put16( t + 18, (unsigned)orientation, bigEndian );
  put32( t + 22, 26, bigEndian );                // next IFD: IFD1
  put16( t + 26, 1, bigEndian );                 // IFD1: one entry
  put16( t + 28, 0x0103, bigEndian );            // Compression
  put16( t + 30, 3, bigEndian );
  put32( t + 32, 1, bigEndian );
  put16( t + 36, 6, bigEndian );
  put32( t + 40, 0, bigEndian );
  return 6 + 44;
}

static unsigned char *encodeJpeg( const unsigned char *rgb, int width, int height,
                                  int hSamp, int vSamp, int orientation, int bigEndian,
                                  int progressive, unsigned long *length )
{
  struct jpeg_compress_struct c;
  struct jpeg_error_mgr err;
  c.err = jpeg_std_error( &err );
  jpeg_create_compress( &c );
  unsigned char *out = NULL;
  jpeg_mem_dest( &c, &out, length );
  c.image_width = (JDIMENSION)width;
  c.image_height = (JDIMENSION)height;
  c.input_components = 3;
  c.in_color_space = JCS_RGB;
  jpeg_set_defaults( &c );
  jpeg_set_quality( &c, 92, TRUE );
  c.comp_info[0].h_samp_factor = hSamp;
  c.comp_info[0].v_samp_factor = vSamp;
  if ( progressive ) jpeg_simple_progression( &c );
  c.write_JFIF_header = FALSE;
  jpeg_start_compress( &c, TRUE );
  if ( orientation > 0 ) {
    unsigned char exif[64];
    size_t n = exifSegment( exif, orientation, bigEndian );
    jpeg_write_marker( &c, JPEG_APP0 + 1, exif, (unsigned)n );
  }
  // A color profile, which has to survive, and a camera's Multi-Picture
  // index of previews appended after the image, which a crop can't keep
  const unsigned char icc[] = "ICC_PROFILE\0\1\1fake profile";
  jpeg_write_marker( &c, JPEG_APP0 + 2, icc, sizeof( icc ) );
  const unsigned char mpf[] = "MPF\0MM\0\x2a\0\0\0\x08";
  jpeg_write_marker( &c, JPEG_APP0 + 2, mpf, sizeof( mpf ) );
  while ( c.next_scanline < c.image_height ) {
    JSAMPROW row = (JSAMPROW)( rgb + (size_t)c.next_scanline * width * 3 );
    jpeg_write_scanlines( &c, &row, 1 );
  }
  jpeg_finish_compress( &c );
  jpeg_destroy_compress( &c );
  return out;
}

// The luma plane, as stored. Luma isn't resampled, so the same DCT blocks
// decode to the same values wherever they sit.
static unsigned char *decodeLuma( const unsigned char *jpeg, size_t length,
                                  int *width, int *height )
{
  struct jpeg_decompress_struct d;
  struct jpeg_error_mgr err;
  d.err = jpeg_std_error( &err );
  jpeg_create_decompress( &d );
  jpeg_mem_src( &d, jpeg, (unsigned long)length );
  jpeg_read_header( &d, TRUE );
  d.out_color_space = JCS_GRAYSCALE;
  jpeg_start_decompress( &d );
  *width = (int)d.output_width;
  *height = (int)d.output_height;
  // calloc: the analyzer can't see libjpeg fill it
  unsigned char *luma = calloc( (size_t)*width * *height, 1 );
  while ( d.output_scanline < d.output_height ) {
    JSAMPROW row = luma + (size_t)d.output_scanline * *width;
    jpeg_read_scanlines( &d, &row, 1 );
  }
  jpeg_finish_decompress( &d );
  jpeg_destroy_decompress( &d );
  return luma;
}

// The stored plane as it's displayed under an EXIF orientation, by the
// definitions in the EXIF spec (row 0 / column 0 placement)
static unsigned char *displayed( const unsigned char *stored, int w, int h, int orientation,
                                 int *dw, int *dh )
{
  int transposed = orientation >= 5;
  *dw = transposed ? h : w;
  *dh = transposed ? w : h;
  unsigned char *out = malloc( (size_t)w * h );
  for ( int y = 0; y < *dh; y++ ) {
    for ( int x = 0; x < *dw; x++ ) {
      int sx, sy;
      switch ( orientation ) {
        case 2: sx = w - 1 - x; sy = y; break;
        case 3: sx = w - 1 - x; sy = h - 1 - y; break;
        case 4: sx = x; sy = h - 1 - y; break;
        case 5: sx = y; sy = x; break;
        case 6: sx = y; sy = h - 1 - x; break;
        case 7: sx = w - 1 - y; sy = h - 1 - x; break;
        case 8: sx = w - 1 - y; sy = x; break;
        default: sx = x; sy = y; break;
      }
      out[(size_t)y * *dw + x] = stored[(size_t)sy * w + sx];
    }
  }
  return out;
}

// Whether the JPEG has an APPn segment whose data starts with `prefix`
static int hasSegment( const unsigned char *jpeg, size_t length, unsigned marker,
                       const char *prefix, size_t prefixLength )
{
  size_t i = 2;
  while ( i + 4 <= length && jpeg[i] == 0xFF && jpeg[i + 1] != 0xDA ) {
    size_t segLength = ( (size_t)jpeg[i + 2] << 8 ) | jpeg[i + 3];
    if ( jpeg[i + 1] == marker && segLength - 2 >= prefixLength
         && memcmp( jpeg + i + 4, prefix, prefixLength ) == 0 ) {
      return 1;
    }
    i += 2 + segLength;
  }
  return 0;
}

// IFD0's orientation and its link to IFD1, read back from the output
static void exifOf( const unsigned char *jpeg, size_t length, int *orientation,
                    unsigned long *nextIfd )
{
  *orientation = -1;
  *nextIfd = 0xFFFFFFFF;
  size_t i = 2;
  while ( i + 4 <= length && jpeg[i] == 0xFF ) {
    unsigned marker = jpeg[i + 1];
    size_t segLength = ( (size_t)jpeg[i + 2] << 8 ) | jpeg[i + 3];
    const unsigned char *data = jpeg + i + 4;
    if ( marker == 0xE1 && segLength >= 8 && memcmp( data, "Exif\0\0", 6 ) == 0 ) {
      const unsigned char *t = data + 6;
      int be = t[0] == 'M';
      unsigned long ifd = be
        ? ( (unsigned long)t[4] << 24 | t[5] << 16 | t[6] << 8 | t[7] )
        : ( (unsigned long)t[7] << 24 | t[6] << 16 | t[5] << 8 | t[4] );
      unsigned count = be ? ( t[ifd] << 8 | t[ifd + 1] ) : ( t[ifd + 1] << 8 | t[ifd] );
      const unsigned char *entry = t + ifd + 2;
      *orientation = be ? ( entry[8] << 8 | entry[9] ) : ( entry[9] << 8 | entry[8] );
      const unsigned char *next = t + ifd + 2 + count * 12;
      *nextIfd = (unsigned long)next[0] | next[1] | next[2] | next[3];
      return;
    }
    if ( marker == 0xDA ) return;
    i += 2 + segLength;
  }
}

// ─── Cases ───────────────────────────────────────────────────────────────────

static void checkCrop( int width, int height, int hSamp, int vSamp, int orientation,
                       int bigEndian, int progressive,
                       double x, double y, double w, double h )
{
  char label[160];
  snprintf( label, sizeof( label ), "%dx%d %dx%d orientation %d%s%s crop %.2f,%.2f %.2fx%.2f",
            width, height, hSamp, vSamp, orientation, bigEndian ? " MM" : "",
            progressive ? " progressive" : "", x, y, w, h );
  unsigned char *rgb = patternRgb( width, height );
  unsigned long jpegLength = 0;
  unsigned char *jpeg = encodeJpeg( rgb, width, height, hSamp, vSamp, orientation, bigEndian,
                                    progressive, &jpegLength );
  int sw, sh, dw, dh;
  unsigned char *stored = decodeLuma( jpeg, jpegLength, &sw, &sh );
  unsigned char *display = displayed( stored, sw, sh, orientation, &dw, &dh );

  InatLosslessJpegCropResult result;
  char error[200] = "";
  int ok = InatLosslessJpegCrop( jpeg, jpegLength, x, y, w, h, &result, error, sizeof( error ) );
  // A photo less than a block across, mirrored or rotated, is nothing but the
  // partial edge blocks the transform has to drop: refused, to be re-encoded
  // (which edges a transform drops: transupp.h)
  int dropsRight = orientation == 2 || orientation == 3 || orientation == 7 || orientation == 8;
  int dropsBottom = orientation == 3 || orientation == 4 || orientation == 6 || orientation == 7;
  int allBlocksPartial = ( dropsRight && sw < 8 * hSamp ) || ( dropsBottom && sh < 8 * vSamp );
  if ( allBlocksPartial ) {
    CHECK( !ok, "%s: cropped a photo with no whole blocks", label );
    if ( ok ) free( result.data );
    ok = 0;
  } else {
    CHECK( ok, "%s: crop failed: %s", label, error );
  }
  if ( ok ) {
    int expectedOrientation = orientation > 0 ? orientation : 1;
    CHECK( result.orientation == expectedOrientation, "%s: read orientation %d",
           label, result.orientation );
    CHECK( result.displayWidth == dw && result.displayHeight == dh,
           "%s: display size %dx%d, expected %dx%d", label,
           result.displayWidth, result.displayHeight, dw, dh );

    // Covers what was asked for, give or take the block grid: the top-left
    // corner moves out to a block boundary, and in where a rotation dropped
    // the partial blocks at that edge
    int left = (int)( x * dw ), top = (int)( y * dh );
    int right = (int)( ( x + w ) * dw + 0.999999 ), bottom = (int)( ( y + h ) * dh + 0.999999 );
    if ( right > dw ) right = dw;
    if ( bottom > dh ) bottom = dh;
    CHECK( result.cropX >= 0 && result.cropX > left - 16 && result.cropX < left + 16,
           "%s: cropX %d for left %d", label, result.cropX, left );
    CHECK( result.cropY >= 0 && result.cropY > top - 16 && result.cropY < top + 16,
           "%s: cropY %d for top %d", label, result.cropY, top );
    int keptRight = result.cropX + result.cropWidth;
    int keptBottom = result.cropY + result.cropHeight;
    CHECK( keptRight <= dw && keptRight > right - 16,
           "%s: kept right %d for right %d", label, keptRight, right );
    CHECK( keptBottom <= dh && keptBottom > bottom - 16,
           "%s: kept bottom %d for bottom %d", label, keptBottom, bottom );

    int cw, ch;
    unsigned char *cropped = decodeLuma( result.data, result.length, &cw, &ch );
    CHECK( cw == result.cropWidth && ch == result.cropHeight,
           "%s: decoded %dx%d, reported %dx%d", label, cw, ch,
           result.cropWidth, result.cropHeight );
    if ( cw == result.cropWidth && ch == result.cropHeight && keptRight <= dw
         && keptBottom <= dh ) {
      // Flipping and rotating move blocks whole, but negate or transpose their
      // coefficients, and the inverse DCT's fixed-point rounding can then land
      // 1 apart
      int tolerance = orientation >= 2 ? 1 : 0;
      int worst = 0;
      for ( int yy = 0; yy < ch; yy++ ) {
        for ( int xx = 0; xx < cw; xx++ ) {
          int a = cropped[(size_t)yy * cw + xx];
          int b = display[(size_t)( result.cropY + yy ) * dw + result.cropX + xx];
          int diff = a > b ? a - b : b - a;
          if ( diff > worst ) worst = diff;
        }
      }
      CHECK( worst <= tolerance, "%s: pixels differ by up to %d", label, worst );
    }
    free( cropped );

    int outOrientation;
    unsigned long nextIfd;
    exifOf( result.data, result.length, &outOrientation, &nextIfd );
    CHECK( hasSegment( result.data, result.length, 0xE2, "ICC_PROFILE", 11 ),
           "%s: color profile dropped", label );
    CHECK( !hasSegment( result.data, result.length, 0xE2, "MPF", 4 ),
           "%s: Multi-Picture index kept", label );
    if ( orientation > 0 ) {
      CHECK( outOrientation == 1, "%s: output orientation %d", label, outOrientation );
      CHECK( nextIfd == 0, "%s: thumbnail IFD still linked", label );
    }
    free( result.data );
  }
  free( display );
  free( stored );
  free( jpeg );
  free( rgb );
}

static void checkRefusals( void )
{
  InatLosslessJpegCropResult result;
  char error[200];
  const unsigned char png[] = { 0x89, 'P', 'N', 'G', 0, 0, 0, 0 };
  CHECK( !InatLosslessJpegCrop( png, sizeof( png ), 0, 0, 1, 1, &result, error,
                                sizeof( error ) ), "accepted a PNG" );

  unsigned char *rgb = patternRgb( 64, 64 );
  unsigned long length = 0;
  unsigned char *jpeg = encodeJpeg( rgb, 64, 64, 2, 2, 1, 0, 0, &length );
  CHECK( !InatLosslessJpegCrop( jpeg, length, 0.5, 0.5, 0, 0.2, &result, error,
                                sizeof( error ) ), "accepted an empty crop" );
  CHECK( !InatLosslessJpegCrop( jpeg, length, 1.2, 0, 0.5, 0.5, &result, error,
                                sizeof( error ) ), "accepted a crop outside the photo" );
  // Cut off mid-scan: the decoder would pad it out with gray and warn
  CHECK( !InatLosslessJpegCrop( jpeg, length * 2 / 3, 0, 0, 1, 1, &result, error,
                                sizeof( error ) ), "accepted a truncated JPEG" );
  // Garbage after the header must fail without exit( )ing the process
  unsigned char *broken = malloc( length );
  memcpy( broken, jpeg, length );
  memset( broken + 200, 0xFF, length - 300 );
  InatLosslessJpegCrop( broken, length, 0, 0, 1, 1, &result, error, sizeof( error ) );
  free( broken );
  free( jpeg );
  free( rgb );
}

int main( void )
{
  const int sizes[][2] = { { 173, 131 }, { 160, 128 }, { 64, 40 }, { 17, 9 } };
  const int sampling[][2] = { { 1, 1 }, { 2, 2 }, { 2, 1 } };
  const double crops[][4] = {
    { 0.1, 0.2, 0.5, 0.6 },
    { 0, 0, 1, 1 },
    { 0.5, 0.5, 0.5, 0.5 },
    { 0.33, 0, 0.67, 0.4 },
    { 0.9, 0.85, 0.1, 0.15 },
  };
  for ( size_t s = 0; s < sizeof( sizes ) / sizeof( sizes[0] ); s++ ) {
    for ( size_t f = 0; f < sizeof( sampling ) / sizeof( sampling[0] ); f++ ) {
      for ( int orientation = 0; orientation <= 8; orientation++ ) {
        for ( size_t c = 0; c < sizeof( crops ) / sizeof( crops[0] ); c++ ) {
          checkCrop( sizes[s][0], sizes[s][1], sampling[f][0], sampling[f][1], orientation,
                     ( orientation + (int)c ) % 2, (int)( c == 3 ),
                     crops[c][0], crops[c][1], crops[c][2], crops[c][3] );
        }
      }
    }
  }
  checkRefusals( );
  if ( failures ) {
    fprintf( stderr, "%d failure(s)\n", failures );
    return 1;
  }
  printf( "LosslessJpegCropTest: all passed\n" );
  return 0;
}
