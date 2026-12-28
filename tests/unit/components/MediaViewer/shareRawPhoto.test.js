import { copyFile, downloadFile } from "@dr.pogodin/react-native-fs";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import MediaViewer from "components/MediaViewer/MediaViewer";
import React from "react";
import { NativeModules, Share } from "react-native";
import { copyLibraryOriginal } from "sharedHelpers/findLibraryOriginal";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";

jest.mock( "sharedHelpers/findLibraryOriginal", ( ) => ( {
  copyLibraryOriginal: jest.fn( ),
  findObservationPhoto: ( ) => ( { obsPhoto: { photo: {} }, library: {} } ),
} ) );

const JPEG = /^file:\/\/.*\/share_photo_[^/]*\.jpg$/;

const decodeRawToJpeg = jest.fn( );
const convertToSRGBForSharing = jest.fn( );

const sharePhoto = async ( ) => {
  const photo = factory( "LocalPhoto", { id: 1, url: "https://example.com/photos/1/square.jpg" } );
  renderComponent( <MediaViewer photos={[photo]} /> );
  fireEvent.press( await screen.findByTestId( "MediaViewer.shareButton" ) );
  await waitFor( ( ) => expect( Share.share ).toHaveBeenCalled( ) );
  return Share.share.mock.calls[0][0].url;
};

describe( "sharing a photo from its library original", ( ) => {
  beforeEach( ( ) => {
    jest.clearAllMocks( );
    NativeModules.ImageCropper = {
      ...NativeModules.ImageCropper, convertToSRGBForSharing, decodeRawToJpeg,
    };
    convertToSRGBForSharing.mockResolvedValue( { converted: false } );
    jest.spyOn( Share, "share" ).mockResolvedValue( {} );
    copyLibraryOriginal.mockImplementation( async ( _query, base ) => `${base}.cr3` );
    copyFile.mockResolvedValue( undefined );
    downloadFile.mockReturnValue( { promise: Promise.resolve( { statusCode: 200 } ) } );
  } );

  it( "shares a developed JPEG, not the raw", async ( ) => {
    decodeRawToJpeg.mockImplementation( async ( _input, _max, outputPath ) => (
      { decoded: true, outputPath } ) );

    const url = await sharePhoto( );

    const [input, , output, sRGB] = decodeRawToJpeg.mock.calls[0];
    expect( sRGB ).toBe( true );
    expect( input ).toMatch( /\.cr3$/ );
    expect( url ).toMatch( JPEG );
    expect( url ).toBe( `file://${output}` );
  } );

  it( "shares the uploaded copy when the raw can't be developed", async ( ) => {
    decodeRawToJpeg.mockResolvedValue( { decoded: false, reason: "no raw decoder" } );

    const url = await sharePhoto( );

    expect( decodeRawToJpeg ).toHaveBeenCalled( );
    const written = [
      ...downloadFile.mock.calls.map( ( [{ toFile }] ) => toFile ),
      ...copyFile.mock.calls.map( ( [, dest] ) => dest ),
    ];
    expect( written ).toContain( url.replace( "file://", "" ) );
  } );

  it( "shares a JPEG original as it is", async ( ) => {
    copyLibraryOriginal.mockResolvedValue( "/tmp/original.jpg" );

    expect( await sharePhoto( ) ).toBe( "file:///tmp/original.jpg" );
    expect( decodeRawToJpeg ).not.toHaveBeenCalled( );
  } );

  it( "shares the sRGB copy of an HDR original", async ( ) => {
    copyLibraryOriginal.mockResolvedValue( "/tmp/original.hif" );
    convertToSRGBForSharing.mockResolvedValue( { converted: true, depth: 10 } );

    const url = await sharePhoto( );

    const [input, output] = convertToSRGBForSharing.mock.calls[0];
    expect( input ).toBe( "/tmp/original.hif" );
    expect( url ).toMatch( JPEG );
    expect( url ).toBe( `file://${output}` );
  } );

  it( "shares the original when it can't be converted", async ( ) => {
    copyLibraryOriginal.mockResolvedValue( "/tmp/original.hif" );
    convertToSRGBForSharing.mockRejectedValue( new Error( "no pixels" ) );

    expect( await sharePhoto( ) ).toBe( "file:///tmp/original.hif" );
  } );
} );
