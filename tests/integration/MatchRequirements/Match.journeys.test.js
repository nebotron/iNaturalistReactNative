// Following a person from Match to the screens next to it and back, with
// those screens rendered for real instead of stubbed. Scenarios tagged [bug]
// enforce today's (buggy) behavior on purpose: fixing the bug should be a
// deliberate change to the expectation.
import {
  screen, userEvent, waitFor,
} from "@testing-library/react-native";
import * as apiError from "api/error";
import ObsEdit from "components/ObsEdit/ObsEdit";
import SuggestionsContainer from "components/Suggestions/SuggestionsContainer";
import TaxonDetails from "components/TaxonDetails/TaxonDetails";
import initI18next from "i18n/initI18next";
import inatjs from "inaturalistjs";
import Geocoder from "react-native-geocoder-reborn";
import { myObsScrollKey } from "stores/createMyObservationsSlice";
import useStore from "stores/useStore";
import setupUniqueRealm from "tests/helpers/uniqueRealm";

import { renderMatch } from "./matchHarness";
import {
  ICONIC_TAXA,
  makeNewObservation,
  makeWorld,
  suggestion,
  TAXA,
  taxaResponse,
} from "./matchWorld";

jest.unmock( "@react-navigation/native" );

jest.mock(
  "@react-native-community/netinfo",
  ( ) => jest.requireActual( "./mockNetInfo" ).default( ),
);

// Analytics-only experiment that runs the on-device model on 1% of online
// requests; it would make on-device call counts random
jest.mock( "sharedHooks/useSuggestions/suggestionComparisonExperiment", ( ) => ( {
  startOfflineExperimentInBackground: jest.fn( ),
} ) );

// UNIQUE REALM SETUP
const mockRealmIdentifier = __filename;
const { mockRealmModelsIndex, uniqueRealmBeforeAll, uniqueRealmAfterAll } = setupUniqueRealm(
  mockRealmIdentifier,
);
jest.mock( "realmModels/index", ( ) => mockRealmModelsIndex );
jest.mock( "providers/contexts", ( ) => {
  const originalModule = jest.requireActual( "providers/contexts" );
  const { makeRealmHooks } = jest.requireActual( "tests/helpers/uniqueRealm" );
  return {
    __esModule: true,
    ...originalModule,
    RealmContext: {
      ...originalModule.RealmContext,
      ...makeRealmHooks( __filename ),
    },
  };
} );
beforeAll( uniqueRealmBeforeAll );
afterAll( uniqueRealmAfterAll );
// /UNIQUE REALM SETUP

const world = makeWorld( );
const ALL_TAXA = Object.values( TAXA );
const realm = ( ) => global.mockRealms[mockRealmIdentifier];
const savedObservation = uuid => realm( ).objectForPrimaryKey( "Observation", uuid );

beforeAll( async ( ) => {
  await initI18next( );
  jest.useFakeTimers( );
  realm( ).write( ( ) => {
    ICONIC_TAXA.forEach( taxon => {
      realm( ).create( "Taxon", { ...taxon, isIconic: true }, "modified" );
    } );
  } );
} );

const actualHandleError = jest.requireActual( "api/error" ).default;

beforeEach( ( ) => {
  world.reset( );
  realm( ).write( ( ) => {
    realm( ).delete( realm( ).objects( "Taxon" ).filtered( "isIconic != true" ) );
  } );
  // Swallow the unawaited error-logging rejections already recorded as R-NET-05
  jest.spyOn( apiError, "default" ).mockImplementation( ( e, options ) => {
    const result = actualHandleError( e, options );
    if ( options?.throw === false ) {
      return result.catch( ( ) => undefined );
    }
    return result;
  } );
  // What the species page loads
  inatjs.taxa.fetch.mockResolvedValue( taxaResponse( [TAXA.cupPlant] ) );
} );

afterEach( ( ) => {
  useStore.setState( { observations: [], currentObservation: null } );
} );

const actor = userEvent.setup( { advanceTimers: jest.advanceTimersByTime } );

const CONFIDENT_RESULTS = [
  suggestion( TAXA.cupPlant, 95 ),
  suggestion( TAXA.compassPlant, 30 ),
  suggestion( TAXA.rosinweed, 20 ),
];

