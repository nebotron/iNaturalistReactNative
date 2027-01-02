import Observation from "realmModels/Observation";
import { takeObservationRewriteStats } from "sharedHelpers/observationRewriteStats";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import factory from "tests/factory";

describe( "upsertRemoteObservations of an unchanged payload", ( ) => {
  it( "should not rewrite an observation from the same payload again", ( ) => {
    const mockRemoteObservation = factory( "RemoteObservation", {
      observation_photos: [factory( "RemoteObservationPhoto" )],
    } );
    Observation.upsertRemoteObservations( [mockRemoteObservation], global.realm );
    const create = jest.spyOn( global.realm, "create" );

    Observation.upsertRemoteObservations( [{ ...mockRemoteObservation }], global.realm );
    expect( create ).not.toHaveBeenCalled( );

    Observation.upsertRemoteObservations(
      [{ ...mockRemoteObservation, quality_grade: "research" }],
      global.realm,
    );
    expect( create ).toHaveBeenCalledTimes( 1 );
    create.mockRestore( );
    const obs = global.realm.objectForPrimaryKey( "Observation", mockRemoteObservation.uuid );
    expect( obs.quality_grade ).toEqual( "research" );
  } );

  it( "should not rewrite an observation when only people's totals changed", ( ) => {
    const payload = total => ( {
      uuid: "22222222-2222-4222-8222-222222222222",
      id: 22,
      user: {
        id: 1, login: "someone", identifications_count: total, observations_count: total,
      },
      identifications: [{
        uuid: "ident-22",
        current: true,
        taxon: { id: 3, name: "Corvus corax" },
        user: { id: 2, login: "other", identifications_count: total },
      }],
      comments: [{ uuid: "comment-22", body: "Nice", user: { id: 2, observations_count: total } }],
    } );
    const saveAll = obs => Observation.upsertRemoteObservations( [obs], global.realm );
    const first = payload( 5 );
    saveAll( first );
    // The payload is still what gets saved, totals and all
    expect( first ).toMatchObject( { user: { identifications_count: 5 } } );
    const create = jest.spyOn( global.realm, "create" );

    saveAll( payload( 6 ) );
    expect( create ).not.toHaveBeenCalled( );

    const renamed = payload( 6 );
    renamed.identifications[0].user.login = "another";
    saveAll( renamed );
    expect( create ).toHaveBeenCalled( );
    create.mockRestore( );
  } );

  it( "should write an unchanged payload again once the observation was deleted", ( ) => {
    const mockRemoteObservation = factory( "RemoteObservation" );
    Observation.upsertRemoteObservations( [mockRemoteObservation], global.realm );
    safeRealmWrite( global.realm, ( ) => {
      global.realm.delete(
        global.realm.objectForPrimaryKey( "Observation", mockRemoteObservation.uuid ),
      );
    }, "deleting observation in test" );

    Observation.upsertRemoteObservations( [mockRemoteObservation], global.realm );
    expect(
      global.realm.objectForPrimaryKey( "Observation", mockRemoteObservation.uuid ),
    ).not.toBeNull( );
  } );
} );

