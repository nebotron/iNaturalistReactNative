import { readDir, readFile, unlink } from "@dr.pogodin/react-native-fs";
import useAudioIdHistory, {
  clipPath, contextClipPath, deleteLeftoverClipAudio, deleteSavedClipOf, expireOldClips, NO_SPECIES,
  retryLabelUploads,
} from "components/AudioId/audioIdHistory";
import Config from "react-native-config";

jest.mock( "components/LoginSignUp/AuthenticationService", ( ) => ( {
  isCurrentUser: jest.fn( async ( ) => true ),
} ) );

const sp = { name: "Turdus migratorius", commonName: "American Robin", taxonId: 12727 };
const DAY_MS = 24 * 60 * 60 * 1000;

const mockFetch = jest.fn( );
const labelPuts = ( id: string ) => mockFetch.mock.calls
  .filter( ( [url] ) => url === `https://fb.test/audio_id_labels/${id}.json` );

beforeAll( ( ) => {
  ( Config as Record<string, string> ).CROP_LOG_FIREBASE_URL = "https://fb.test";
  global.fetch = mockFetch;
} );

beforeEach( ( ) => {
  mockFetch.mockReset( );
  mockFetch.mockResolvedValue( { ok: true } );
  ( unlink as jest.Mock ).mockClear( );
  ( readFile as jest.Mock ).mockResolvedValue( "audio" );
} );

describe( "expireOldClips", ( ) => {
  it( "keeps clips saved by hand however old they are", ( ) => {
    const { addClip } = useAudioIdHistory.getState( );
    const old = Date.now( ) - 30 * DAY_MS;
    const detected = addClip( sp, 0.9, { time: old } );
    const saved = addClip( NO_SPECIES, 0, { time: old, manual: true, duration: 15 } );
    const recent = addClip( sp, 0.8 );
    expireOldClips( );
    const { clips } = useAudioIdHistory.getState( );
    expect( clips[detected.id] ).toBeUndefined( );
    expect( clips[saved.id] ).toEqual( saved );
    expect( clips[recent.id] ).toEqual( recent );
  } );
} );

describe( "deleteSavedClipOf", ( ) => {
  const add = ( observationUuid: string ) => {
    const { addClip } = useAudioIdHistory.getState( );
    return {
      detected: addClip( sp, 0.9, { observationUuid } ),
      saved: addClip( NO_SPECIES, 0, { manual: true, observationUuid } ),
      other: addClip( NO_SPECIES, 0, { manual: true } ),
    };
  };
  const has = ( id: string ) => !!useAudioIdHistory.getState( ).clips[id];

  it( "removes only the hand-saved clip a new observation was made from", ( ) => {
    const { detected, saved, other } = add( "new-obs" );
    deleteSavedClipOf( { uuid: "new-obs", observationSounds: [{}] } );
    expect( has( saved.id ) ).toBe( false );
    expect( has( detected.id ) ).toBe( true );
    expect( has( other.id ) ).toBe( true );
  } );

  it( "keeps the clip when the observation already existed or has no sound", ( ) => {
    const { saved } = add( "old-obs" );
    deleteSavedClipOf( {
      uuid: "old-obs", _created_at: new Date( ), observationSounds: [{}],
    } );
    deleteSavedClipOf( { uuid: "old-obs", observationSounds: [] } );
    expect( has( saved.id ) ).toBe( true );
  } );
} );

