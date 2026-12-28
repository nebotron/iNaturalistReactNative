import { makeMutable } from "react-native-reanimated";
import * as Worklets from "react-native-worklets";
import readImageZoomTransform from "sharedHooks/imageZoom/readImageZoomTransform";

describe( "readImageZoomTransform", ( ) => {
  it( "reads every value, in one trip to the UI thread", ( ) => {
    const runOnUISync = jest.spyOn( Worklets, "runOnUISync" );

    expect( readImageZoomTransform( {
      scale: makeMutable( 2.5 ),
      translate: { x: makeMutable( -12 ), y: makeMutable( 34 ) },
      focal: { x: makeMutable( 5 ), y: makeMutable( -6 ) },
    } ) ).toEqual( {
      scale: 2.5, translateX: -12, translateY: 34, focalX: 5, focalY: -6,
    } );
    expect( runOnUISync ).toHaveBeenCalledTimes( 1 );
    runOnUISync.mockRestore( );
  } );
} );
