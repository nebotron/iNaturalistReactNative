import { act, screen, waitFor } from "@testing-library/react-native";
import { readCachedLifeList, syncLifeList } from "components/Explore/lifeListCache";
import LifeListView from "components/Explore/LifeListView";
import initI18next from "i18n/initI18next";
import React from "react";
import queryClient from "tests/helpers/queryClient";
import { renderComponent } from "tests/helpers/render";

jest.mock( "components/Explore/lifeListCache", ( ) => ( {
  __esModule: true,
  ...jest.requireActual( "components/Explore/lifeListCache" ),
  readCachedLifeList: jest.fn( ),
  syncLifeList: jest.fn( ),
} ) );

const mockRead = jest.mocked( readCachedLifeList );
const mockSync = jest.mocked( syncLifeList );
const lifer = ( uuid: string, speciesId: number ) => ( {
  uuid, speciesId, observed_on: "2026-01-01", taxon: { id: speciesId, name: "Aves", rank: "class" },
} ) as unknown as Awaited<ReturnType<typeof syncLifeList>>[number];

const handleUpdateCount = jest.fn( );
const renderList = ( canFetch: boolean ) => renderComponent(
  <LifeListView
    canFetch={canFetch}
    isConnected={canFetch}
    queryParams={{ user_id: 1 }}
    handleUpdateCount={handleUpdateCount}
  />,
);

describe( "LifeListView", ( ) => {
  beforeAll( async ( ) => { await initI18next( ); } );
  beforeEach( ( ) => {
    queryClient.clear( );
    jest.clearAllMocks( );
    mockRead.mockReturnValue( [lifer( "a", 1 ), lifer( "b", 2 )] );
    mockSync.mockResolvedValue( [lifer( "a", 1 ), lifer( "b", 2 ), lifer( "c", 3 )] );
  } );

  it( "reads the saved list after the first draw and shows it offline", async ( ) => {
    renderList( false );
    expect( mockRead ).not.toHaveBeenCalled( );
    // Not 0 while the saved list is still to be read
    expect( handleUpdateCount ).not.toHaveBeenCalled( );
    await waitFor( ( ) => expect( handleUpdateCount ).toHaveBeenLastCalledWith( "lifelist", 2 ) );
    expect( mockRead ).toHaveBeenCalledTimes( 1 );
    expect( mockSync ).not.toHaveBeenCalled( );
  } );

  it( "syncs after reading the saved list, which is read once", async ( ) => {
    renderList( true );
    await waitFor( ( ) => expect( handleUpdateCount ).toHaveBeenLastCalledWith( "lifelist", 3 ) );
    expect( mockRead ).toHaveBeenCalledTimes( 1 );

    // Reopened with the list still in memory
    screen.unmount( );
    renderList( true );
    expect( handleUpdateCount ).toHaveBeenLastCalledWith( "lifelist", 3 );
    await act( async ( ) => { await new Promise( r => { setTimeout( r, 100 ); } ); } );
    expect( mockRead ).toHaveBeenCalledTimes( 1 );
  } );
} );