describe( "deleteLeftoverClipAudio", ( ) => {
  const file = ( path: string, ageDays: number ) => ( {
    name: path.split( "/" ).pop( ),
    path,
    size: 1024,
    mtime: new Date( Date.now( ) - ageDays * DAY_MS ),
    isFile: ( ) => true,
  } );

  afterEach( ( ) => ( readDir as jest.Mock ).mockResolvedValue( [] ) );

  it( "deletes only old audio that no clip owns", async ( ) => {
    const { addClip, labelClip, deleteClip } = useAudioIdHistory.getState( );
    const old = Date.now( ) - 30 * DAY_MS;
    const saved = addClip( NO_SPECIES, 0, { time: old, manual: true, duration: 15 } );
    const awaiting = addClip( sp, 0.9 );
    mockFetch.mockResolvedValue( { ok: false } );
    await labelClip( awaiting.id, sp.taxonId, sp.name );
    deleteClip( awaiting.id );
    ( readDir as jest.Mock ).mockResolvedValue( [
      file( contextClipPath( saved.id ), 30 ),
      file( clipPath( awaiting.id ), 30 ),
      file( clipPath( "gone" ), 30 ),
      file( contextClipPath( "gone" ), 30 ),
      file( clipPath( "just-saved" ), 1 ),
    ] );
    await deleteLeftoverClipAudio( );
    expect( ( unlink as jest.Mock ).mock.calls.map( ( [path] ) => path ) ).toEqual(
      [clipPath( "gone" ), contextClipPath( "gone" )],
    );
  } );

  it( "deletes nothing when no clips loaded", async ( ) => {
    const { clips } = useAudioIdHistory.getState( );
    mockFetch.mockResolvedValue( { ok: true } );
    await retryLabelUploads( );
    ( unlink as jest.Mock ).mockClear( );
    useAudioIdHistory.setState( { clips: {} } );
    ( readDir as jest.Mock ).mockResolvedValue( [file( clipPath( "gone" ), 30 )] );
    await deleteLeftoverClipAudio( );
    expect( unlink ).not.toHaveBeenCalled( );
    useAudioIdHistory.setState( { clips } );
  } );
} );

describe( "deleting a labeled clip", ( ) => {
  it( "doesn't remove its label from Firebase", async ( ) => {
    const { addClip, labelClip, deleteClip } = useAudioIdHistory.getState( );
    const clip = addClip( sp, 0.9 );
    await labelClip( clip.id, sp.taxonId, sp.name );
    expect( useAudioIdHistory.getState( ).clips[clip.id].label?.synced ).toBe( true );
    deleteClip( clip.id );
    await retryLabelUploads( );
    expect( mockFetch.mock.calls.some( ( [, init] ) => init?.method === "DELETE" ) ).toBe( false );
    expect( labelPuts( clip.id ) ).toHaveLength( 1 );
  } );

  it( "keeps a label Firebase didn't get, with its audio, until it does", async ( ) => {
    const { addClip, labelClip, deleteClip } = useAudioIdHistory.getState( );
    const clip = addClip( sp, 0.9 );
    mockFetch.mockResolvedValue( { ok: false } );
    await labelClip( clip.id, undefined, null );
    deleteClip( clip.id );
    await new Promise( setImmediate );
    expect( unlink ).not.toHaveBeenCalledWith( clipPath( clip.id ) );

    mockFetch.mockResolvedValue( { ok: true } );
    await retryLabelUploads( );
    const body = JSON.parse( labelPuts( clip.id ).at( -1 )[1].body );
    expect( body.correct ).toBe( false );
    expect( unlink ).toHaveBeenCalledWith( clipPath( clip.id ) );

    // Uploaded; not sent again
    await retryLabelUploads( );
    expect( labelPuts( clip.id ) ).toHaveLength( 2 );
  } );

  it( "keeps a label deleted while uploading until the upload is done", async ( ) => {
    const { addClip, labelClip, deleteClip } = useAudioIdHistory.getState( );
    const clip = addClip( sp, 0.9 );
    const labeling = labelClip( clip.id, sp.taxonId, sp.name );
    deleteClip( clip.id );
    await labeling;
    expect( labelPuts( clip.id ) ).toHaveLength( 1 );
    expect( unlink ).toHaveBeenCalledWith( clipPath( clip.id ) );
    await retryLabelUploads( );
    expect( labelPuts( clip.id ) ).toHaveLength( 1 );
  } );
} );
