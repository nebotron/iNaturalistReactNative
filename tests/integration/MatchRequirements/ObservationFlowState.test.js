// State from one observation that outlives it and shows up in the next
// observation or on another screen during the same app session. Scenarios
// tagged [bug] enforce today's (buggy) behavior on purpose: fixing the bug
// should be a deliberate change to the expectation.
import { BottomSheetModalProvider } from "@gorhom/bottom-sheet";
import {
  createNavigationContainerRef,
  DefaultTheme,
  NavigationContainer,
} from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent, render, screen, userEvent, waitFor,
} from "@testing-library/react-native";
import * as apiError from "api/error";
import SuggestionsContainer from "components/Suggestions/SuggestionsContainer";
import TaxonDetails from "components/TaxonDetails/TaxonDetails";
import initI18next from "i18n/initI18next";
import inatjs from "inaturalistjs";
import INatPaperProvider from "providers/INatPaperProvider";
import React from "react";
import { Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import useStore from "stores/useStore";
import factory, { makeResponse } from "tests/factory";
import setupUniqueRealm from "tests/helpers/uniqueRealm";

import { renderMatch } from "./matchHarness";
import {
  ICONIC_TAXA,
  makeNewObservation,
  makeObservationPhoto,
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
const realm = ( ) => global.mockRealms[mockRealmIdentifier];
const actor = userEvent.setup( { advanceTimers: jest.advanceTimersByTime } );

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
  jest.spyOn( apiError, "default" ).mockImplementation( ( e, options ) => {
    const result = actualHandleError( e, options );
    if ( options?.throw === false ) {
      return result.catch( ( ) => undefined );
    }
    return result;
  } );
} );

const CONFIDENT_RESULTS = [
  suggestion( TAXA.cupPlant, 95 ),
  suggestion( TAXA.compassPlant, 30 ),
];

// The default-mode path: AI camera shutter, then Match, then Save
const observeWithAICameraAndSaveOnMatch = async observation => {
  // What AICamera's shutter does before the photo is processed
  useStore.getState( ).setAICameraSuggestion( suggestion( TAXA.cupPlant, 95 ) );
  world.setObservation( observation );
  const { impl, currentRoute } = renderMatch( );
  await waitFor( ( ) => expect( world.onlineCalls( ) ).toHaveLength( 1 ) );
  await world.respondOnline( CONFIDENT_RESULTS );
  await waitFor( ( ) => expect( screen.getByTestId( "MatchScreen.saveButton" ) ).toBeVisible( ) );
  await impl.pressSave( actor );
  await waitFor( ( ) => expect( currentRoute( ).name ).toBe( "TabNavigator" ) );
  screen.unmount( );
};

const Stack = createNativeStackNavigator( );
const Placeholder = ( { route } ) => <Text>{route.name}</Text>;

// Renders `routes` as one stack, the last one on top
const renderStack = ( routes, components ) => {
  const navigationRef = createNavigationContainerRef( );
  const queryClient = new QueryClient( {
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  } );
  render(
    <QueryClientProvider client={queryClient}>
      <INatPaperProvider>
        <GestureHandlerRootView className="flex-1">
          <BottomSheetModalProvider>
            <NavigationContainer
              ref={navigationRef}
              initialState={{ index: routes.length - 1, routes }}
              theme={{
                ...DefaultTheme,
                fonts: { regular: { fontFamily: "System", fontWeight: "normal" } },
              }}
            >
              <Stack.Navigator>
                {routes.map( ( { name } ) => (
                  <Stack.Screen
                    key={name}
                    name={name}
                    component={components[name] || Placeholder}
                  />
                ) )}
              </Stack.Navigator>
            </NavigationContainer>
          </BottomSheetModalProvider>
        </GestureHandlerRootView>
      </INatPaperProvider>
    </QueryClientProvider>,
  );
  return { currentRoute: ( ) => navigationRef.getCurrentRoute( ) };
};

