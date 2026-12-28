import {
  forgetUploadedDevicePhotoUris,
  getDevicePhotoUrisFromObservation,
  getPreviouslyUploadedDevicePhotoUrisSet,
  markDuplicatePhotosFromLibrary,
  recordUploadedDevicePhotoUris,
} from "sharedHelpers/duplicateUploadedDevicePhotos";

jest.mock( "sharedHelpers/getOriginalDevicePhotoUri", ( ) => ( {
  getGalleryAssetDevicePhotoUri: jest.fn( asset => asset.originalPath || asset.uri ),
  getOriginalDevicePhotoUri: jest.fn( asset => asset.originalPath || asset.uri ),
  normalizeDevicePhotoUri: jest.fn( uri => uri ),
} ) );

describe( "duplicateUploadedDevicePhotos", ( ) => {
  describe( "getDevicePhotoUrisFromObservation", ( ) => {
    it( "returns original device photo URIs from observation photos", ( ) => {
      expect( getDevicePhotoUrisFromObservation( {
        observationPhotos: [
          { originalDevicePhotoUri: "ph://ABC" },
          { originalDevicePhotoUri: undefined },
          { originalDevicePhotoUri: "ph://DEF" },
        ],
      } ) ).toEqual( ["ph://ABC", "ph://DEF"] );
    } );
  } );

  describe( "getPreviouslyUploadedDevicePhotoUrisSet", ( ) => {
    it( "collects device photo URIs from uploaded observations", ( ) => {
      const realm = {
        objects: jest.fn( modelName => {
          if ( modelName === "UploadedDevicePhotoUri" ) {
            return [];
          }
          return {
            filtered: jest.fn( ).mockReturnValue( [
              {
                uuid: "uploaded-1",
                observationPhotos: [
                  { originalDevicePhotoUri: "ph://UPLOADED-1" },
                ],
              },
              {
                uuid: "uploaded-2",
                observationPhotos: [
                  { originalDevicePhotoUri: "ph://UPLOADED-2" },
                ],
              },
            ] ),
          };
        } ),
      };

      expect(
        getPreviouslyUploadedDevicePhotoUrisSet( realm ),
      ).toEqual( new Set( ["ph://UPLOADED-1", "ph://UPLOADED-2"] ) );
    } );

    it( "includes URIs stored in the uploaded device photo index", ( ) => {
      const realm = {
        objects: jest.fn( modelName => {
          if ( modelName === "UploadedDevicePhotoUri" ) {
            return [{ uri: "ph://INDEXED-PHOTO" }];
          }
          return {
            filtered: jest.fn( ).mockReturnValue( [] ),
          };
        } ),
      };

      expect(
        getPreviouslyUploadedDevicePhotoUrisSet( realm ),
      ).toEqual( new Set( ["ph://INDEXED-PHOTO"] ) );
    } );
  } );

  describe( "markDuplicatePhotosFromLibrary", ( ) => {
    it( "marks photos that match previously uploaded device URIs", ( ) => {
      const realm = {
        objects: jest.fn( modelName => {
          if ( modelName === "UploadedDevicePhotoUri" ) {
            return [{ uri: "ph://ALREADY-UPLOADED" }];
          }
          return {
            filtered: jest.fn( ).mockReturnValue( [] ),
          };
        } ),
      };

      expect(
        markDuplicatePhotosFromLibrary( realm, [
          { image: { uri: "file:///moved-1.jpg" } },
          { image: { uri: "file:///moved-2.jpg" } },
        ], [
          { originalPath: "ph://ALREADY-UPLOADED" },
          { originalPath: "ph://NEW-PHOTO" },
        ] ),
      ).toEqual( [
        {
          image: { uri: "file:///moved-1.jpg" },
          isDuplicateUpload: true,
          originalDevicePhotoUri: "ph://ALREADY-UPLOADED",
        },
        {
          image: { uri: "file:///moved-2.jpg" },
          isDuplicateUpload: false,
          originalDevicePhotoUri: "ph://NEW-PHOTO",
        },
      ] );
    } );
  } );

  describe( "recordUploadedDevicePhotoUris", ( ) => {
    it( "persists normalized device photo URIs in Realm", ( ) => {
      const create = jest.fn( );
      const realm = {
        isInTransaction: false,
        beginTransaction: jest.fn( ),
        commitTransaction: jest.fn( ),
        cancelTransaction: jest.fn( ),
        create,
        objectForPrimaryKey: jest.fn( ( ) => null ),
      };

      recordUploadedDevicePhotoUris( realm, ["ph://UPLOADED-PHOTO"] );

      expect( create ).toHaveBeenCalledWith(
        "UploadedDevicePhotoUri",
        expect.objectContaining( { uri: "ph://UPLOADED-PHOTO" } ),
        "modified",
      );
    } );

    it( "leaves already indexed URIs alone, without opening a transaction", ( ) => {
      const create = jest.fn( );
      const realm = {
        isInTransaction: false,
        beginTransaction: jest.fn( ),
        commitTransaction: jest.fn( ),
        cancelTransaction: jest.fn( ),
        create,
        objectForPrimaryKey: jest.fn( ( ) => ( { uri: "ph://INDEXED" } ) ),
      };

      recordUploadedDevicePhotoUris( realm, ["ph://INDEXED", "ph://INDEXED"] );

      expect( create ).not.toHaveBeenCalled( );
      expect( realm.beginTransaction ).not.toHaveBeenCalled( );
    } );

    it( "creates only the URIs that are missing, once each", ( ) => {
      const create = jest.fn( );
      const realm = {
        isInTransaction: false,
        beginTransaction: jest.fn( ),
        commitTransaction: jest.fn( ),
        cancelTransaction: jest.fn( ),
        create,
        objectForPrimaryKey: jest.fn( ( _model, uri ) => ( uri === "ph://OLD"
          ? { uri }
          : null ) ),
      };

      recordUploadedDevicePhotoUris( realm, ["ph://OLD", "ph://NEW", "ph://NEW"] );

      expect( create ).toHaveBeenCalledTimes( 1 );
      expect( create ).toHaveBeenCalledWith(
        "UploadedDevicePhotoUri",
        expect.objectContaining( { uri: "ph://NEW" } ),
        "modified",
      );
    } );
  } );

  describe( "getPreviouslyUploadedDevicePhotoUrisSet caching", ( ) => {
    const noChanges = { insertions: [], newModifications: [], deletions: [] };
    const listenableRealm = ( ) => {
      const listeners = { Observation: [], UploadedDevicePhotoUri: [] };
      const observations = [];
      // How many times every saved observation was read
      const walks = { count: 0 };
      const results = ( modelName, items ) => Object.assign( items, {
        addListener: jest.fn( listener => listeners[modelName].push( listener ) ),
        removeListener: jest.fn( ),
        filtered: jest.fn( ( ) => {
          walks.count += 1;
          return observations;
        } ),
      } );
      const indexed = results( "UploadedDevicePhotoUri", [] );
      // Like a Realm object, once deleted it reports itself invalid and throws
      // when anything else is read
      const addObservation = ( uuid, uris ) => {
        const observation = {
          uuid,
          deleted: false,
          observationPhotos: uris.map( uri => ( { originalDevicePhotoUri: uri } ) ),
          isValid: ( ) => !observation.deleted,
        };
        observations.push( observation );
        return observation;
      };
      const deleteObservation = index => {
        const [observation] = observations.splice( index, 1 );
        observation.deleted = true;
        ["uuid", "observationPhotos"].forEach( key => {
          Object.defineProperty( observation, key, {
            get: ( ) => {
              throw new Error( "Accessing object which has been invalidated or deleted" );
            },
          } );
        } );
      };
      addObservation( "obs-1", ["ph://OBS-1"] );
      const realm = {
        isClosed: false,
        isInTransaction: false,
        objects: jest.fn( modelName => ( modelName === "UploadedDevicePhotoUri"
          ? indexed
          : results( "Observation", observations ) ) ),
        objectForPrimaryKey: jest.fn( ( _model, uri ) => indexed.find( row => row.uri === uri ) ),
        beginTransaction: jest.fn( ),
        commitTransaction: jest.fn( ),
        cancelTransaction: jest.fn( ),
        create: jest.fn( ( _model, { uri } ) => indexed.push( { uri } ) ),
        delete: jest.fn( row => indexed.splice( indexed.indexOf( row ), 1 ) ),
      };
      // What Realm hands a listener: the collection as it is now, and which
      // of its indexes changed
      const notify = ( modelName, changes ) => listeners[modelName].forEach(
        listener => listener(
          modelName === "UploadedDevicePhotoUri"
            ? indexed
            : observations,
          { ...noChanges, ...changes },
        ),
      );
      return {
        realm, observations, indexed, walks, notify, addObservation, deleteObservation,
      };
    };

    it( "walks the observations once until Realm reports a change", ( ) => {
      const { realm, notify, addObservation } = listenableRealm( );
      expect( getPreviouslyUploadedDevicePhotoUrisSet( realm ) )
        .toEqual( new Set( ["ph://OBS-1"] ) );

      addObservation( "obs-2", ["ph://OBS-2"] );
      expect( getPreviouslyUploadedDevicePhotoUrisSet( realm ) )
        .toEqual( new Set( ["ph://OBS-1"] ) );

      notify( "Observation", { insertions: [1] } );
      expect( getPreviouslyUploadedDevicePhotoUrisSet( realm ) )
        .toEqual( new Set( ["ph://OBS-1", "ph://OBS-2"] ) );
    } );

    // An import saves its observations in the background, and the picker is
    // often opened again before it finishes
    it( "adds new observations' photos without walking every observation again", ( ) => {
      const {
        realm, walks, notify, addObservation,
      } = listenableRealm( );
      getPreviouslyUploadedDevicePhotoUrisSet( realm );
      expect( walks.count ).toBe( 1 );

      addObservation( "obs-2", ["ph://OBS-2"] );
      notify( "Observation", { insertions: [1] } );

      expect( getPreviouslyUploadedDevicePhotoUrisSet( realm ) )
        .toEqual( new Set( ["ph://OBS-1", "ph://OBS-2"] ) );
      expect( walks.count ).toBe( 1 );
    } );

    it( "drops a deleted observation's photos without walking again", ( ) => {
      const {
        realm, walks, notify, deleteObservation,
      } = listenableRealm( );
      getPreviouslyUploadedDevicePhotoUrisSet( realm );

      deleteObservation( 0 );
      notify( "Observation", { deletions: [0] } );

      expect( getPreviouslyUploadedDevicePhotoUrisSet( realm ) ).toEqual( new Set( ) );
      expect( walks.count ).toBe( 1 );
    } );

    // Every Group Photos save edits the observations it just created
    it( "follows an observation's changed photos without walking again", ( ) => {
      const {
        realm, observations, walks, notify,
      } = listenableRealm( );
      getPreviouslyUploadedDevicePhotoUrisSet( realm );

      observations[0].observationPhotos = [{ originalDevicePhotoUri: "ph://OTHER" }];
      notify( "Observation", { newModifications: [0] } );

      expect( getPreviouslyUploadedDevicePhotoUrisSet( realm ) )
        .toEqual( new Set( ["ph://OTHER"] ) );
      expect( walks.count ).toBe( 1 );
    } );

    it( "keeps a photo two observations hold until neither does", ( ) => {
      const {
        realm, notify, addObservation, deleteObservation,
      } = listenableRealm( );
      addObservation( "obs-2", ["ph://OBS-1"] );
      getPreviouslyUploadedDevicePhotoUrisSet( realm );

      deleteObservation( 0 );
      notify( "Observation", { deletions: [0] } );
      expect( getPreviouslyUploadedDevicePhotoUrisSet( realm ) ).toContain( "ph://OBS-1" );

      deleteObservation( 0 );
      notify( "Observation", { deletions: [0] } );
      expect( getPreviouslyUploadedDevicePhotoUrisSet( realm ) ).not.toContain( "ph://OBS-1" );
    } );

    // Realm can report a change the set already holds, after a walk that
    // read the collection between the write and its notification
    it( "counts a change reported twice only once", ( ) => {
      const {
        realm, notify, addObservation, deleteObservation,
      } = listenableRealm( );
      getPreviouslyUploadedDevicePhotoUrisSet( realm );

      addObservation( "obs-2", ["ph://OBS-2"] );
      notify( "Observation", { insertions: [1] } );
      notify( "Observation", { newModifications: [1] } );
      deleteObservation( 1 );
      notify( "Observation", { deletions: [1] } );

      expect( getPreviouslyUploadedDevicePhotoUrisSet( realm ) )
        .toEqual( new Set( ["ph://OBS-1"] ) );
    } );

    it( "takes forgotten index rows out straight away", ( ) => {
      const { realm, walks, notify } = listenableRealm( );
      recordUploadedDevicePhotoUris( realm, ["ph://NEVER-IMPORTED"] );
      getPreviouslyUploadedDevicePhotoUrisSet( realm );

      forgetUploadedDevicePhotoUris( realm, ["ph://NEVER-IMPORTED"] );
      expect( getPreviouslyUploadedDevicePhotoUrisSet( realm ) )
        .not.toContain( "ph://NEVER-IMPORTED" );

      notify( "UploadedDevicePhotoUri", { deletions: [0] } );
      expect( getPreviouslyUploadedDevicePhotoUrisSet( realm ) )
        .toEqual( new Set( ["ph://OBS-1"] ) );
      expect( walks.count ).toBe( 1 );
    } );

    it( "adds rows another writer put in the index", ( ) => {
      const {
        realm, indexed, walks, notify,
      } = listenableRealm( );
      getPreviouslyUploadedDevicePhotoUrisSet( realm );

      indexed.push( { uri: "ph://FROM-UPLOAD" } );
      notify( "UploadedDevicePhotoUri", { insertions: [0] } );

      expect( getPreviouslyUploadedDevicePhotoUrisSet( realm ) ).toContain( "ph://FROM-UPLOAD" );
      expect( walks.count ).toBe( 1 );
    } );

    it( "sees URIs recorded in the index straight away", ( ) => {
      const { realm } = listenableRealm( );
      getPreviouslyUploadedDevicePhotoUrisSet( realm );

      recordUploadedDevicePhotoUris( realm, ["ph://JUST-SAVED"] );

      expect( getPreviouslyUploadedDevicePhotoUrisSet( realm ) ).toContain( "ph://JUST-SAVED" );
    } );

    it( "hands out a copy that callers can change", ( ) => {
      const { realm } = listenableRealm( );
      getPreviouslyUploadedDevicePhotoUrisSet( realm ).add( "ph://MINE" );

      expect( getPreviouslyUploadedDevicePhotoUrisSet( realm ) ).not.toContain( "ph://MINE" );
    } );
  } );
} );
