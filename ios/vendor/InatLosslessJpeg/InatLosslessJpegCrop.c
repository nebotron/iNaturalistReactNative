#include "InatLosslessJpegCrop.h"

#include <math.h>
#include <setjmp.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "jpeglib.h"
#include "transupp.h"

// ─── Errors ──────────────────────────────────────────────────────────────────
// libjpeg's default error handler calls exit( ). Jump back out instead.

typedef struct {
  struct jpeg_error_mgr pub;
  jmp_buf jump;
  char message[JMSG_LENGTH_MAX];
} CropErrorManager;

static void cropErrorExit( j_common_ptr cinfo )
{
  CropErrorManager *err = (CropErrorManager *)cinfo->err;
  ( *cinfo->err->format_message )( cinfo, err->message );
  longjmp( err->jump, 1 );
}

// Warnings (corrupt data the decoder worked around) are counted, not printed:
// a photo that needed them isn't copied block for block, so it's refused.
static void cropOutputMessage( j_common_ptr cinfo ) { (void)cinfo; }

static void setError( char *error, size_t errorLength, const char *message )
{
  if ( error && errorLength > 0 ) snprintf( error, errorLength, "%s", message );
}

// ─── EXIF ────────────────────────────────────────────────────────────────────
// Just enough TIFF to find IFD0's Orientation tag and the link to IFD1 (the
// embedded thumbnail). `tiff` starts at the TIFF header, after "Exif\0\0".

static const unsigned kOrientationTag = 0x0112;

static unsigned read16( const JOCTET *p, int bigEndian )
{
  return bigEndian
    ? ( (unsigned)p[0] << 8 ) | p[1]
    : ( (unsigned)p[1] << 8 ) | p[0];
}

static unsigned long read32( const JOCTET *p, int bigEndian )
{
  return bigEndian
    ? ( (unsigned long)p[0] << 24 ) | ( (unsigned long)p[1] << 16 )
      | ( (unsigned long)p[2] << 8 ) | p[3]
    : ( (unsigned long)p[3] << 24 ) | ( (unsigned long)p[2] << 16 )
      | ( (unsigned long)p[1] << 8 ) | p[0];
}

static void write16( JOCTET *p, unsigned value, int bigEndian )
{
  p[bigEndian ? 0 : 1] = (JOCTET)( ( value >> 8 ) & 0xFF );
  p[bigEndian ? 1 : 0] = (JOCTET)( value & 0xFF );
}

// IFD0's offset and entry count, or 0 when the TIFF structure doesn't hold up.
static int findIfd0( const JOCTET *tiff, size_t length, int *bigEndian,
                     unsigned long *ifdOffset, unsigned *entryCount )
{
  if ( length < 8 ) return 0;
  if ( tiff[0] == 'M' && tiff[1] == 'M' ) {
    *bigEndian = 1;
  } else if ( tiff[0] == 'I' && tiff[1] == 'I' ) {
    *bigEndian = 0;
  } else {
    return 0;
  }
  if ( read16( tiff + 2, *bigEndian ) != 42 ) return 0;
  *ifdOffset = read32( tiff + 4, *bigEndian );
  if ( *ifdOffset > length - 2 ) return 0;
  *entryCount = read16( tiff + *ifdOffset, *bigEndian );
  if ( *ifdOffset + 2 + (unsigned long)*entryCount * 12 + 4 > length ) return 0;
  return 1;
}

static JOCTET *findOrientationEntry( JOCTET *tiff, size_t length, int *bigEndian )
{
  unsigned long ifd;
  unsigned count;
  if ( !findIfd0( tiff, length, bigEndian, &ifd, &count ) ) return NULL;
  for ( unsigned i = 0; i < count; i++ ) {
    JOCTET *entry = tiff + ifd + 2 + i * 12;
    // SHORT, count 1: the value sits in the entry's first two value bytes
    if ( read16( entry, *bigEndian ) == kOrientationTag
         && read16( entry + 2, *bigEndian ) == 3 ) {
      return entry;
    }
  }
  return NULL;
}

static int exifOrientation( JOCTET *tiff, size_t length )
{
  int bigEndian;
  JOCTET *entry = findOrientationEntry( tiff, length, &bigEndian );
  if ( !entry ) return 1;
  unsigned value = read16( entry + 8, bigEndian );
  return value >= 1 && value <= 8
    ? (int)value
    : 1;
}

// The pixels are stored upright once transformed, so the tag has to say so,
// or every viewer would turn them again. The embedded thumbnail (IFD1) still
// shows the whole uncropped photo, so unlink it.
static void markExifUprightWithoutThumbnail( JOCTET *tiff, size_t length )
{
  int bigEndian;
  JOCTET *entry = findOrientationEntry( tiff, length, &bigEndian );
  if ( entry ) write16( entry + 8, 1, bigEndian );
  unsigned long ifd;
  unsigned count;
  if ( findIfd0( tiff, length, &bigEndian, &ifd, &count ) ) {
    memset( tiff + ifd + 2 + (unsigned long)count * 12, 0, 4 );
  }
}