// What the camera leaves on a new observation once it knows where the person
// is: good coordinates and the place name
const observationWithLocation = ( ) => makeNewObservation( {
  latitude: 41.5,
  longitude: -93.6,
  positional_accuracy: 5,
  place_guess: "Ames, IA, US",
} );

// Arrive on Match from the camera, with `screens` rendered for real
const showMatchWith = async ( observation, results, screens ) => {
  world.setObservation( observation );
  const view = renderMatch( { from: "Camera", screens } );
  await waitFor( ( ) => expect( world.onlineCalls( ) ).toHaveLength( 1 ) );
  await world.respondOnline( results );
  await waitFor( ( ) => expect( view.impl.read( ALL_TAXA ).analyzing ).toBe( false ) );
  return view;
};

describe( "Match → Edit → species page", ( ) => {
  // SUSPECTED BUG: TaxonDetails decides it was opened from Match by looking
  // for "Match" anywhere in the stack (fromMatch, TaxonDetails.tsx:129), not
  // at the screen right below it. ObsEdit opened from Match keeps Match in the
  // stack, so a species page opened from ObsEdit's Identify list also gets
  // Match's Save and Discard buttons (TaxonDetails.tsx:450) next to SELECT
  // THIS TAXON. Discard there leaves the flow without saving
  // (useExitObservationFlow) and without the warning ObsEdit would give, so
  // the new observation is gone.
  it( "J-01 [bug] Edit, Identify, species info: Discard throws away the new observation "
    + "with no warning", async ( ) => {
    const observation = observationWithLocation( );
    const { impl, currentRoute, stack } = await showMatchWith(
      observation,
      CONFIDENT_RESULTS,
      { ObsEdit, Suggestions: SuggestionsContainer, TaxonDetails },
    );
    await impl.pressEdit( actor );
    await waitFor( ( ) => expect( currentRoute( ).name ).toBe( "ObsEdit" ) );
    await actor.press( await screen.findByTestId( "ObsEdit.IDWithAI" ) );
    await waitFor( ( ) => expect( currentRoute( ).name ).toBe( "Suggestions" ) );
    await waitFor( ( ) => expect( world.onlineCalls( ) ).toHaveLength( 2 ) );
    await world.respondOnline( CONFIDENT_RESULTS, { call: 1 } );
    await screen.findByTestId( `SuggestionsList.taxa.${TAXA.cupPlant.id}` );
    // The top suggestion's info button
    await actor.press( screen.getAllByLabelText( "More info" )[0] );
    await waitFor( ( ) => expect( currentRoute( ).name ).toBe( "TaxonDetails" ) );
    expect( currentRoute( ).params ).toMatchObject( { id: TAXA.cupPlant.id } );
    expect( stack( ) ).toEqual( ["Camera", "Match", "ObsEdit", "Suggestions", "TaxonDetails"] );

    // The page offers the way out this journey expects...
    expect( await screen.findByTestId( "TaxonDetails.SelectButton" ) ).toBeVisible( );
    // ...and Match's, which only make sense when Match is the screen below
    expect( screen.getByTestId( "MatchScreen.saveButton" ) ).toBeVisible( );
    expect( screen.getByTestId( "MatchScreen.discardButton" ) ).toBeVisible( );

    await actor.press( screen.getByTestId( "MatchScreen.discardButton" ) );
    await waitFor( ( ) => expect( currentRoute( ).name ).toBe( "TabNavigator" ) );
    expect( savedObservation( observation.uuid ) ).toBeNull( );
  } );
} );

