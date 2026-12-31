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
import ensureLocalImageForCrop from "sharedHelpers/ensureLocalImageForCrop";
import { flushFirebaseWrites } from "sharedHelpers/firebaseBatch";
import { deleteImportCrop, getImportCrops, saveImportCrop } from "sharedHelpers/importCropSamples";
import type { NormalizedCrop } from "sharedHelpers/normalizedCropTypes";
import { renderComponent } from "tests/helpers/render";

jest.mock( "react-native-config", ( ) => ( { CROP_LOG_FIREBASE_URL: "https://log.example" } ) );

const mockNavigate = jest.fn( );
const mockNavigation = { navigate: mockNavigate, setOptions: jest.fn( ) };
jest.mock( "@react-navigation/native", ( ) => ( {
  ...jest.requireActual( "@react-navigation/native" ),
  useIsFocused: ( ) => true,
  useNavigation: ( ) => mockNavigation,
} ) );

interface CropViewProps {
  sourceUri: string;
  initialCrop: NormalizedCrop;
  onConfirm: ( crop: NormalizedCrop ) => void;
  onDelete: ( ) => void;
  boxes: { crop: NormalizedCrop; color: string }[];
  acceptBox: { onPress: ( ) => void };
}
let mockCropper: CropViewProps | null = null;
jest.mock( "components/SharedComponents/ImageCrop/ImageCropView", ( ) => ( {
  __esModule: true,
  default: ( props: CropViewProps ) => {
    mockCropper = props;
    return null;
  },
} ) );