describe( "list and detail payloads of the same observation", ( ) => {
  const user = { id: 1, login: "someone" };
  const taxon = {
    id: 3,
    name: "Corvus corax",
    rank: "species",
    rank_level: 10,
    iconic_taxon_name: "Aves",
    ancestor_ids: [1, 2, 3],
    is_active: true,
  };
  const listPayload = {
    uuid: "11111111-1111-4111-8111-111111111111",
    id: 1,
    quality_grade: "needs_id",
    user: { id: 1 },
    taxon,
    observation_photos: [{ id: 5, uuid: "photo-1", photo: { id: 6, url: "a.jpg" } }],
    identifications: [{
      uuid: "ident-1", current: true, taxon: { id: 3, is_active: true }, user: { id: 1 },
    }],
    // All that search results have of a project, whatever fields are asked for
    project_observations: [{ id: 8, uuid: "po-1", project: { id: 9 } }],
  };
  const detailPayload = {
    description: "By the river",
    ...listPayload,
    user,
    observation_photos: [{
      ...listPayload.observation_photos[0],
      photo: { license_code: "cc-by", id: 6, url: "a.jpg" },
    }],
    identifications: [{ ...listPayload.identifications[0], taxon, user }],
    project_observations: [{
      ...listPayload.project_observations[0],
      project_id: 9,
      project: {
        id: 9, title: "Ravens", icon: "icon.jpg", project_type: "",
      },
    }],
  };
  const upsertList = payload => Observation.upsertRemoteObservations(
    [payload],
    global.realm,
    { fromList: true },
  );
  const upsertDetail = payload => Observation.upsertRemoteObservations( [payload], global.realm );
  const saved = ( ) => global.realm.objectForPrimaryKey( "Observation", listPayload.uuid );
  let create;

  beforeEach( ( ) => {
    upsertDetail( { ...detailPayload, description: "reset" } );
    upsertDetail( detailPayload );
    create = jest.spyOn( global.realm, "create" );
  } );
  afterEach( ( ) => create.mockRestore( ) );

  it( "aren't written over each other", ( ) => {
    upsertList( listPayload );
    upsertDetail( detailPayload );
    upsertList( listPayload );
    expect( create ).not.toHaveBeenCalled( );
    expect( saved( ).identifications[0].user.login ).toBe( "someone" );
  } );

  it( "are written when a list field changed, and when it changed back", ( ) => {
    upsertList( { ...listPayload, quality_grade: "research" } );
    expect( saved( ).quality_grade ).toBe( "research" );
    upsertList( listPayload );
    expect( saved( ).quality_grade ).toBe( "needs_id" );
    // The list's write left out what only the detail payload has
    create.mockClear( );
    upsertDetail( detailPayload );
    expect( create ).toHaveBeenCalled( );
    create.mockClear( );
    upsertList( listPayload );
    expect( create ).not.toHaveBeenCalled( );
  } );

  it( "are written when a nested list field changed", ( ) => {
    upsertList( {
      ...listPayload,
      identifications: [{ ...listPayload.identifications[0], current: false }],
    } );
    expect( saved( ).identifications[0].current ).toBe( false );
  } );

  it( "are written when the observation was added to another project", ( ) => {
    upsertList( {
      ...listPayload,
      project_observations: [
        ...listPayload.project_observations,
        { id: 10, uuid: "po-2", project: { id: 11 } },
      ],
    } );
    expect( saved( ).projectObservations.map( po => po.projectId ) ).toEqual( [9, 11] );
  } );

  it( "are written when only a detail field changed", ( ) => {
    upsertDetail( { ...detailPayload, description: "By the lake" } );
    expect( saved( ).description ).toBe( "By the lake" );
  } );

  it( "names the list fields that differ from the detail payload", ( ) => {
    takeObservationRewriteStats( );
    upsertList( {
      ...listPayload,
      quality_grade: "research",
      place_guess: "Reykjavík",
      identifications: [{ ...listPayload.identifications[0], current: false }],
    } );
    // The list's write was the last one, so there's no detail to compare with
    upsertList( listPayload );
    const stats = takeObservationRewriteStats( );
    expect( JSON.parse( stats.listMismatchFields ) ).toEqual( {
      quality_grade: 1,
      "+place_guess": 1,
      "identifications[].current": 1,
    } );
    expect( stats ).toMatchObject( { listMismatches: 1, listUnrecorded: 1 } );
    expect( takeObservationRewriteStats( ) )
      .toMatchObject( { listMismatches: 0, listUnrecorded: 0, listMismatchFields: "{}" } );
  } );

  it( "asks lists for the field coordinates are read from", ( ) => {
    // As inaturalistjs fills in latitude and longitude, which the API doesn't have
    const respond = ( fields, extra ) => {
      const { geojson, ...rest } = {
        uuid: "33333333-3333-4333-8333-333333333333",
        id: 33,
        geojson: { type: "Point", coordinates: [-70, 40] },
        ...extra,
      };
      return fields.geojson
        ? {
          ...rest, geojson, latitude: geojson.coordinates[1], longitude: geojson.coordinates[0],
        }
        : rest;
    };
    Observation.upsertRemoteObservations(
      [respond( Observation.FIELDS, { description: "only in details" } )],
      global.realm,
    );
    create.mockClear( );
    const fromList = respond( Observation.ADVANCED_MODE_LIST_FIELDS );
    Observation.upsertRemoteObservations( [fromList], global.realm, { fromList: true } );
    expect( create ).not.toHaveBeenCalled( );

    Observation.upsertRemoteObservations(
      [{ ...fromList, uuid: "44444444-4444-4444-8444-444444444444", id: 44 }],
      global.realm,
      { fromList: true },
    );
    expect( global.realm.objectForPrimaryKey(
      "Observation",
      "44444444-4444-4444-8444-444444444444",
    ) ).toMatchObject( { latitude: 40, longitude: -70 } );
  } );

  it( "relies on the detail request asking for every list field", ( ) => {
    const missing = ( list, detail, path = "" ) => Object.entries( list )
      .flatMap( ( [field, nested] ) => {
        if ( !detail[field] ) return [`${path}${field}`];
        return typeof nested === "object"
          ? missing( nested, detail[field], `${path}${field}.` )
          : [];
      } );
    // Every response has the observation's uuid
    expect( missing( Observation.ADVANCED_MODE_LIST_FIELDS, Observation.FIELDS ) )
      .toEqual( ["uuid"] );
  } );
} );

