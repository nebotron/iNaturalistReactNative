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

    describe( "framed", ( ) => {
      const CROP = {
        x: 0.25, y: 0.25, w: 0.5, h: 0.5,
      };
      const renderFramed = uri => (
        <DevicePhotoImage
          uri={uri}
          cellWidth={100}
          style={CELL_STYLE}
          zoomSourceUri={uri}
          zoomCrop={CROP}
          onZoomCropChange={jest.fn( )}
        />
      );
      // Native image views drawing the photo; a local file is drawn by
      // FasterImageView, which carries no role or label of its own
      const drawnImages = uri => screen.root.findAll( node => (
        typeof node.type === "string" && node.props.source?.url === uri
      ) );
      // The image inside the zoomable photo reports its dimensions
      const loadPhoto = ( ) => {
        const native = screen.getByTestId( "ObsList.photo" ).findAll( node => (
          typeof node.type === "string" && typeof node.props.onSuccess === "function"
        ) )[0];
        fireEvent( native, "success", { nativeEvent: { width: 4000, height: 3000 } } );
      };

      it( "never shows a framed photo whole before its framing is applied", ( ) => {
        const uri = "file://framed-first-view.jpg";
        render( renderFramed( uri ) );

        // Nothing drawing the photo shows: not the plain image (the whole
        // photo), nor the zoomable one, which can't be framed until the
        // photo's dimensions are known
        expect( drawnImages( uri ).length ).toBeGreaterThan( 0 );
        drawnImages( uri ).forEach( image => expect( image ).not.toBeVisible( ) );

        loadPhoto( );

        expect( screen.getByTestId( "ObsList.photo" ) ).toBeVisible( );
      } );

      it( "shows a framed photo at once when the list remounts its cell", ( ) => {
        render( renderFramed( "file://framed-scrolled-back.jpg" ) );
        loadPhoto( );
        screen.unmount( );

        // Scrolling recycles the cell; the photo's dimensions are remembered,
        // so it's framed from the first frame rather than waiting to load
        const uri = "file://framed-scrolled-back.jpg";
        render( renderFramed( uri ) );

        expect( screen.getByTestId( "ObsList.photo" ) ).toBeVisible( );
        // Framed before loading: the sharper copy of the framed window, which
        // can only be placed once the photo's dimensions are known, is there
        expect(
          drawnImages( uri ).some( image => image.props.source.cropRect ),
        ).toBe( true );
      } );
    } );

    it( "draws a new photo afresh", ( ) => {
      render( renderPinchable( "file://original.jpg", "file://photo.jpg" ) );
      const photo = screen.getByTestId( "ObsList.photo" );

      screen.rerender( renderPinchable( "file://other.jpg", "file://other.jpg" ) );

      expect( screen.getByTestId( "ObsList.photo" ) ).not.toBe( photo );
    } );
  } );
} );
