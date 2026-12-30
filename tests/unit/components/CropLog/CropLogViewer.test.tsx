import {
  act, fireEvent, screen, waitFor,
} from "@testing-library/react-native";
import CropLogViewer from "components/CropLog/CropLogViewer";
import initI18next from "i18n/initI18next";
import React from "react";
import {
  Dimensions, Image, NativeModules, StyleSheet,
} from "react-native";
import {
  deleteAnimalCrop, getAnimalCrop, getAnimalCropLogAsArray, saveAnimalCrop,
} from "sharedHelpers/animalCropLog";
import { deleteImportCrop, getImportCrops, saveImportCrop } from "sharedHelpers/importCropSamples";
import { renderComponent } from "tests/helpers/render";

const mockNavigate = jest.fn( );
jest.mock( "@react-navigation/native", ( ) => ( {
  ...jest.requireActual( "@react-navigation/native" ),
  useIsFocused: ( ) => true,
  useNavigation: ( ) => ( { navigate: mockNavigate } ),
} ) );

jest.mock( "sharedHelpers/ensureLocalImageForCrop", ( ) => ( {
  __esModule: true,
  default: jest.fn( uri => Promise.resolve( uri ) ),
} ) );

jest.mock( "components/LoginSignUp/AuthenticationService", ( ) => ( {
  isCurrentUser: jest.fn( async ( ) => true ),
} ) );

const originalImageCropper = NativeModules.ImageCropper;
const url = ( id: number ) => `https://static.inaturalist.org/photos/${id}/large.jpg`;
const DETECTED = {
  x: 0.5, y: 0.5, w: 0.25, h: 0.25,
};
const WRONG = {
  x: 0, y: 0, w: 0.1, h: 0.1,
};

beforeAll( async ( ) => { await initI18next( ); } );

let photoId = 100;
let wrongUrl: string;
let rightUrl: string;
beforeEach( ( ) => {
  jest.clearAllMocks( );
  global.fetch = jest.fn( ( ) => Promise.resolve( { ok: true, status: 200 } ) ) as never;
  jest.spyOn( Image, "getSize" ).mockImplementation( ( _uri, onSuccess ) => {
    onSuccess?.( 1000, 1000 );
    return Promise.resolve( { width: 1000, height: 1000 } );
  } );
  NativeModules.ImageCropper = {
    detectSubjectBounds: jest.fn( ( ) => Promise.resolve( {
      x: 0.5, y: 0.5, width: 0.25, height: 0.25, confidence: 0.8,
    } ) ),
  };
  getAnimalCropLogAsArray( ).forEach( entry => deleteAnimalCrop( entry.url ) );
  photoId += 2;
  wrongUrl = url( photoId );
  rightUrl = url( photoId + 1 );
  // The right label is the more recent one
  const now = jest.spyOn( Date, "now" ).mockReturnValue( 1 );
  saveAnimalCrop( wrongUrl, WRONG );
  now.mockRestore( );
  saveAnimalCrop( rightUrl, DETECTED );
} );

afterAll( ( ) => { NativeModules.ImageCropper = originalImageCropper; } );

const showLeastLikely = async ( ) => {
  renderComponent( <CropLogViewer /> );
  fireEvent.press( screen.getByText( "Least likely" ) );
  await waitFor( ( ) => expect( screen.getAllByLabelText( "Keep label" ) ).toHaveLength( 2 ) );
};

