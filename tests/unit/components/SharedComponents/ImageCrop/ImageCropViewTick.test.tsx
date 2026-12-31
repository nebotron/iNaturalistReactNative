import { fireEvent, screen } from "@testing-library/react-native";
import ImageCropView from "components/SharedComponents/ImageCrop/ImageCropView";
import initI18next from "i18n/initI18next";
import React from "react";
import type { ReactTestInstance } from "react-test-renderer";
import { renderComponent } from "tests/helpers/render";

jest.mock( "components/MediaViewer/SharedZoomableImage", ( ) => {
  const { View: MockView } = jest.requireActual( "react-native" );
  return { __esModule: true, default: ( ) => <MockView /> };
} );

const renderCropper = ( width: number, height: number ) => {
  renderComponent(
    <ImageCropView
      sourceUri="file:///photo.jpg"
      imageWidth={width}
      imageHeight={height}
      labels={{ confirm: "Confirm", instructions: "" }}
      onBack={jest.fn( )}
      onConfirm={jest.fn( )}
    />,
  );
  // Bubbles up to the crop area, which the back button sits in
  fireEvent( screen.getByTestId( "CropBackButton" ), "layout", {
    nativeEvent: { layout: { width: 400, height: 600 } },
  } );
  const track = screen.getByLabelText( "Adjust zoom" ).children[0] as ReactTestInstance;
  fireEvent( track, "layout", { nativeEvent: { layout: { width: 300 } } } );
};

describe( "ImageCropView zoom slider tick", ( ) => {
  beforeAll( async ( ) => { await initI18next( ); } );

  it( "marks the upload size on a photo larger than it", ( ) => {
    renderCropper( 4000, 3000 );
    expect( screen.getByTestId( "FineSlider.tick" ) ).toBeVisible( );
  } );

  it.each( [
    [2048, 1536],
    [1536, 2048],
    [1200, 900],
  ] )( "shows no tick on a %s x %s photo", ( width, height ) => {
    renderCropper( width, height );
    expect( screen.queryByTestId( "FineSlider.tick" ) ).toBeNull( );
  } );
} );
