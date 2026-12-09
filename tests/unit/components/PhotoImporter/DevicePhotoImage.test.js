import { fireEvent, render, screen } from "@testing-library/react-native";
import DevicePhotoImage from "components/PhotoImporter/DevicePhotoImage";
import React from "react";
import { Image } from "react-native";

const GENERATED = "file://caches/directory/path/inatDeviceThumbnails/abc.jpg";
const ORIGINAL = "ph://original-photo";
const CELL_STYLE = { width: 100, height: 100 };

const mockInvalidate = jest.fn( );

jest.mock( "sharedHelpers/useDeviceImageThumbnail", ( ) => ( {
  __esModule: true,
  default: ( ) => "file://caches/directory/path/inatDeviceThumbnails/abc.jpg",
  invalidateDeviceImageThumbnail: ( ...args ) => mockInvalidate( ...args ),
  isGeneratedThumbnailUri: uri => Boolean( uri?.includes( "inatDeviceThumbnails" ) ),
} ) );

// The photo itself is a plain <Image> inside CachedImage, which carries no
// role or label of its own: what it is drawing is the whole assertion.
const photoSource = ( ) => screen.UNSAFE_getByType( Image ).props.source;
const photoImage = ( ) => screen.UNSAFE_getByType( Image );

describe( "DevicePhotoImage", ( ) => {
  beforeEach( ( ) => mockInvalidate.mockClear( ) );

  it( "draws the generated thumbnail", ( ) => {
    render( <DevicePhotoImage uri={ORIGINAL} cellWidth={100} /> );

    expect( photoSource( ) ).toEqual( { uri: GENERATED } );
  } );

  it( "falls back to the photo when its thumbnail won't decode", ( ) => {
    render( <DevicePhotoImage uri={ORIGINAL} cellWidth={100} /> );

    // An undecodable thumbnail is cached under the photo's key and handed to
    // every cell that asks for it, so without this the cell shows a placeholder
    // (or a black square) for as long as that file is on disk.
    fireEvent( photoImage( ), "error" );

    expect( photoSource( ) ).toEqual( { uri: ORIGINAL } );
    expect( mockInvalidate ).toHaveBeenCalledWith( GENERATED, ORIGINAL );
  } );

  it( "does not throw away the photo itself when that is what failed", ( ) => {
    render( <DevicePhotoImage uri={ORIGINAL} cellWidth={100} /> );
    fireEvent( photoImage( ), "error" );
    mockInvalidate.mockClear( );

    fireEvent( photoImage( ), "error" );

    expect( mockInvalidate ).not.toHaveBeenCalled( );
  } );

  describe( "pinchable", ( ) => {
    const renderPinchable = ( zoomSourceUri, zoomKey ) => (
      <DevicePhotoImage
        uri="file://cropped.jpg"
        cellWidth={100}
        style={CELL_STYLE}
        zoomSourceUri={zoomSourceUri}
        zoomKey={zoomKey}
        onZoomCropChange={jest.fn( )}
      />
    );

    it( "keeps the drawn photo mounted when its original moves to a kept copy", ( ) => {
      // A pinch's first crop copies the original to keep it, which moves the
      // cell's source; remounting the photo would blank it until the copy
      // loaded
      render( renderPinchable( "file://original.jpg", "file://photo.jpg" ) );
      const photo = screen.getByTestId( "ObsList.photo" );

      screen.rerender( renderPinchable( "file://kept-original.jpg", "file://photo.jpg" ) );

      expect( screen.getByTestId( "ObsList.photo" ) ).toBe( photo );
    } );

    it( "draws a new photo afresh", ( ) => {
      render( renderPinchable( "file://original.jpg", "file://photo.jpg" ) );
      const photo = screen.getByTestId( "ObsList.photo" );

      screen.rerender( renderPinchable( "file://other.jpg", "file://other.jpg" ) );

      expect( screen.getByTestId( "ObsList.photo" ) ).not.toBe( photo );
    } );
  } );
} );
