import { fireEvent, screen } from "@testing-library/react-native";
import ImageCropView from "components/SharedComponents/ImageCrop/ImageCropView";
import initI18next from "i18n/initI18next";
import React from "react";
import { Dimensions } from "react-native";
import { renderComponent } from "tests/helpers/render";

const UPLOAD_SIZE_LABEL = /^Crop to/;

const renderCropper = ( hideUploadSize?: boolean ) => renderComponent(
  <ImageCropView
    sourceUri="file:///photo.jpg"
    imageWidth={4000}
    imageHeight={3000}
    labels={{ confirm: "Save", instructions: "Drag" }}
    onConfirm={jest.fn( )}
    hideUploadSize={hideUploadSize}
  />,
);

beforeAll( async ( ) => { await initI18next( ); } );

describe( "ImageCropView", ( ) => {
  it( "offers to snap the crop to the upload size", ( ) => {
    renderCropper( );
    expect( screen.getByLabelText( UPLOAD_SIZE_LABEL ) ).toBeVisible( );
  } );

  it( "leaves that out where the crop isn't for an upload", ( ) => {
    renderCropper( true );
    expect( screen.getByLabelText( "Save" ) ).toBeVisible( );
    expect( screen.queryByLabelText( UPLOAD_SIZE_LABEL ) ).toBeNull( );
  } );

  it( "outlines boxes where they are on the photo and accepts one", ( ) => {
    const onPress = jest.fn( );
    renderComponent(
      <ImageCropView
        sourceUri="file:///photo.jpg"
        imageWidth={1000}
        imageHeight={1000}
        labels={{ confirm: "Save", instructions: "Drag" }}
        onBack={jest.fn( )}
        onConfirm={jest.fn( )}
        boxes={[{
          crop: {
            x: 0.5, y: 0.25, w: 0.25, h: 0.5,
          },
          color: "green",
        }]}
        acceptBox={{ color: "green", label: "Accept", onPress }}
      />,
    );
    const { width } = Dimensions.get( "window" );
    // Bubbles up to the crop area, which the back button sits in
    fireEvent( screen.getByTestId( "CropBackButton" ), "layout", {
      nativeEvent: { layout: { width, height: width } },
    } );

    expect( screen.getByTestId( "ZoomedBox.green", { includeHiddenElements: true } ) )
      .toHaveStyle( {
        left: width / 2, top: width / 4, width: width / 4, height: width / 2,
      } );
    fireEvent.press( screen.getByLabelText( "Accept" ) );
    expect( onPress ).toHaveBeenCalledTimes( 1 );
  } );
} );
