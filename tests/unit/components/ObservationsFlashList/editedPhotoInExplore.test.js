import { act, screen, waitFor } from "@testing-library/react-native";
import ObsPressable from "components/ObservationsFlashList/ObsPressable";
import initI18next from "i18n/initI18next";
import React from "react";
import Photo from "realmModels/Photo";
import cachedImageUri from "tests/helpers/cachedImageUri";
import { renderComponent } from "tests/helpers/render";

const photoUrl = id => `https://inaturalist-open-data.s3.amazonaws.com/photos/${id}/square.jpeg`;
const currentUser = { id: 1, login: "me" };
// What Explore fetched before the photo was edited
const apiObservation = {
  uuid: "obs-uuid",
  id: 5,
  user: currentUser,
  observation_photos: [{ uuid: "op-uuid", photo: { id: 10, url: photoUrl( 10 ) } }],
};

const saveObservation = photo => act( ( ) => {
  global.realm.write( ( ) => global.realm.create( "Observation", {
    uuid: "obs-uuid",
    _updated_at: new Date( ),
    observationPhotos: [{ uuid: "op-uuid", photo }],
  }, "modified" ) );
} );

const renderTile = ( observation = apiObservation ) => renderComponent(
  <ObsPressable
    apiObservation={observation}
    currentUser={currentUser}
    explore
    layout="grid"
    onItemPress={jest.fn( )}
    onUploadButtonPress={jest.fn( )}
    queued={false}
    uuid="obs-uuid"
  />,
);

const shownPhoto = ( ) => cachedImageUri( screen.getByTestId( "ObsList.photo" ) );

describe( "the user's own photo in Explore's grid", ( ) => {
  beforeAll( async ( ) => { await initI18next( ); } );

  afterEach( ( ) => {
    global.realm.write( ( ) => global.realm.deleteAll( ) );
  } );

  it( "shows a crop as soon as it's saved, and once it's uploaded", async ( ) => {
    saveObservation( { id: 10, url: photoUrl( 10 ), _synced_at: new Date( 1000 ) } );
    renderTile( );
    expect( shownPhoto( ) ).toContain( "/photos/10/" );

    saveObservation( {
      id: 10,
      url: photoUrl( 10 ),
      localFilePath: "photoUploads/cropped.jpg",
      _synced_at: new Date( 1000 ),
      _updated_at: new Date( 2000 ),
    } );
    await waitFor( ( ) => expect( shownPhoto( ) )
      .toEqual( Photo.getLocalPhotoUri( "photoUploads/cropped.jpg" ) ) );

    saveObservation( {
      id: 11,
      url: photoUrl( 11 ),
      localFilePath: "photoUploads/cropped.jpg",
      _synced_at: new Date( 3000 ),
      _updated_at: new Date( 2000 ),
    } );
    await waitFor( ( ) => expect( shownPhoto( ) ).toContain( "/photos/11/" ) );
  } );

  it( "shows a photo replaced elsewhere, newer than this device's copy", ( ) => {
    saveObservation( { id: 9, url: photoUrl( 9 ), _synced_at: new Date( 1000 ) } );
    renderTile( );
    expect( shownPhoto( ) ).toContain( "/photos/10/" );
  } );
} );