describe( "Match → Edit → back to Match", ( ) => {
  let geocodeSpy;
  afterEach( ( ) => geocodeSpy?.mockRestore( ) );

  // Going back from an ObsEdit opened on Match restores Match's snapshot, which
  // has no location. Match then reuses the fix ObsEdit just got.
  it( "J-02 Edit before GPS settles, then back: no warning, and Match uses the "
    + "location", async ( ) => {
    const observation = makeNewObservation( );
    const { impl, currentRoute } = await showMatchWith(
      observation,
      CONFIDENT_RESULTS,
      { ObsEdit },
    );
    expect( world.gps.watching ).toBe( 1 );
    await impl.pressEdit( actor );
    await waitFor( ( ) => expect( currentRoute( ).name ).toBe( "ObsEdit" ) );
    // ObsEdit starts its own GPS watch and gets the fix Match was waiting for
    await waitFor( ( ) => expect( world.gps.watching ).toBe( 2 ) );
    await world.deliverGpsFix( { latitude: 10, longitude: 20 } );
    await world.advance( 1_000 );
    expect( useStore.getState( ).currentObservation ).toMatchObject( {
      latitude: 10, longitude: 20,
    } );

    // The person changed nothing and goes back
    await actor.press( screen.getByTestId( "ObsEdit.BackButton" ) );
    await waitFor( ( ) => expect( currentRoute( ).name ).toBe( "Match" ) );
    await waitFor( ( ) => expect( useStore.getState( ).currentObservation ).toMatchObject( {
      latitude: 10, longitude: 20,
    } ) );
    expect( impl.read( ALL_TAXA ).addLocationButton ).toBe( false );
    // without watching GPS again
    expect( world.gps.watching ).toBe( 2 );
  } );

  // SUSPECTED BUG: ObsEdit fills in a missing place name on arrival, and going
  // back to Match's snapshot drops it.
  it( "J-03 [bug] Edit on an observation without a place name, then back: drops the "
    + "place name ObsEdit found, without a warning", async ( ) => {
    geocodeSpy = jest.spyOn( Geocoder, "geocodePosition" ).mockImplementation(
      ( ) => Promise.resolve( [{ locality: "Ames", adminArea: "IA", countryCode: "US" }] ),
    );
    const observation = makeNewObservation( {
      latitude: 41.5, longitude: -93.6, positional_accuracy: 5,
    } );
    const { impl, currentRoute } = await showMatchWith(
      observation,
      CONFIDENT_RESULTS,
      { ObsEdit },
    );
    await impl.pressEdit( actor );
    await waitFor( ( ) => expect( currentRoute( ).name ).toBe( "ObsEdit" ) );
    await world.advance( 1_000 );
    expect( useStore.getState( ).currentObservation.place_guess ).toBe( "Ames, IA, US" );

    await actor.press( screen.getByTestId( "ObsEdit.BackButton" ) );
    await waitFor( ( ) => expect( currentRoute( ).name ).toBe( "Match" ) );

    await impl.pressSave( actor );
    await waitFor( ( ) => expect( currentRoute( ).name ).toBe( "TabNavigator" ) );
    expect( savedObservation( observation.uuid ).place_guess ).toBeNull( );
  } );
} );

describe( "Match → My Observations", ( ) => {
  afterEach( ( ) => {
    useStore.setState( { listScrollOffsets: {} } );
  } );

  // SUSPECTED BUG: My Observations reopens where its list was last scrolled
  // (CustomFlashList). The other ways of saving a new observation clear that so
  // the new one shows at the top, but Match's Save doesn't.
  it( "J-04 [bug] Edit and back, then Save: My Observations reopens scrolled "
    + "down, away from the new observation", async ( ) => {
    // How far down My Observations the person was before opening the camera
    useStore.setState( { listScrollOffsets: { [myObsScrollKey( "grid" )]: 2400 } } );
    const observation = observationWithLocation( );
    const { impl, currentRoute } = await showMatchWith(
      observation,
      CONFIDENT_RESULTS,
      { ObsEdit },
    );
    await impl.pressEdit( actor );
    await waitFor( ( ) => expect( currentRoute( ).name ).toBe( "ObsEdit" ) );
    // Nothing changed, so this goes straight back to Match
    await actor.press( screen.getByTestId( "ObsEdit.BackButton" ) );
    await waitFor( ( ) => expect( currentRoute( ).name ).toBe( "Match" ) );

    await impl.pressSave( actor );
    await waitFor( ( ) => expect( currentRoute( ).name ).toBe( "TabNavigator" ) );
    expect( savedObservation( observation.uuid ) ).toBeTruthy( );
    expect( useStore.getState( ).listScrollOffsets[myObsScrollKey( "grid" )] ).toBe( 2400 );
  } );
} );
