import { render, screen } from "@testing-library/react-native";
import ObsImage from "components/ObservationsFlashList/ObsImage";
import ObsImageZoomable from "components/ObservationsFlashList/ObsImageZoomable";
import { FasterImageView } from "components/styledComponents";
import React from "react";
import { Image } from "react-native";

const uri = "https://static.inaturalist.org/photos/1/large.gif";

const playsAnimation = ( ) => screen.UNSAFE_queryAllByType( Image ).length > 0
  && screen.UNSAFE_queryAllByType( FasterImageView ).length === 0;

// Once uploaded, a GIF is drawn from its remote copy
describe( "a remote GIF in a grid tile", ( ) => {
  it( "plays when it's the user's own", ( ) => {
    render( <ObsImage uri={{ uri }} zoomable initialContainerSize={200} /> );
    expect( playsAnimation( ) ).toBe( true );
  } );

  it( "plays once the tile can be zoomed", ( ) => {
    render( <ObsImageZoomable uri={uri} size={200} playGif /> );
    expect( playsAnimation( ) ).toBe( true );
  } );

  it( "stays a still when it's someone else's", ( ) => {
    render( <ObsImage uri={{ uri }} autoDetectSubject initialContainerSize={200} /> );
    expect( playsAnimation( ) ).toBe( false );
  } );
} );
