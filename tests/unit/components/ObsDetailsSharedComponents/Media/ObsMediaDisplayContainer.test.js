import { act, screen } from "@testing-library/react-native";
import ObsMediaDisplayContainer
  from "components/ObsDetailsSharedComponents/Media/ObsMediaDisplayContainer";
import React from "react";
import ObservationPhoto from "realmModels/ObservationPhoto";
import Photo from "realmModels/Photo";
import { renderComponent } from "tests/helpers/render";

const mockUser = { id: 1, login: "observer" };
jest.mock( "sharedHooks/useCurrentUser", ( ) => ( {
  __esModule: true,
  default: ( ) => mockUser,
} ) );

const mockPhotos = { current: [] };
jest.mock( "components/ObsDetailsSharedComponents/Media/ObsMediaDisplay", ( ) => {
  const { Text: MockText } = jest.requireActual( "react-native" );
  const MockReact = jest.requireActual( "react" );
  return {
    __esModule: true,
    default: ( { photos } ) => {
      mockPhotos.current = photos;
      return MockReact.createElement( MockText, { testID: "media" }, "media" );
    },
  };
} );

const url = "https://static.inaturalist.org/photos/1/square.jpg";
const syncedAt = new Date( Date.now( ) - 60_000 );

const storeObservation = uuid => {
  global.realm.write( ( ) => {
    global.realm.create( "Observation", {
      uuid,
      _synced_at: syncedAt,
      _updated_at: new Date( 0 ),
      user: mockUser,
      observationPhotos: [{
        uuid: "photo",
        _synced_at: syncedAt,
        photo: { _synced_at: syncedAt, url },
      }],
    }, "modified" );
  } );
  return global.realm.objectForPrimaryKey( "Observation", uuid );
};

const editPhoto = uuid => ObservationPhoto.savePhotoEdit( uuid, {
  uuid: "photo",
  photo: { url, localFilePath: "photoUploads/edited.jpg", cropX: 0.2 },
}, global.realm );

// Realm calls listeners after the write, not during it
const flush = ( ) => act( ( ) => new Promise( resolve => { setTimeout( resolve, 50 ); } ) );

const editedPath = expect.stringContaining( "photoUploads/edited.jpg" );

describe( "ObsMediaDisplayContainer", ( ) => {
  it( "shows a photo's edit while already on screen", async ( ) => {
    const observation = storeObservation( "media-local" );
    renderComponent( <ObsMediaDisplayContainer observation={observation} /> );
    await screen.findByTestId( "media" );
    expect( mockPhotos.current[0].localFilePath ).toBeFalsy( );

    editPhoto( "media-local" );
    await flush( );

    expect( mockPhotos.current[0].localFilePath ).toEqual( editedPath );
    expect( Photo.displayLocalOrRemoteOriginalPhoto( mockPhotos.current[0] ) )
      .toEqual( editedPath );
  } );

  it( "shows the edit over the server's copy until that's newer", async ( ) => {
    storeObservation( "media-remote" );
    const fromServer = fetchedAt => ( {
      uuid: "media-remote",
      user: mockUser,
      observationPhotos: [{ uuid: "photo", photo: { _synced_at: fetchedAt, url } }],
    } );
    const { rerender } = renderComponent(
      <ObsMediaDisplayContainer observation={fromServer( new Date( ) )} />,
    );
    editPhoto( "media-remote" );
    await flush( );
    expect( mockPhotos.current[0].localFilePath ).toEqual( editedPath );

    const uploadedAt = Date.now( ) + 1000;
    global.realm.write( ( ) => {
      const stored = global.realm.objectForPrimaryKey( "Observation", "media-remote" );
      stored.observationPhotos[0].photo._synced_at = new Date( uploadedAt );
      stored._synced_at = new Date( uploadedAt );
    } );
    await flush( );
    expect( mockPhotos.current[0].localFilePath ).toEqual( editedPath );

    rerender(
      <ObsMediaDisplayContainer observation={fromServer( new Date( uploadedAt + 1000 ) )} />,
    );
    expect( mockPhotos.current[0].localFilePath ).toBeFalsy( );
  } );
} );
