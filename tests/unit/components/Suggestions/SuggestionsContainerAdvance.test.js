import { act } from "@testing-library/react-native";
import SuggestionsScreen from "components/Suggestions/SuggestionsContainer";
import React from "react";
import ObservationPhoto from "realmModels/ObservationPhoto";
import useStore from "stores/useStore";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";

const mockRenders = [];
jest.mock( "components/Suggestions/Suggestions", ( ) => ( {
  __esModule: true,
  default: props => {
    mockRenders.push( {
      photoUris: props.photoUris,
      selectedPhotoUri: props.selectedPhotoUri,
      shouldUseEvidenceLocation: props.shouldUseEvidenceLocation,
      toggleLocation: props.toggleLocation,
    } );
    return null;
  },
} ) );

// Building image params resizes the photo, which takes a while on a device.
// Hold every request open so the test controls when they finish.
const mockPendingParams = [];
jest.mock( "components/Suggestions/helpers/flattenUploadParams", ( ) => ( {
  __esModule: true,
  default: uri => new Promise( resolve => {
    mockPendingParams.push( ( ) => resolve( { image: { uri, name: "p", type: "image/jpeg" } } ) );
  } ),
} ) );

jest.mock( "@react-navigation/native", ( ) => ( {
  ...jest.requireActual( "@react-navigation/native" ),
  useNavigation: ( ) => ( {
    addListener: ( ) => ( ) => undefined,
    setOptions: jest.fn( ),
    navigate: jest.fn( ),
    dispatch: jest.fn( ),
  } ),
  useRoute: ( ) => ( { name: "Suggestions", params: {} } ),
  useNavigationState: selector => selector( { routes: [{ name: "Suggestions" }] } ),
} ) );

const makeObservation = uuid => factory( "LocalObservation", {
  uuid,
  observationPhotos: [{ photo: { url: `file:///${uuid}.jpg` } }],
} );

describe( "SuggestionsContainer advancing to the next observation", ( ) => {
  it( "switches the selected photo in the same render as the photos", async ( ) => {
    const first = makeObservation( "obs-1" );
    const second = makeObservation( "obs-2" );
    const third = makeObservation( "obs-3" );
    useStore.setState( {
      observations: [first, second, third],
      currentObservation: first,
      currentObservationIndex: 0,
    } );
    renderComponent( <SuggestionsScreen /> );

    // Advance twice before any image params are ready
    act( ( ) => {
      useStore.setState( { currentObservation: second, currentObservationIndex: 1 } );
    } );
    act( ( ) => {
      useStore.setState( { currentObservation: third, currentObservationIndex: 2 } );
    } );
    // Then let the earlier requests finish last
    await act( async ( ) => {
      mockPendingParams.forEach( resolve => resolve( ) );
    } );

    mockRenders.forEach( ( { photoUris, selectedPhotoUri } ) => {
      expect( photoUris ).toContain( selectedPhotoUri );
    } );
    const lastRender = mockRenders[mockRenders.length - 1];
    expect( lastRender.selectedPhotoUri )
      .toEqual( ObservationPhoto.mapObsPhotoUris( third )[0] );
  } );
} );

describe( "SuggestionsContainer when the selected photo is edited", ( ) => {
  it( "keeps the edited photo selected under its new file", async ( ) => {
    const makePhoto = ( uuid, file ) => ( {
      uuid,
      photo: { localFilePath: `photoUploads/${file}.jpg`, _updated_at: new Date( ) },
    } );
    const observation = factory( "LocalObservation", {
      uuid: "obs-edited",
      observationPhotos: [makePhoto( "a", "a" ), makePhoto( "b", "b" )],
    } );
    useStore.setState( {
      observations: [observation],
      currentObservation: observation,
      currentObservationIndex: 0,
    } );
    renderComponent( <SuggestionsScreen /> );

    await act( async ( ) => {
      useStore.getState( ).updateObservationKeys( {
        observationPhotos: [makePhoto( "a", "a-brighter" ), makePhoto( "b", "b" )],
      } );
    } );

    const { photoUris, selectedPhotoUri } = mockRenders[mockRenders.length - 1];
    expect( selectedPhotoUri ).toMatch( /a-brighter\.jpg$/ );
    expect( photoUris[0] ).toEqual( selectedPhotoUri );
  } );
} );

describe( "SuggestionsContainer with a captive organism", ( ) => {
  const lastRender = ( ) => mockRenders[mockRenders.length - 1];
  const flushParams = ( ) => act( async ( ) => {
    mockPendingParams.splice( 0 ).forEach( resolve => resolve( ) );
  } );
  const renderWith = attrs => {
    const observation = {
      ...makeObservation( "obs-captive" ), latitude: 1, longitude: 2, ...attrs,
    };
    useStore.setState( {
      observations: [observation],
      currentObservation: observation,
      currentObservationIndex: 0,
    } );
    renderComponent( <SuggestionsScreen /> );
  };

  beforeEach( ( ) => { mockPendingParams.length = 0; } );

  it.each( [
    [{ captive_flag: false }, true],
    [{ captive_flag: true }, false],
    [{ captive_flag: null, captive: true }, false],
  ] )( "with %j, uses location: %s", ( attrs, expected ) => {
    renderWith( attrs );
    expect( lastRender( ).shouldUseEvidenceLocation ).toBe( expected );
  } );

  it( "lets the user turn location on", async ( ) => {
    renderWith( { captive_flag: true } );
    act( ( ) => { lastRender( ).toggleLocation( { showLocation: true } ); } );
    await flushParams( );
    expect( lastRender( ).shouldUseEvidenceLocation ).toBe( true );
  } );

  it( "stops using location when the organism is marked captive", async ( ) => {
    renderWith( { captive_flag: false } );
    act( ( ) => { useStore.getState( ).updateObservationKeys( { captive_flag: true } ); } );
    await flushParams( );
    expect( lastRender( ).shouldUseEvidenceLocation ).toBe( false );
  } );
} );