jest.mock( "sharedHelpers/ensureLocalImageForCrop", ( ) => ( {
  ...jest.requireActual( "sharedHelpers/ensureLocalImageForCrop" ),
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
    prepareCropSource: jest.fn( async uri => ( { displayUri: uri, width: 1000, height: 500 } ) ),
  };
  mockCropper = null;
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
  await waitFor( ( ) => expect( mockCropper?.sourceUri ).toBe( wrongUrl ), { timeout: 5000 } );
};
// What Firebase was last sent for each photo
const sentToFirebase = async ( ) => {
  await act( ( ) => flushFirebaseWrites( ) );
  const writes = jest.mocked( global.fetch ).mock.calls
    .filter( ( [url] ) => url === "https://log.example/crop_log.json" )
    .map( ( [, options] ) => JSON.parse( options?.body as string ) );
  return Object.assign( {}, ...writes );
};
const key = ( photoUrl: string ) => encodeURIComponent( photoUrl ).replace( /\./g, "%2E" );

describe( "CropLogViewer", ( ) => {
  describe( "by least likely", ( ) => {
    it( "opens the cropper framed on the least likely label and the AI crop", async ( ) => {
      await showLeastLikely( );
      expect( mockCropper?.boxes.map( box => box.crop ) ).toEqual( [DETECTED, WRONG] );
      // Together 750 px wide of 1000, so all of the 500 px height
      expect( mockCropper?.initialCrop ).toEqual( {
        x: 0, y: 0, w: 0.75, h: 1,
      } );
      expect( mockNavigate ).not.toHaveBeenCalled( );
    } );

    it( "shows progress without taking room from the cropper", async ( ) => {
      jest.mocked( ensureLocalImageForCrop ).mockImplementation( uri => ( uri === rightUrl
        ? new Promise( ( ) => {} )
        : Promise.resolve( uri ) ) );
      await showLeastLikely( );

      expect( screen.getByText( "Checked 1 of 2 labels" ) ).toBeVisible( );
      expect( screen.getByTestId( "CropLogReview.progress" ) )
        .toHaveStyle( { position: "absolute" } );
      jest.mocked( ensureLocalImageForCrop ).mockImplementation( uri => Promise.resolve( uri ) );
    } );

    it( "saves a new framing to Firebase and goes on to the next", async ( ) => {
      saveAnimalCrop( wrongUrl, WRONG );
      await showLeastLikely( );
      const moved = {
        x: 0.25, y: 0.25, w: 0.25, h: 0.5,
      };
      act( ( ) => mockCropper?.onConfirm( moved ) );

      expect( getAnimalCrop( wrongUrl ) ).toEqual( moved );
      await waitFor( ( ) => expect( mockCropper?.sourceUri ).toBe( rightUrl ) );
      expect( ( await sentToFirebase( ) )[key( wrongUrl )] ).toEqual( { url: wrongUrl, ...moved } );
    } );

    it( "keeps the label exactly as it was when its box is accepted", async ( ) => {
      await showLeastLikely( );
      act( ( ) => mockCropper?.acceptBox.onPress( ) );

      expect( getAnimalCrop( wrongUrl ) ).toEqual( WRONG );
      await waitFor( ( ) => expect( mockCropper?.sourceUri ).toBe( rightUrl ) );
      expect( ( await sentToFirebase( ) )[key( wrongUrl )] ).toEqual( { url: wrongUrl, ...WRONG } );
    } );

    it( "saves the framing it opened on when that is confirmed", async ( ) => {
      await showLeastLikely( );
      const framing = mockCropper?.initialCrop as NormalizedCrop;
      act( ( ) => mockCropper?.onConfirm( framing ) );

      expect( getAnimalCrop( wrongUrl ) ).toEqual( framing );
    } );

    it( "leaves a label exactly as it was when nobody moved a framing of just it", async ( ) => {
      // Around the AI crop, so the framing is the label's square
      const around = {
        x: 0.4, y: 0.4, w: 0.4, h: 0.4,
      };
      saveAnimalCrop( wrongUrl, around );
      await showLeastLikely( );
      // 400 of 1000 px wide, so 400 of 500 high
      expect( mockCropper?.initialCrop.h ).toBeCloseTo( 0.8 );
      act( ( ) => mockCropper?.onConfirm( mockCropper.initialCrop ) );

      expect( getAnimalCrop( wrongUrl ) ).toEqual( around );
    } );

    it( "deletes an entry here and in Firebase, at every size", async ( ) => {
      await showLeastLikely( );
      act( ( ) => mockCropper?.onDelete( ) );

      expect( getAnimalCropLogAsArray( ).map( entry => entry.url ) ).toEqual( [rightUrl] );
      await waitFor( ( ) => expect( mockCropper?.sourceUri ).toBe( rightUrl ) );
      expect( await sentToFirebase( ) ).toMatchObject( {
        [key( wrongUrl )]: null,
        [key( wrongUrl.replace( "large", "original" ) )]: null,
        [key( wrongUrl.replace( "large", "medium" ) )]: null,
      } );
    } );

    it( "says so once every label is reviewed", async ( ) => {
      await showLeastLikely( );
      act( ( ) => mockCropper?.onDelete( ) );
      await waitFor( ( ) => expect( mockCropper?.sourceUri ).toBe( rightUrl ) );
      act( ( ) => mockCropper?.onConfirm( DETECTED ) );
      expect( await screen.findByText( "All labels reviewed" ) ).toBeVisible( );
    } );

    it( "offers to skip a photo that can't be opened", async ( ) => {
      jest.mocked( NativeModules.ImageCropper.prepareCropSource ).mockResolvedValueOnce( null );
      renderComponent( <CropLogViewer /> );
      fireEvent.press( screen.getByText( "Least likely" ) );
      fireEvent.press( await screen.findByText( "Next", {}, { timeout: 5000 } ) );
      await waitFor( ( ) => expect( mockCropper?.sourceUri ).toBe( rightUrl ) );
      expect( getAnimalCrop( wrongUrl ) ).toEqual( WRONG );
    } );
  } );

  it( "keeps a label in use for the grid after it's redrawn in the editor", async ( ) => {
    renderComponent( <CropLogViewer /> );
    fireEvent.press( screen.getAllByLabelText( "Crop photo" )[1] );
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
    renderComponent( <CropLogViewer /> );
    const { width } = Dimensions.get( "window" );

    // The wrong label is far from the AI crop, together covering 3/4 of the
    // photo; the right one matches it, so the photo is framed on that 1/4
    const photoWidth = ( index: number ) => StyleSheet.flatten(
      screen.getAllByTestId( "CropLogViewer.photo" )[index].props.style,
    ).width;
    await waitFor( ( ) => expect( photoWidth( 1 ) ).toBeCloseTo( width / 0.75 ) );
    expect( photoWidth( 0 ) ).toBeCloseTo( width / 0.25 );
  } );

  it( "deletes an entry without asking", async ( ) => {
    renderComponent( <CropLogViewer /> );
    fireEvent.press( screen.getAllByLabelText( "Delete entry" )[1] );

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
