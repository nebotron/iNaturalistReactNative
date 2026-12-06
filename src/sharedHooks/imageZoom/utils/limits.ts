import type { SharedValue } from "react-native-reanimated";

const right = ( width: number, scale: SharedValue<number> ) => {
  "worklet";

  return ( width * ( scale.value - 1 ) ) / 2;
};

const left = ( width: number, scale: SharedValue<number> ) => {
  "worklet";

  return -right( width, scale );
};

const bottom = ( height: number, scale: SharedValue<number> ) => {
  "worklet";

  return ( height * ( scale.value - 1 ) ) / 2;
};

const top = ( height: number, scale: SharedValue<number> ) => {
  "worklet";

  return -bottom( height, scale );
};

export const limits = {
  right,
  left,
  top,
  bottom,
};

// How far the image's centre may sit from the view's centre along one axis
// when letterbox panning is allowed. Zoomed in, the view's centre may reach
// the image's edge, so a subject near the edge can be centred. That slack
// shrinks as the image zooms out and is gone at scale 1, where the image is
// centred: otherwise zooming out around a point near the edge leaves the
// photo resting half off screen.
//   view  - the view's size along the axis
//   drawn - the image's size along the axis at scale 1 (fit inside the view)
export const letterboxLimit = ( view: number, drawn: number, scale: number ) => {
  "worklet";

  const cover = Math.max( 0, ( drawn * scale - view ) / 2 );
  const slack = scale > 1
    ? ( view / 2 ) * ( 1 - 1 / scale )
    : 0;
  return Math.min( ( drawn * scale ) / 2, cover + slack );
};