describe( "Observation flow state that outlives the observation", ( ) => {
  // SUSPECTED BUG: Match leaves the flow with skipStoreReset, so the saved
  // observation stays in the store as currentObservation. TaxonDetails falls
  // back to that "editing" observation whenever it wasn't opened from
  // ObsDetails, so browsing any species in Explore centers its map on, and
  // pins, the place where the person made their last observation.
  it( "S-01 [bug] after saving on Match, a species page opened from Explore pins the saved "
    + "observation's location on its map", async ( ) => {
    const observation = makeNewObservation( {
      latitude: 41.5, longitude: -93.6, positional_accuracy: 5,
    } );
    await observeWithAICameraAndSaveOnMatch( observation );
    expect( realm( ).objectForPrimaryKey( "Observation", observation.uuid ) ).toBeTruthy( );

    // Later, browsing an unrelated species in Explore
    inatjs.taxa.fetch.mockResolvedValue( taxaResponse( [TAXA.human] ) );
    inatjs.observations.search.mockResolvedValue( {
      ...makeResponse( [] ),
      total_results: 1000,
      total_bounds: {
        swlat: -40, swlng: -120, nelat: 60, nelng: 140,
      },
    } );
    renderStack( [
      { name: "RootExplore" },
      { name: "TaxonDetails", params: { id: TAXA.human.id } },
    ], { TaxonDetails } );

    // The map is only made once the page is scrolled to near it
    const measureLayout = jest.spyOn( View.prototype, "measureLayout" )
      .mockImplementation( ( _relativeTo, onSuccess ) => onSuccess( 0, 0, 0, 390 ) );
    fireEvent( await screen.findByTestId( "TaxonMapPreview" ), "layout" );
    measureLayout.mockRestore( );

    const pin = await screen.findByTestId( "Map.LocationIndicator" );
    expect( pin.parent.parent.props.coordinate ).toEqual( { latitude: 41.5, longitude: -93.6 } );
    // and the map is centered on that spot instead of the species' range
    expect( screen.getByTestId( "Map.MapView" ).props.initialRegion ).toMatchObject( {
      latitude: 41.5, longitude: -93.6,
    } );
  } );

  // SUSPECTED BUG: the AI camera's guess (aICameraSuggestion) is only cleared
  // by resetObservationFlowSlice, which Match skips on the way out, and
  // ObsDetails' Suggest ID only calls setObservations. So while Suggestions
  // loads for a different observation, the last AI camera species is offered
  // as a suggestion, and tapping it adds that species as an ID.
  it( "S-02 [bug] after saving on Match, Suggest ID on another observation offers the earlier "
    + "AI camera species while loading", async ( ) => {
    await observeWithAICameraAndSaveOnMatch( makeNewObservation( {
      latitude: 41.5, longitude: -93.6, positional_accuracy: 5,
    } ) );
    world.reset( );

    // Someone else's observation of a person, opened from Explore
    const othersObservation = factory( "LocalObservation", {
      _synced_at: new Date( ),
      latitude: 10,
      longitude: 20,
      observationPhotos: [
        makeObservationPhoto( "photoUploads/someone-elses-photo.jpg" ),
      ],
    } );
    // What ObsDetails' "Suggest ID" button does before navigating
    useStore.getState( ).setObservations( [othersObservation] );
    const { currentRoute } = renderStack( [
      { name: "ObsDetails", params: { uuid: othersObservation.uuid } },
      {
        name: "Suggestions",
        params: { entryScreen: "ObsDetails", lastScreen: "ObsDetails", hideSkip: true },
      },
    ], { Suggestions: SuggestionsContainer } );

    // The online request for the new photo is still in flight
    await waitFor( ( ) => expect( world.onlineCalls( ) ).toHaveLength( 1 ) );
    expect( screen.getByText( "iNaturalist is loading ID suggestions..." ) ).toBeVisible( );
    const staleSuggestion = screen.getByTestId( `SuggestionsList.taxa.${TAXA.cupPlant.id}` );
    expect( staleSuggestion ).toBeVisible( );

    await actor.press( staleSuggestion );
    await waitFor( ( ) => expect( currentRoute( ).name ).toBe( "ObsDetails" ) );
    expect( currentRoute( ).params ).toMatchObject( {
      uuid: othersObservation.uuid,
      identTaxonId: TAXA.cupPlant.id,
      identTaxonFromVision: true,
    } );
  } );
} );
