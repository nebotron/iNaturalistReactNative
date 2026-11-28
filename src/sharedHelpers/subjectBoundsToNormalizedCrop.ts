import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";

export interface NormalizedBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function subjectBoundsToNormalizedCrop(
  bounds: NormalizedBounds,
  imageWidth: number,
  imageHeight: number,
): NormalizedCrop {
  if (
    bounds.width <= 0
    || bounds.height <= 0
    || Number.isNaN( bounds.x )
    || Number.isNaN( bounds.y )
    || imageWidth <= 0
    || imageHeight <= 0
  ) {
    return {
      x: 0, y: 0, w: 1, h: 1,
    };
  }

  // The square side in pixels that circumscribes the subject. When the
  // subject is very large, pixelSide may exceed the image dimensions; the
  // caller is expected to letterbox rather than crop.
  const pixelSide = Math.max( bounds.width * imageWidth, bounds.height * imageHeight );

  const w = pixelSide / imageWidth;
  const h = pixelSide / imageHeight;

  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;

  // When the crop fits within the image, clamp position to stay in-bounds.
  // When the crop exceeds the image (letterbox case), center on the image
  // itself (not the subject) so the resulting letterboxing is split evenly
  // on both sides rather than landing unevenly on just one.
  const x = w <= 1
    ? Math.max( 0, Math.min( 1 - w, centerX - w / 2 ) )
    : ( 1 - w ) / 2;
  const y = h <= 1
    ? Math.max( 0, Math.min( 1 - h, centerY - h / 2 ) )
    : ( 1 - h ) / 2;

  return {
    x, y, w, h,
  };
}