describe( "rewrite stats", ( ) => {
  it( "says whether an observation was new, unchanged or changed", ( ) => {
    takeObservationRewriteStats( );
    const mockRemoteObservation = factory( "RemoteObservation" );
    Observation.upsertRemoteObservations( [mockRemoteObservation], global.realm );
    Observation.upsertRemoteObservations( [mockRemoteObservation], global.realm );
    Observation.upsertRemoteObservations(
      [{ ...mockRemoteObservation, quality_grade: "research" }],
      global.realm,
    );
    expect( JSON.parse( takeObservationRewriteStats( ).observations ) )
      .toEqual( { new: 1, unchanged: 1, changed: 1 } );
  } );
} );

describe( "unchanged payloads across launches", ( ) => {
  // MMKV instances with the same id share their values, as on a device
  const stores = new Map( );
  class SharedMMKV {
    constructor( { id } ) {
      if ( !stores.has( id ) ) stores.set( id, new Map( ) );
      this.values = stores.get( id );
    }

    getString( key ) { return this.values.get( key ); }

    getNumber( key ) { return this.values.get( key ); }

    set( key, value ) { this.values.set( key, value ); }

    clearAll( ) { this.values.clear( ); }

    getAllKeys( ) { return [...this.values.keys( )]; }
  }

  // Loads the module afresh, as a new launch does: whatever it held only in
  // memory is gone, what it stored is still there.
  const launch = ( { commit = "abc123", fingerprint = "models1" } = {} ) => {
    let unchanged;
    jest.isolateModules( ( ) => {
      jest.doMock( "react-native-mmkv", ( ) => ( { MMKV: SharedMMKV } ) );
      jest.doMock( "sharedHelpers/appCommit", ( ) => ( {
        __esModule: true,
        default: commit,
        OBSERVATION_SAVING_FINGERPRINT: fingerprint,
      } ) );
      // eslint-disable-next-line global-require
      unchanged = require( "sharedHelpers/unchangedRemoteObservations" ).default;
    } );
    return ( observations, realm ) => unchanged(
      observations,
      realm,
      { listFields: { quality_grade: true }, fromList: false },
    );
  };
  const realm = {
    isInTransaction: false,
    objectForPrimaryKey: jest.fn( ( ) => ( {} ) ),
  };
  const payload = { uuid: "obs-1", quality_grade: "needs_id" };

  beforeEach( ( ) => stores.clear( ) );

  it( "skips a payload an earlier launch already wrote", ( ) => {
    const [toWrite, markWritten] = launch( )( [payload], realm );
    expect( toWrite ).toEqual( [payload] );
    markWritten( );

    expect( launch( )( [{ ...payload }], realm )[0] ).toEqual( [] );
  } );

  it( "takes no sounds and an empty list of them as the same", ( ) => {
    const withoutUnchanged = launch( );
    withoutUnchanged( [payload], realm )[1]( );
    const empty = { observation_sounds: [], ...payload };
    expect( withoutUnchanged( [empty], realm )[0] ).toEqual( [] );

    // Sounds that appear or go away are still written
    const withSound = { ...payload, observation_sounds: [{ uuid: "sound-1" }] };
    const [toWrite, markWritten] = withoutUnchanged( [withSound], realm );
    expect( toWrite ).toEqual( [withSound] );
    markWritten( );
    expect( withoutUnchanged( [empty], realm )[0] ).toEqual( [empty] );
  } );

  it( "still skips it after an update to a new build", ( ) => {
    launch( )( [payload], realm )[1]( );

    expect( launch( { commit: "def456" } )( [payload], realm )[0] ).toEqual( [] );
  } );

  it( "writes everything again once the code that saves observations changed", ( ) => {
    launch( )( [payload], realm )[1]( );

    expect( launch( { fingerprint: "models2" } )( [payload], realm )[0] ).toEqual( [payload] );
  } );
} );