// Multi-Picture Format: byte offsets to images appended after this one (a
// camera's large previews), which a cropped file doesn't have.
static int isMpfMarker( jpeg_saved_marker_ptr marker )
{
  return marker->marker == JPEG_APP0 + 2
    && marker->data_length >= 4
    && memcmp( marker->data, "MPF\0", 4 ) == 0;
}

static void dropMpfMarkers( j_decompress_ptr src )
{
  jpeg_saved_marker_ptr *link = &src->marker_list;
  while ( *link ) {
    if ( isMpfMarker( *link ) ) {
      *link = ( *link )->next;
    } else {
      link = &( *link )->next;
    }
  }
}

static int isExifMarker( jpeg_saved_marker_ptr marker )
{
  return marker->marker == JPEG_APP0 + 1
    && marker->data_length >= 6
    && memcmp( marker->data, "Exif\0\0", 6 ) == 0;
}

// ─── Crop ────────────────────────────────────────────────────────────────────

// The lossless transform that turns pixels stored with this EXIF orientation
// upright
static JXFORM_CODE uprightTransform( int orientation )
{
  switch ( orientation ) {
    case 2: return JXFORM_FLIP_H;
    case 3: return JXFORM_ROT_180;
    case 4: return JXFORM_FLIP_V;
    case 5: return JXFORM_TRANSPOSE;
    case 6: return JXFORM_ROT_90;
    case 7: return JXFORM_TRANSVERSE;
    case 8: return JXFORM_ROT_270;
    default: return JXFORM_NONE;
  }
}

