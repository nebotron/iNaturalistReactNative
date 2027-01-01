import { act, fireEvent, screen } from "@testing-library/react-native";
import CameraPairs from "components/CameraPairs/CameraPairs";
import initI18next from "i18n/initI18next";
import i18next from "i18next";
import React from "react";
import { AppState } from "react-native";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import { zustandStorage } from "stores/useStore";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";

jest.mock( "sharedHooks/useBackfillCameraInfo", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );

// Each tile's onInteractionEnd, as called when a pinch ends
const mockEndPinch = [];
jest.mock( "components/MediaViewer/SharedZoomableImage", ( ) => {
  const { useImperativeHandle } = jest.requireActual( "react" );
  const MockZoomableImage = ( { onInteractionEnd, ref } ) => {
    // Left alone by the React Compiler, whose variables a mock can't use

    "use no memo";

    useImperativeHandle( ref, ( ) => ( {
      applyTransform: jest.fn( ),
      readTransform: ( ) => ( { scale: 2, translateX: 0, translateY: 0 } ),
    } ) );
    mockEndPinch.push( onInteractionEnd );
    return null;
  };
  return {
    __esModule: true,
    default: MockZoomableImage,
  };
} );

// Updates like the real one, on changes to the key paths
jest.mock( "providers/contexts", ( ) => {
  const { useEffect, useState } = jest.requireActual( "react" );
  const originalModule = jest.requireActual( "providers/contexts" );
  return {
    ...originalModule,
    RealmContext: {
      ...originalModule.RealmContext,
      useRealm: ( ) => global.realm,
      useQuery: ( { type, keyPaths } ) => {
        const [results, setResults] = useState( ( ) => global.realm.objects( type ) );
        useEffect( ( ) => {
          const observed = global.realm.objects( type );
          const listener = ( _collection, { insertions, newModifications, deletions } ) => {
            if ( insertions.length + newModifications.length + deletions.length > 0 ) {
              setResults( global.realm.objects( type ).filtered( "TRUEPREDICATE" ) );
            }
          };
          observed.addListener( listener, keyPaths );
          return ( ) => observed.removeListener( listener );
        }, [keyPaths, type] );
        return results;
      },
    },
  };
} );

const info = ( camera, focusDistance ) => JSON.stringify( {
  camera, lens: "Lens", focusDistance,
} );

const saveObservation = ( taxon, cameraInfo ) => {
  const observation = factory( "LocalObservation", {
    taxon,
    observationPhotos: [factory( "LocalObservationPhoto", { cameraInfo } )],
  } );
  safeRealmWrite( global.realm, ( ) => {
    global.realm.create( "Observation", observation, "modified" );
  }, "saving an observation in CameraPairs test" );
};

const wait = ms => act( async ( ) => {
  await new Promise( resolve => { setTimeout( resolve, ms ); } );
} );

describe( "CameraPairs", ( ) => {
  beforeAll( async ( ) => { await initI18next( ); } );

  beforeEach( ( ) => {
    safeRealmWrite( global.realm, ( ) => {
      global.realm.delete( global.realm.objects( "Observation" ) );
    }, "clearing observations in CameraPairs test" );
  } );

  it( "shows a loading indicator, then the pairs, and adds new ones", async ( ) => {
    const taxon = factory( "LocalTaxon", { rank_level: 10 } );
    saveObservation( taxon, info( "Camera A", "1.0 m" ) );
    saveObservation( taxon, info( "Camera B", "1.1 m" ) );
    renderComponent( <CameraPairs /> );
    expect( screen.getByTestId( "CameraPairs.loading" ) ).toBeVisible( );

    await wait( 50 );
    expect( screen.queryByTestId( "CameraPairs.loading" ) ).toBeNull( );
    expect( screen.getByText( /^1 pair/ ) ).toBeVisible( );

    // Pairs up with both of the others
    saveObservation( taxon, info( "Camera C", "1.05 m" ) );
    expect( await screen.findByText( /^3 pairs/, {}, { timeout: 3000 } ) ).toBeVisible( );
  } );

  it( "says so when there are no pairs", async ( ) => {
    renderComponent( <CameraPairs /> );
    await wait( 50 );
    expect( screen.getByText( /^0 pairs/ ) ).toBeVisible( );
  } );

  describe( "saving votes and zooms", ( ) => {
    let setItem;
    let changeAppState;
    const savesOf = key => setItem.mock.calls.filter( call => call[0] === key );

    const showOnePair = async ( ) => {
      mockEndPinch.length = 0;
      setItem = jest.spyOn( zustandStorage, "setItem" );
      jest.spyOn( AppState, "addEventListener" ).mockImplementation( ( _type, listener ) => {
        changeAppState = listener;
        return { remove: jest.fn( ) };
      } );
      const taxon = factory( "LocalTaxon", { rank_level: 10 } );
      saveObservation( taxon, info( "Camera A", "1.0 m" ) );
      saveObservation( taxon, info( "Camera B", "1.1 m" ) );
      renderComponent( <CameraPairs /> );
      await wait( 50 );
    };

    afterEach( ( ) => {
      screen.unmount( );
      jest.restoreAllMocks( );
      zustandStorage.removeItem( "camera-pair-votes" );
      zustandStorage.removeItem( "camera-pair-zooms" );
    } );

    // Every press changes the vote: on, off, on
    const vote = ( ) => fireEvent.press( screen.getByText( i18next.t( "Similar--comparison" ) ) );
    const pinch = ( ) => act( ( ) => mockEndPinch[mockEndPinch.length - 1]( ) );

    it( "writes several quick changes once, after a pause", async ( ) => {
      await showOnePair( );
      vote( );
      vote( );
      vote( );
      pinch( );
      pinch( );
      expect( savesOf( "camera-pair-votes" ) ).toHaveLength( 0 );
      expect( savesOf( "camera-pair-zooms" ) ).toHaveLength( 0 );

      await wait( 1100 );
      const voteSaves = savesOf( "camera-pair-votes" );
      expect( voteSaves ).toHaveLength( 1 );
      expect( Object.values( JSON.parse( voteSaves[0][1] ) ) ).toEqual( [{ winner: "same" }] );
      const zoomSaves = savesOf( "camera-pair-zooms" );
      expect( zoomSaves ).toHaveLength( 1 );
      expect( Object.values( JSON.parse( zoomSaves[0][1] ) )[0].transform.scale ).toBe( 2 );
    } );

    it( "writes at once when the screen is left", async ( ) => {
      await showOnePair( );
      vote( );
      screen.unmount( );
      expect( savesOf( "camera-pair-votes" ) ).toHaveLength( 1 );
    } );

    it( "writes at once when the app leaves the foreground", async ( ) => {
      await showOnePair( );
      pinch( );
      changeAppState( "inactive" );
      expect( savesOf( "camera-pair-zooms" ) ).toHaveLength( 1 );
      // Nothing left to write
      changeAppState( "background" );
      expect( savesOf( "camera-pair-zooms" ) ).toHaveLength( 1 );
    } );
  } );
} );
