import {
  fireEvent, render, screen, waitFor,
} from "@testing-library/react-native";
import CachedImage, {
  decodesWithFasterImage, holdFullSizeImages,
} from "components/SharedComponents/CachedImage";
import { FasterImageView } from "components/styledComponents";
import React from "react";
import { Image, NativeModules } from "react-native";

const REMOTE_GIF = "https://static.inaturalist.org/photos/1/original.gif";

const playsAnimation = ( ) => screen.UNSAFE_queryAllByType( Image ).length > 0
  && screen.UNSAFE_queryAllByType( FasterImageView ).length === 0;

// Only <Image> plays a GIF: FasterImageView draws its first frame
describe( "CachedImage with a GIF", ( ) => {
  it( "plays a local one at full resolution", ( ) => {
    render( <CachedImage source={{ uri: "file:///clip.gif" }} fullResolution /> );
    expect( playsAnimation( ) ).toBe( true );
  } );

  it( "plays a remote one", ( ) => {
    render( <CachedImage source={{ uri: REMOTE_GIF }} /> );
    expect( playsAnimation( ) ).toBe( true );
  } );

  it( "keeps a remote one still in a grid tile", ( ) => {
    render( <CachedImage source={{ uri: REMOTE_GIF }} maxPixelSize={300} /> );
    expect( playsAnimation( ) ).toBe( false );
  } );

  it( "has no still copy to draw over a local one", ( ) => {
    expect( decodesWithFasterImage( "file:///clip.gif", true ) ).toBe( false );
    expect( decodesWithFasterImage( "file:///photo.jpg", true ) ).toBe( true );
  } );

  // iOS's <Image> reports the size it's drawn at
  it( "reports the size of the file, not of the view", async ( ) => {
    const original = NativeModules.ImageCropper;
    NativeModules.ImageCropper = {
      ...original, imageSize: jest.fn( async ( ) => ( { width: 640, height: 360 } ) ),
    };
    const onLoad = jest.fn( );
    render( <CachedImage source={{ uri: "file:///clip.gif" }} onLoad={onLoad} /> );
    fireEvent( screen.UNSAFE_getByType( Image ), "load", {
      nativeEvent: { source: { width: 100, height: 100 } },
    } );
    await waitFor( ( ) => expect( onLoad ).toHaveBeenCalledWith( { width: 640, height: 360 } ) );
    expect( onLoad ).toHaveBeenCalledTimes( 1 );
    NativeModules.ImageCropper = original;
  } );
} );

describe( "holdFullSizeImages", ( ) => {
  it( "holds until the last holder lets go", ( ) => {
    const setHoldsFullSizeImages = jest.fn( );
    const original = NativeModules.FasterImageViewManager;
    NativeModules.FasterImageViewManager = { ...original, setHoldsFullSizeImages };
    const releaseFirst = holdFullSizeImages( );
    const releaseSecond = holdFullSizeImages( );
    releaseFirst( );
    releaseFirst( );
    expect( setHoldsFullSizeImages.mock.calls ).toEqual( [[true]] );
    releaseSecond( );
    expect( setHoldsFullSizeImages.mock.calls ).toEqual( [[true], [false]] );
    NativeModules.FasterImageViewManager = original;
  } );
} );
