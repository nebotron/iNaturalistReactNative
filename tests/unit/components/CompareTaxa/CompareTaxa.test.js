import { useNavigation } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { fireEvent, screen } from "@testing-library/react-native";
import CompareTaxa from "components/CompareTaxa/CompareTaxa";
import initI18next from "i18n/initI18next";
import inatjs from "inaturalistjs";
import React from "react";
import { Text } from "react-native";
import * as useTaxonSearch from "sharedHooks/useTaxonSearch";
import factory, { makeResponse } from "tests/factory";
import { queryClient, renderComponent } from "tests/helpers/render";

// Unmocked so picking a taxon really changes the screen underneath
jest.unmock( "@react-navigation/native" );
jest.unmock( "@react-navigation/native-stack" );

const TAXA = [1, 2, 3, 4].map( id => ( {
  id,
  name: `Taxon ${id}`,
  rank: id === 1
    ? "genus"
    : "species",
  rank_level: id === 1
    ? 20
    : 10,
  ancestor_ids: id === 1
    ? []
    : [1],
} ) );

const Stack = createNativeStackNavigator( );

describe( "CompareTaxa", ( ) => {
  beforeAll( async ( ) => { await initI18next( ); } );

  beforeEach( ( ) => {
    queryClient.clear( );
    inatjs.taxa.fetch.mockImplementation( async ids => makeResponse(
      TAXA.filter( ( { id } ) => ids.includes( id ) ),
    ) );
    jest.spyOn( useTaxonSearch, "default" ).mockReturnValue( {
      taxa: TAXA, isLoading: false, addRecentTaxon: jest.fn( ),
    } );
  } );

  it( "adds taxa to the same tree, and takes them out", async ( ) => {
    renderComponent(
      <Stack.Navigator>
        <Stack.Screen
          name="CompareTaxa"
          component={CompareTaxa}
          initialParams={{ taxonIds: [2] }}
        />
      </Stack.Navigator>,
    );
    fireEvent.press( await screen.findByTestId( "Search.taxa.3" ) );
    expect( await screen.findByTestId( "CladogramRow.3" ) ).toBeVisible( );
    expect( screen.queryByTestId( "CladogramRow.3.remove" ) ).toBeNull( );

    fireEvent.press( screen.getByText( "COMPARE WITH ANOTHER TAXON" ) );
    const result = await screen.findByTestId( "Search.taxa.4" );
    expect( screen.queryByTestId( "Search.taxa.3" ) ).toBeNull( );
    fireEvent.press( result );
    expect( await screen.findByTestId( "CladogramRow.4" ) ).toBeVisible( );
    expect( screen.queryByTestId( "Search.taxa.4" ) ).toBeNull( );

    fireEvent.press( screen.getByTestId( "CladogramRow.3.remove" ) );
    expect( await screen.findByTestId( "CladogramRow.4" ) ).toBeVisible( );
    expect( screen.queryByTestId( "CladogramRow.3" ) ).toBeNull( );
  } );

  it( "marks the observation it was reached from on the range map", async ( ) => {
    inatjs.observations.fetch.mockResolvedValue( makeResponse( [factory( "RemoteObservation", {
      geojson: { coordinates: [-90, 41] },
      obscured: false,
    } )] ) );
    const ObsDetails = ( ) => {
      const navigation = useNavigation( );
      return (
        <Text
          testID="openCompare"
          onPress={( ) => navigation.push( "CompareTaxa", { taxonIds: [2, 3] } )}
        />
      );
    };
    renderComponent(
      <Stack.Navigator>
        <Stack.Screen
          name="ObsDetails"
          component={ObsDetails}
          initialParams={{ uuid: "an-observation" }}
        />
        <Stack.Screen name="CompareTaxa" component={CompareTaxa} />
      </Stack.Navigator>,
    );
    fireEvent.press( screen.getByTestId( "openCompare" ) );
    expect( await screen.findByTestId( "Map.LocationIndicator" ) ).toBeVisible( );
  } );
} );
