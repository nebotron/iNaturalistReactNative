import { act, screen } from "@testing-library/react-native";
import ObservationsFlashList from "components/ObservationsFlashList/ObservationsFlashList";
import React from "react";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import useStore from "stores/useStore";
import factory from "tests/factory";
import { renderComponent } from "tests/helpers/render";
import setupUniqueRealm from "tests/helpers/uniqueRealm";

// UNIQUE REALM SETUP
const mockRealmIdentifier = __filename;
const { mockRealmModelsIndex, uniqueRealmBeforeAll, uniqueRealmAfterAll } = setupUniqueRealm(
  mockRealmIdentifier,
);
jest.mock( "realmModels/index", ( ) => mockRealmModelsIndex );
jest.mock( "providers/contexts", ( ) => {
  const originalModule = jest.requireActual( "providers/contexts" );
  return {
    __esModule: true,
    ...originalModule,
    RealmContext: {
      ...originalModule.RealmContext,
      useRealm: ( ) => global.mockRealms[mockRealmIdentifier],
    },
  };
} );
beforeAll( uniqueRealmBeforeAll );
afterAll( uniqueRealmAfterAll );
// /UNIQUE REALM SETUP

const mockPropsByUuid = {};
jest.mock( "components/ObservationsFlashList/ObsPressable", ( ) => {
  const { Text } = jest.requireActual( "react-native" );
  return function MockObsPressable( props ) {
    mockPropsByUuid[props.uuid] = props;
    return <Text>{props.uuid}</Text>;
  };
} );

const realm = ( ) => global.mockRealms[mockRealmIdentifier];

describe( "ObservationsFlashList after an upload", ( ) => {
  it( "stops showing an observation as needing upload once it has uploaded", async ( ) => {
    const observation = factory( "LocalObservation", {
      _synced_at: null,
      needs_sync: true,
      observationPhotos: [],
      observationSounds: [],
    } );
    const { uuid } = observation;
    safeRealmWrite( realm( ), ( ) => {
      realm( ).create( "Observation", observation );
    }, "seed uploadedArrowClears test" );
    useStore.setState( { uploadQueue: [], totalUploadProgress: [] } );

    renderComponent(
      <ObservationsFlashList
        data={[{ uuid }]}
        explore={false}
        handlePullToRefresh={jest.fn( )}
        handleIndividualUploadPress={jest.fn( )}
        isConnected
        layout="grid"
        obsListKey="test"
        onEndReached={jest.fn( )}
        testID="ObservationsFlashList.test"
      />,
    );
    expect( await screen.findByText( uuid ) ).toBeVisible( );
    // 0 is what draws the upload arrow
    expect( mockPropsByUuid[uuid] ).toEqual( expect.objectContaining( {
      unsynced: true,
      uploadProgress: 0,
    } ) );

    // The order things happen in when an upload finishes
    act( ( ) => {
      useStore.setState( {
        uploadQueue: [uuid],
        totalUploadProgress: [{ uuid, totalProgress: 1 }],
      } );
    } );
    await act( async ( ) => {
      safeRealmWrite( realm( ), ( ) => {
        const stored = realm( ).objectForPrimaryKey( "Observation", uuid );
        stored._synced_at = new Date( );
        stored.needs_sync = false;
      }, "mark uploaded in uploadedArrowClears test" );
      // Realm tells its listeners asynchronously
      await new Promise( resolve => { setTimeout( resolve, 50 ); } );
    } );
    act( ( ) => {
      useStore.setState( { uploadQueue: [], totalUploadProgress: [] } );
    } );

    expect( mockPropsByUuid[uuid] ).toEqual( expect.objectContaining( {
      queued: false,
      unsynced: false,
      uploadProgress: undefined,
    } ) );
  } );
} );
