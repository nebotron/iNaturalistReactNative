import type { ImageZoomTransform } from "sharedHelpers/imageZoomTransformToCrop";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import { computeContainRect } from "sharedHelpers/normalizedCropTypes";

// eslint-disable-next-line import/prefer-default-export
export function normalizedCropToImageZoomTransform(
  imageWidth: number,
  imageHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  cropSize: number,
  crop: NormalizedCrop,
): ImageZoomTransform {
  "worklet";

  if (
    imageWidth <= 0
    || imageHeight <= 0
    || viewportWidth <= 0
    || viewportHeight <= 0
    || cropSize <= 0
    || crop.w <= 0
    || crop.h <= 0
  ) {
    return {
      scale: 1,
      translateX: 0,
      translateY: 0,
      focalX: 0,
      focalY: 0,
    };
  }

  const contain = computeContainRect(
    viewportWidth,
    viewportHeight,
    imageWidth,
    imageHeight,
  );
  const centerX = viewportWidth / 2;
  const centerY = viewportHeight / 2;

  const scaleFromWidth = cropSize / ( crop.w * contain.width );
  const scaleFromHeight = cropSize / ( crop.h * contain.height );
  const scale = Math.min( scaleFromWidth, scaleFromHeight );

  // Center the crop region in the crop square. Along an axis the region fills
  // this is the same as aligning its edge with the square's edge; along one it
  // doesn't (the whole photo shown when no subject was detected), it puts the
  // photo in the middle of the square instead of against its top or left edge.
  const totalTranslateX = -scale
    * ( contain.left + ( crop.x + crop.w / 2 ) * contain.width - centerX );
  const totalTranslateY = -scale
    * ( contain.top + ( crop.y + crop.h / 2 ) * contain.height - centerY );

  return {
    scale,
    translateX: totalTranslateX,
    translateY: totalTranslateY,
    focalX: 0,
    focalY: 0,
  };
}
