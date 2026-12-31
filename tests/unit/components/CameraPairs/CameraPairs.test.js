import { act, screen } from "@testing-library/react-native";
import CameraPairs from "components/CameraPairs/CameraPairs";
import initI18next from "i18n/initI18next";
import React from "react";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";

jest.mock( "sharedHooks/useBackfillCameraInfo", ( ) => ( {
  __esModule: true,
  default: jest.fn( ),
} ) );

jest.mock( "components/MediaViewer/SharedZoomableImage", ( ) => ( {
  __esModule: true,
  default: ( ) => null,
} ) );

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
} );
