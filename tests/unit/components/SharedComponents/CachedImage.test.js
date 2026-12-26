import { render, screen } from "@testing-library/react-native";
import CachedImage, { holdFullSizeImages } from "components/SharedComponents/CachedImage";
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
