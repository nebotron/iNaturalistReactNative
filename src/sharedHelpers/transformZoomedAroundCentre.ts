import type { ImageZoomTransform } from "sharedHelpers/imageZoomTransformToCrop";

// Rescale the image while keeping whatever is currently at the viewport centre
// fixed there (rather than snapping back to the image centre). Derived directly
// from the current transform (not by round-tripping through a normalized crop),
// since the crop rectangle gets clamped to the image bounds whenever the view is
// letterboxed -- e.g. by aspect ratio, or by panning past the image edge --
// which would otherwise throw off the fixed point and make the image drift as
// the slider moves.
const transformZoomedAroundCentre = (
  current: ImageZoomTransform,
  scale: number,
  centreX: number,
  centreY: number,
): ImageZoomTransform => {
  "worklet";

  if ( current.scale <= 0 ) {
    return {
      scale, translateX: 0, translateY: 0, focalX: 0, focalY: 0,
    };
  }
  const totalTx = current.translateX + current.focalX;
  const totalTy = current.translateY + current.focalY;
  const localX = centreX - totalTx / current.scale;
  const localY = centreY - totalTy / current.scale;
  return {
    scale,
    translateX: 0,
    translateY: 0,
    focalX: ( centreX - localX ) * scale,
    focalY: ( centreY - localY ) * scale,
  };
};

export default transformZoomedAroundCentre;
