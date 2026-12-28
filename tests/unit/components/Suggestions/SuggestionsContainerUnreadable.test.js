import { useNetInfo } from "@react-native-community/netinfo";
import { act } from "@testing-library/react-native";
import SuggestionsScreen from "components/Suggestions/SuggestionsContainer";
import React from "react";
import { predictImage } from "sharedHelpers/mlModel";
import useStore from "stores/useStore";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";

let mockProps;
jest.mock( "components/Suggestions/Suggestions", ( ) => ( {
  __esModule: true,
  default: props => {
    mockProps = props;
    return null;
  },
} ) );
jest.mock( "sharedHelpers/mlModel", ( ) => ( {
  ...jest.requireActual( "sharedHelpers/mlModel" ),
  predictImage: jest.fn( ),
} ) );
const mockFlatten = jest.fn( );
jest.mock( "components/Suggestions/helpers/flattenUploadParams", ( ) => ( {
  __esModule: true,
  default: ( ...args ) => mockFlatten( ...args ),
} ) );
// Never answers, as while the online suggestions are on their way
jest.mock( "api/computerVision", ( ) => ( {
  __esModule: true,
  default: jest.fn( ( ) => new Promise( ( ) => {} ) ),
} ) );
let mockOnFocus;
const mockNavigation = {
  addListener: ( event, listener ) => {
    if ( event === "focus" ) mockOnFocus = listener;
    return ( ) => undefined;
  },
  setOptions: jest.fn( ),
  navigate: jest.fn( ),
  dispatch: jest.fn( ),
};
jest.mock( "@react-navigation/native", ( ) => ( {
  ...jest.requireActual( "@react-navigation/native" ),
  useNavigation: ( ) => mockNavigation,
  useRoute: ( ) => ( { name: "Suggestions", params: {} } ),
  useNavigationState: selector => selector( { routes: [{ name: "Suggestions" }] } ),
} ) );

const renderUnreadable = async uuid => {
  const observation = factory( "LocalObservation", {
    uuid,
    observationPhotos: [{ photo: { url: `file:///photos/${uuid}.jpg` } }],
  } );
  useStore.setState( {
    observations: [observation], currentObservation: observation, currentObservationIndex: 0,
  } );
  renderComponent( <SuggestionsScreen /> );
  await act( async ( ) => {
    // The screen builds its image params once focused
    mockOnFocus( );
    await new Promise( resolve => { setTimeout( resolve, 50 ); } );
  } );
};

describe( "SuggestionsContainer with a photo the on-device model can't read", ( ) => {
  beforeEach( ( ) => {
    mockProps = undefined;
    predictImage.mockRejectedValue( new Error( "Image format not supported" ) );
  } );

  it( "keeps loading while online suggestions are on their way", async ( ) => {
    useNetInfo.mockReturnValue( { isConnected: true } );
    mockFlatten.mockResolvedValue( { image: { uri: "a", name: "p", type: "image/jpeg" } } );
    await renderUnreadable( "online" );
    expect( predictImage ).toHaveBeenCalled( );
    expect( mockFlatten ).toHaveBeenCalled( );
    expect( mockProps.isLoading ).toBe( true );
  } );

  it( "shows no suggestions when offline", async ( ) => {
    useNetInfo.mockReturnValue( { isConnected: false } );
    mockFlatten.mockResolvedValue( { image: { uri: "a", name: "p", type: "image/jpeg" } } );
    await renderUnreadable( "offline" );
    expect( mockProps.isLoading ).toBe( false );
    expect( mockProps.suggestions.otherSuggestions ).toEqual( [] );
  } );

  it( "stops loading when the photo can't be prepared for the server either", async ( ) => {
    useNetInfo.mockReturnValue( { isConnected: true } );
    // createUploadParams never gives params for a file it can't read
    mockFlatten.mockReturnValue( new Promise( ( ) => {} ) );
    await renderUnreadable( "unreadable" );
    expect( mockProps.isLoading ).toBe( false );
  } );
} );