int InatLosslessJpegCrop( const unsigned char *jpeg, size_t length,
                          double x, double y, double w, double h,
                          InatLosslessJpegCropResult *result,
                          char *error, size_t errorLength )
{
  if ( !jpeg || length < 4 || jpeg[0] != 0xFF || jpeg[1] != 0xD8 ) {
    setError( error, errorLength, "not a JPEG" );
    return 0;
  }
  if ( !result || !( w > 0 ) || !( h > 0 ) ) {
    setError( error, errorLength, "empty crop" );
    return 0;
  }
  memset( result, 0, sizeof( *result ) );

  struct jpeg_decompress_struct src;
  struct jpeg_compress_struct dst;
  // One error manager, so one setjmp catches both sides
  CropErrorManager err;
  err.message[0] = '\0';
  // What a longjmp has to clean up lives on the heap: automatic variables
  // changed after setjmp have no reliable value once it returns again
  typedef struct {
    int dstCreated;
    unsigned char *buffer;
    unsigned long length;
  } CropState;
  CropState *state = calloc( 1, sizeof( CropState ) );
  if ( !state ) {
    setError( error, errorLength, "out of memory" );
    return 0;
  }

  src.err = jpeg_std_error( &err.pub );
  err.pub.error_exit = cropErrorExit;
  err.pub.output_message = cropOutputMessage;
  dst.err = &err.pub;

  jpeg_create_decompress( &src );
  if ( setjmp( err.jump ) ) {
    setError( error, errorLength, err.message );
    if ( state->dstCreated ) jpeg_destroy_compress( &dst );
    jpeg_destroy_decompress( &src );
    free( state->buffer );
    free( state );
    return 0;
  }

  jpeg_mem_src( &src, jpeg, (unsigned long)length );
  jcopy_markers_setup( &src, JCOPYOPT_ALL );
  jpeg_read_header( &src, TRUE );

  int orientation = 1;
  jpeg_saved_marker_ptr exif = NULL;
  for ( jpeg_saved_marker_ptr marker = src.marker_list; marker; marker = marker->next ) {
    if ( isExifMarker( marker ) ) {
      exif = marker;
      orientation = exifOrientation( marker->data + 6, marker->data_length - 6 );
      break;
    }
  }
  int transposed = orientation >= 5;
  int displayWidth = (int)( transposed ? src.image_height : src.image_width );
  int displayHeight = (int)( transposed ? src.image_width : src.image_height );

  // Whole pixels covering the region, as ImageCropper's re-encoding crop
  // takes them (CGRectIntegral), clipped to the photo
  double left = floor( x * displayWidth );
  double top = floor( y * displayHeight );
  double right = ceil( ( x + w ) * displayWidth );
  double bottom = ceil( ( y + h ) * displayHeight );
  if ( left < 0 ) left = 0;
  if ( top < 0 ) top = 0;
  if ( right > displayWidth ) right = displayWidth;
  if ( bottom > displayHeight ) bottom = displayHeight;
  if ( right <= left || bottom <= top ) {
    setError( error, errorLength, "crop is outside the photo" );
    jpeg_destroy_decompress( &src );
    free( state );
    return 0;
  }

  JXFORM_CODE code = uprightTransform( orientation );
  jpeg_transform_info transform;
  memset( &transform, 0, sizeof( transform ) );
  transform.transform = code;
  // Partial blocks at the edge can't be rotated or mirrored; without trim
  // they'd land as garbage on the opposite side
  transform.trim = TRUE;

  // libjpeg crops in its own transformed frame, which lacks the trimmed
  // partial blocks. Where the transform puts the source's right or bottom
  // edge at the left or top of the upright photo, that frame starts that many
  // pixels in. A block here is an iMCU: 8 pixels for one component, else 8
  // times the largest sampling factor.
  int blockWidth = src.num_components == 1 ? DCTSIZE : src.max_h_samp_factor * DCTSIZE;
  int blockHeight = src.num_components == 1 ? DCTSIZE : src.max_v_samp_factor * DCTSIZE;
  int partialRight = (int)( src.image_width % (JDIMENSION)blockWidth );
  int partialBottom = (int)( src.image_height % (JDIMENSION)blockHeight );
  int shiftX = 0;
  int shiftY = 0;
  switch ( code ) {
    case JXFORM_FLIP_H: shiftX = partialRight; break;
    case JXFORM_FLIP_V: shiftY = partialBottom; break;
    case JXFORM_ROT_180: shiftX = partialRight; shiftY = partialBottom; break;
    case JXFORM_ROT_90: shiftX = partialBottom; break;
    case JXFORM_ROT_270: shiftY = partialRight; break;
    case JXFORM_TRANSVERSE: shiftX = partialBottom; shiftY = partialRight; break;
    default: break;
  }
  double frameLeft = left - shiftX < 0 ? 0 : left - shiftX;
  double frameTop = top - shiftY < 0 ? 0 : top - shiftY;
  double frameRight = right - shiftX;
  double frameBottom = bottom - shiftY;
  if ( frameRight <= frameLeft || frameBottom <= frameTop ) {
    setError( error, errorLength, "crop is inside the edge blocks a rotation drops" );
    jpeg_destroy_decompress( &src );
    free( state );
    return 0;
  }

  transform.crop = TRUE;
  transform.crop_xoffset = (JDIMENSION)frameLeft;
  transform.crop_xoffset_set = JCROP_POS;
  transform.crop_yoffset = (JDIMENSION)frameTop;
  transform.crop_yoffset_set = JCROP_POS;
  transform.crop_width = (JDIMENSION)( frameRight - frameLeft );
  transform.crop_width_set = JCROP_POS;
  transform.crop_height = (JDIMENSION)( frameBottom - frameTop );
  transform.crop_height_set = JCROP_POS;
  if ( !jtransform_request_workspace( &src, &transform )
       // The block size libjpeg used has to be the one the shift assumed
       || transform.iMCU_sample_width != ( transposed ? blockHeight : blockWidth )
       || transform.iMCU_sample_height != ( transposed ? blockWidth : blockHeight ) ) {
    setError( error, errorLength, "transform not possible" );
    jpeg_destroy_decompress( &src );
    free( state );
    return 0;
  }

  jvirt_barray_ptr *srcCoefficients = jpeg_read_coefficients( &src );
  if ( err.pub.num_warnings > 0 ) {
    setError( error, errorLength, "corrupt JPEG data" );
    jpeg_destroy_decompress( &src );
    free( state );
    return 0;
  }

  jpeg_create_compress( &dst );
  state->dstCreated = 1;
  jpeg_copy_critical_parameters( &src, &dst );
  jvirt_barray_ptr *dstCoefficients
    = jtransform_adjust_parameters( &src, &dst, srcCoefficients, &transform );
  // Huffman tables fitted to the cropped data: smaller, and still lossless
  dst.optimize_coding = TRUE;
  if ( exif ) markExifUprightWithoutThumbnail( exif->data + 6, exif->data_length - 6 );
  dropMpfMarkers( &src );

  jpeg_mem_dest( &dst, &state->buffer, &state->length );
  jpeg_write_coefficients( &dst, dstCoefficients );
  jcopy_markers_execute( &src, &dst, JCOPYOPT_ALL );
  jtransform_execute_transform( &src, &dst, srcCoefficients, &transform );
  jpeg_finish_compress( &dst );
  jpeg_destroy_compress( &dst );
  jpeg_finish_decompress( &src );
  jpeg_destroy_decompress( &src );

  result->data = state->buffer;
  result->length = state->length;
  result->displayWidth = displayWidth;
  result->displayHeight = displayHeight;
  result->cropX = shiftX + (int)( transform.x_crop_offset * transform.iMCU_sample_width );
  result->cropY = shiftY + (int)( transform.y_crop_offset * transform.iMCU_sample_height );
  result->cropWidth = (int)transform.output_width;
  result->cropHeight = (int)transform.output_height;
  result->orientation = orientation;
  free( state );
  return 1;
}
