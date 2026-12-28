import {
  act, fireEvent, render, screen, waitFor,
} from "@testing-library/react-native";
import GroupPhotoImage from "components/PhotoImporter/GroupPhotoImage";
import initI18next from "i18n/initI18next";
import React from "react";
import { createSound } from "react-native-nitro-sound";

jest.mock( "react-native-nitro-sound", ( ) => ( { createSound: jest.fn( ) } ) );

const mockNormalizedSoundUri = jest.fn( );
jest.mock( "components/AudioId/audioIdSession", ( ) => ( {
  ...jest.requireActual( "components/AudioId/audioIdSession" ),
  normalizedSoundUri: uri => mockNormalizedSoundUri( uri ),
} ) );

const CELL_STYLE = { width: 200, height: 200 };

const FIRST = "file:///first.m4a";
const SECOND = "file:///second.m4a";

const toggleSelected = jest.fn( );
const cell = item => (
  <GroupPhotoImage
    item={item}
    isSelected={false}
    style={CELL_STYLE}
    duplicateItem={jest.fn( )}
    removeItem={jest.fn( )}
    separateItem={jest.fn( )}
    toggleSelected={toggleSelected}
  />
);

const playButton = uri => screen.getByTestId( `GroupPhotos.playSound.${uri}` );

// The native player each button made, in the order they were rendered
const players = [];

describe( "GroupPhotoImage sound", ( ) => {
  beforeAll( async ( ) => {
    await initI18next( );
  } );

  beforeEach( ( ) => {
    jest.clearAllMocks( );
    mockNormalizedSoundUri.mockImplementation( uri => Promise.resolve( uri ) );
    players.length = 0;
    createSound.mockImplementation( ( ) => {
      const player = {
        startPlayer: jest.fn( ( ) => Promise.resolve( "" ) ),
        stopPlayer: jest.fn( ( ) => Promise.resolve( "" ) ),
        stopRecorder: jest.fn( ( ) => Promise.resolve( "" ) ),
        addPlayBackListener: jest.fn( ),
        addPlaybackEndListener: jest.fn( ),
        removePlayBackListener: jest.fn( ),
        removePlaybackEndListener: jest.fn( ),
        removeRecordBackListener: jest.fn( ),
        dispose: jest.fn( ),
      };
      players.push( player );
      return player;
    } );
  } );

  it( "plays and stops the clip without selecting it", async ( ) => {
    render( cell( { soundUri: FIRST } ) );

    fireEvent.press( playButton( FIRST ) );
    await waitFor( ( ) => expect( players[0].startPlayer ).toHaveBeenCalledWith( FIRST ) );
    expect( playButton( FIRST ) ).toHaveAccessibleName( "Stop" );

    fireEvent.press( playButton( FIRST ) );
    await waitFor( ( ) => expect( players[0].stopPlayer ).toHaveBeenCalled( ) );
    expect( playButton( FIRST ) ).toHaveAccessibleName( "Play" );
    expect( toggleSelected ).not.toHaveBeenCalled( );
  } );

  it( "plays the sound of a group that also has photos", async ( ) => {
    render( cell( { photos: [{ image: { uri: "file:///a.jpg" } }], soundUri: FIRST } ) );

    fireEvent.press( playButton( FIRST ) );
    await waitFor( ( ) => expect( players[0].startPlayer ).toHaveBeenCalledWith( FIRST ) );
  } );

  it( "stops one clip when another starts", async ( ) => {
    render( (
      <>
        {cell( { soundUri: FIRST } )}
        {cell( { soundUri: SECOND } )}
      </>
    ) );

    fireEvent.press( playButton( FIRST ) );
    await waitFor( ( ) => expect( players[0].startPlayer ).toHaveBeenCalled( ) );
    players[0].stopPlayer.mockClear( );
    fireEvent.press( playButton( SECOND ) );
    await waitFor( ( ) => expect( players[1].startPlayer ).toHaveBeenCalledWith( SECOND ) );

    expect( players[0].stopPlayer ).toHaveBeenCalled( );
    expect( playButton( FIRST ) ).toHaveAccessibleName( "Play" );
    expect( playButton( SECOND ) ).toHaveAccessibleName( "Stop" );
  } );

  it( "doesn't start a clip stopped while it was being prepared", async ( ) => {
    let prepared;
    mockNormalizedSoundUri.mockImplementation( ( ) => new Promise( resolve => {
      prepared = resolve;
    } ) );
    render( cell( { soundUri: FIRST } ) );

    fireEvent.press( playButton( FIRST ) );
    fireEvent.press( playButton( FIRST ) );
    await act( async ( ) => prepared( FIRST ) );

    expect( players[0].startPlayer ).not.toHaveBeenCalled( );
  } );
} );
