import { NavigationContext } from "@react-navigation/native";
import { act, waitFor } from "@testing-library/react-native";
import { searchIdentifications } from "api/identifications";
import { fetchObservers, fetchSpeciesCounts } from "api/observations";
import { OBSERVERS_TAB } from "appConstants/tabs";
import { syncLifeList } from "components/Explore/lifeListCache";
import LifeListView from "components/Explore/LifeListView";
import ExploreIdentificationsView from "components/Explore/screens/ExploreIdentificationsView";
import ExploreSpeciesView from "components/Explore/screens/ExploreSpeciesView";
import ExploreUsersView from "components/Explore/screens/ExploreUsersView";
import initI18next from "i18n/initI18next";
import React from "react";
import queryClient from "tests/helpers/queryClient";
import { renderComponent } from "tests/helpers/render";

jest.mock( "api/observations", ( ) => ( {
  ...jest.requireActual( "api/observations" ),
  fetchObservers: jest.fn( ),
  fetchSpeciesCounts: jest.fn( ),
} ) );
jest.mock( "api/identifications", ( ) => ( { searchIdentifications: jest.fn( ) } ) );
jest.mock( "components/Explore/lifeListCache", ( ) => ( {
  ...jest.requireActual( "components/Explore/lifeListCache" ),
  readCachedLifeList: jest.fn( ( ) => [] ),
  syncLifeList: jest.fn( ),
} ) );

const EMPTY = { page: 1, results: [], total_results: 0 };

const views = [
  ["observers", fetchObservers, enabled => (
    <ExploreUsersView enabled={enabled} isConnected params={{}} tab={OBSERVERS_TAB} />
  )],
  ["species", fetchSpeciesCounts, enabled => (
    <ExploreSpeciesView enabled={enabled} isConnected params={{}} />
  )],
  ["identifications", searchIdentifications, enabled => (
    <ExploreIdentificationsView enabled={enabled} params={{}} onCount={jest.fn( )} />
  )],
  ["life list", syncLifeList, enabled => (
    <LifeListView canFetch={enabled} isConnected queryParams={{}} handleUpdateCount={jest.fn( )} />
  )],
];

const renderInTab = view => {
  const listeners = new Set( );
  const tab = {
    getState: ( ) => ( { type: "tab" } ),
    addListener: ( _type, callback ) => {
      listeners.add( callback );
      return ( ) => listeners.delete( callback );
    },
  };
  renderComponent(
    <NavigationContext.Provider value={tab}>{view}</NavigationContext.Provider>,
  );
  return {
    pressTab: ( ) => act( async ( ) => { listeners.forEach( listener => listener( ) ); } ),
  };
};

describe( "pressing the Explore tab again", ( ) => {
  beforeAll( async ( ) => { await initI18next( ); } );
  beforeEach( ( ) => {
    queryClient.clear( );
    [fetchObservers, fetchSpeciesCounts, searchIdentifications]
      .forEach( fetch => fetch.mockReset( ).mockResolvedValue( EMPTY ) );
    syncLifeList.mockReset( ).mockResolvedValue( [] );
  } );

  it.each( views )( "loads %s again", async ( _name, fetch, view ) => {
    const utils = renderInTab( view( true ) );
    await waitFor( ( ) => expect( fetch ).toHaveBeenCalledTimes( 1 ) );
    await act( async ( ) => { await new Promise( r => { setTimeout( r, 50 ); } ); } );

    await utils.pressTab( );

    await waitFor( ( ) => expect( fetch ).toHaveBeenCalledTimes( 2 ) );
  } );

  it.each( views )( "doesn't load %s before it can search", async ( _name, fetch, view ) => {
    const utils = renderInTab( view( false ) );
    await utils.pressTab( );
    expect( fetch ).not.toHaveBeenCalled( );
  } );
} );
