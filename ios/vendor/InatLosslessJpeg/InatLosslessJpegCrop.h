// Lossless JPEG crop, for saving a cropped photo to Photos without re-encoding
// it: the kept DCT blocks are copied over as they are, so every pixel inside
// the crop decodes exactly as it did in the original. The photo's EXIF
// orientation is applied losslessly too, so the result is stored upright.
//
// The JPEG format limits where a lossless crop can start: its top-left corner
// moves up and left to the nearest block boundary (8 or 16 pixels, by the
// image's chroma subsampling), so the result can include up to 15 more pixels
// at those edges than asked for. Rotating or mirroring a photo whose size isn't
// a whole number of blocks also drops the partial blocks at the image's edge
// (fewer than 16 pixels), where the crop reaches it. `result` says which region
// was kept.
//
// Plain C over libjpeg-turbo, so ios/tests can exercise it without the app.

#ifndef INAT_LOSSLESS_JPEG_CROP_H
#define INAT_LOSSLESS_JPEG_CROP_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
  // The cropped JPEG, allocated with malloc: free( ) it.
  unsigned char *data;
  size_t length;
  // The photo's size as displayed (after its EXIF orientation), and the region
  // of it the cropped JPEG holds, in those pixels.
  int displayWidth;
  int displayHeight;
  int cropX;
  int cropY;
  int cropWidth;
  int cropHeight;
  // The EXIF orientation read from the original (1 when it has none). The
  // cropped JPEG is stored upright, with its orientation tag set to 1.
  int orientation;
} InatLosslessJpegCropResult;

// Crops `jpeg` to the region (x, y, w, h), given as fractions of the displayed
// (EXIF-oriented) photo's width and height. Returns 1 on success, filling
// `result`; returns 0 when the file can't be cropped losslessly (not a JPEG,
// corrupt, a lossless-mode JPEG, or the region is empty), writing why into
// `error`, and then the caller should fall back to decoding and re-encoding.
int InatLosslessJpegCrop( const unsigned char *jpeg, size_t length,
                          double x, double y, double w, double h,
                          InatLosslessJpegCropResult *result,
                          char *error, size_t errorLength );

#ifdef __cplusplus
}
#endif

#endif