describe( "CropLogViewer", ( ) => {
  it( "can put the least likely label first and use the AI crop for it", async ( ) => {
    await showLeastLikely( );
    fireEvent.press( screen.getAllByLabelText( "Use AI crop" )[0] );

    expect( getAnimalCrop( wrongUrl ) ).toMatchObject( DETECTED );
    expect( screen.getAllByLabelText( "Keep label" ) ).toHaveLength( 1 );
  } );

  it( "takes a kept label out of the ranking but not the log", async ( ) => {
    await showLeastLikely( );
    fireEvent.press( screen.getAllByLabelText( "Keep label" )[0] );

    expect( screen.getAllByLabelText( "Keep label" ) ).toHaveLength( 1 );
    expect( getAnimalCrop( wrongUrl ) ).toMatchObject( WRONG );
  } );

  it( "keeps a label in use for the grid after it's redrawn in the editor", async ( ) => {
    await showLeastLikely( );
    fireEvent.press( screen.getAllByLabelText( "Crop photo" )[0] );
    const [screenName, params] = mockNavigate.mock.calls[0];
    expect( screenName ).toBe( "ImageCropEditor" );
    expect( params ).toMatchObject( { imageUri: wrongUrl, cvOnly: true } );

    const redrawn = {
      x: 0.25, y: 0.25, w: 0.5, h: 0.5,
    };
    act( ( ) => {
      saveAnimalCrop( wrongUrl, redrawn, { notForGrid: true } );
      params.onCropSaved( );
    } );

    expect( getAnimalCrop( wrongUrl ) ).toMatchObject( redrawn );
    expect( getAnimalCrop( wrongUrl )?.notForGrid ).toBeFalsy( );
  } );

  it( "frames the photo on both the label and the AI crop", async ( ) => {
    await showLeastLikely( );
    const { width } = Dimensions.get( "window" );

    // The first label is far from the AI crop, together covering 3/4 of the
    // photo; the second matches it, so the photo is framed on that 1/4
    const [wrong, right] = screen.getAllByTestId( "CropLogViewer.photo" );
    expect( StyleSheet.flatten( wrong.props.style ).width ).toBeCloseTo( width / 0.75 );
    expect( StyleSheet.flatten( right.props.style ).width ).toBeCloseTo( width / 0.25 );
  } );

  it( "deletes an entry without asking", async ( ) => {
    await showLeastLikely( );
    fireEvent.press( screen.getAllByLabelText( "Delete entry" )[0] );

    expect( getAnimalCrop( wrongUrl ) ).toBeNull( );
  } );

  describe( "with an import crop", ( ) => {
    let importUrl: string;
    beforeEach( async ( ) => {
      NativeModules.ImageCropper.saveDetectionCopy = jest.fn( async ( ) => undefined );
      getImportCrops( ).forEach( entry => deleteImportCrop( entry.url ) );
      // Between the wrong label and the right one
      const now = jest.spyOn( Date, "now" ).mockReturnValue( 2 );
      await saveImportCrop( {
        photoKey: "ph://imported",
        sourceUri: "file:///original.jpg",
        size: { w: 1000, h: 1000 },
        crop: WRONG,
        startCrop: DETECTED,
        detection: { crop: DETECTED, confidence: 0.8 },
        uploadSized: false,
        session: "session",
      } );
      importUrl = getImportCrops( )[0].url;
      now.mockRestore( );
    } );

    it( "shows it among the recent ones, newest first", ( ) => {
      renderComponent( <CropLogViewer /> );

      // CachedImage draws the photo inside the view that has the testID
      const uris = screen.getAllByTestId( "CropLogViewer.photo" ).map( photo => {
        // eslint-disable-next-line testing-library/no-node-access
        const { source } = ( photo.children[0] as typeof photo ).props;
        return source.url || source.uri;
      } );
      expect( uris ).toEqual( [rightUrl, importUrl, wrongUrl] );
    } );

    it( "opens the editor on its label and keeps the new one", ( ) => {
      deleteAnimalCrop( wrongUrl );
      deleteAnimalCrop( rightUrl );
      renderComponent( <CropLogViewer /> );
      fireEvent.press( screen.getByLabelText( "Crop photo" ) );
      expect( getAnimalCrop( importUrl ) ).toMatchObject( WRONG );
      act( ( ) => {
        saveAnimalCrop( importUrl, DETECTED, { notForGrid: true } );
        mockNavigate.mock.calls[0][1].onCropSaved( );
      } );

      expect( getImportCrops( )[0] ).toMatchObject( DETECTED );
      expect( getAnimalCrop( importUrl ) ).toBeNull( );
    } );

    it( "deletes it", ( ) => {
      deleteAnimalCrop( wrongUrl );
      deleteAnimalCrop( rightUrl );
      renderComponent( <CropLogViewer /> );
      fireEvent.press( screen.getByLabelText( "Delete entry" ) );

      expect( getImportCrops( ) ).toEqual( [] );
      expect( screen.queryByTestId( "CropLogViewer.photo" ) ).toBeNull( );
    } );
  } );
} );
