import { screen } from "@testing-library/react-native";
import ImageCropView from "components/SharedComponents/ImageCrop/ImageCropView";
import initI18next from "i18n/initI18next";
import React from "react";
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
} );
