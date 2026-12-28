import { act, screen } from "@testing-library/react-native";
import ObservationsFlashList from "components/ObservationsFlashList/ObservationsFlashList";
import { CustomFlashList } from "components/SharedComponents";
import { prefetchImageData } from "components/SharedComponents/CachedImage";
import React from "react";
import { renderComponent } from "tests/helpers/render";

jest.mock( "components/ObservationsFlashList/ObsPressable", ( ) => ( ) => null );

jest.mock( "components/SharedComponents/CachedImage", ( ) => ( {
  ...jest.requireActual( "components/SharedComponents/CachedImage" ),
  prefetchImageData: jest.fn( ),
} ) );

const mockPrefetch = prefetchImageData as jest.Mock;

const data = Array.from( { length: 200 }, ( _, i ) => ( {
  uuid: `obs-${i}`,
  observationPhotos: [{ photo: { url: `https://example.org/photos/${i}/square.jpg` } }],
} ) );

const list = ( isConnected: boolean ) => (
  <ObservationsFlashList
    data={data}
    explore={false}
    handlePullToRefresh={jest.fn( )}
    handleIndividualUploadPress={jest.fn( )}
    isConnected={isConnected}
    layout="list"
    obsListKey="test"
    onEndReached={jest.fn( )}
    testID="ObservationsFlashList.test"
  />
);

const showRow = ( index: number ) => act( ( ) => {
  screen.UNSAFE_getByType( CustomFlashList ).props.onViewableItemsChanged( {
    viewableItems: [{ index }],
  } );
} );

const requested = ( ) => mockPrefetch.mock.calls.flatMap( ( [urls] ) => urls );

describe( "ObservationsFlashList photo prefetch", ( ) => {
  beforeEach( ( ) => mockPrefetch.mockClear( ) );

  it( "asks for each upcoming photo once as the list scrolls", ( ) => {
    renderComponent( list( true ) );
    mockPrefetch.mockClear( );
    showRow( 50 );
    const first = requested( ).length;
    expect( first ).toBeGreaterThan( 1 );

    showRow( 51 );
    // Only the photo that came into range
    expect( requested( ) ).toHaveLength( first + 1 );
    expect( new Set( requested( ) ).size ).toBe( first + 1 );

    showRow( 50 );
    expect( requested( ) ).toHaveLength( first + 1 );
  } );

  it( "asks again once the connection is back", ( ) => {
    renderComponent( list( false ) );
    mockPrefetch.mockClear( );
    showRow( 50 );
    const first = requested( ).length;
    renderComponent( list( true ), screen.rerender );
    showRow( 50 );
    expect( requested( ) ).toHaveLength( first * 2 );
  } );
} );
