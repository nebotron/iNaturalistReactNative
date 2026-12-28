import * as Exify from "@lodev09/react-native-exify";
import { photoUploadPath } from "appConstants/paths";
import Observation from "realmModels/Observation";
import ObservationFieldValue from "realmModels/ObservationFieldValue";
import Photo from "realmModels/Photo";
import ProjectObservation from "realmModels/ProjectObservation";
import { getPreviouslyUploadedDevicePhotoUrisSet } from
  "sharedHelpers/duplicateUploadedDevicePhotos";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import useStore from "stores/useStore";
import factory from "tests/factory";
import * as uuid from "uuid";

describe( "Observation", ( ) => {
  describe( "mapObservationForUpload", ( ) => {
    // observed_on is set by the server, clients specify the date with observed_on_string
    it( "should not include observed_on", ( ) => {
      expect(
        Observation.mapObservationForUpload( { observed_on: "2020-01-01" } ).observed_on,
      ).toBeUndefined( );
    } );
  } );

  describe( "mapApiToRealm", ( ) => {
    it(
      "should assign user.prefers_community_taxa from user.preferences.prefers_community_taxa",
      ( ) => {
        const mockApiObservation = {
          user: {
            preferences: {
              prefers_community_taxa: false,
            },
          },
        };
        expect(
          Observation.mapApiToRealm( mockApiObservation ).user.prefers_community_taxa,
        ).toEqual( mockApiObservation.user.preferences.prefers_community_taxa );
      },
    );
    it( "should set _created_at to a date object without Realm", ( ) => {
      expect( Observation.mapApiToRealm( { } )._created_at ).toBeInstanceOf( Date );
    } );
    it( "should create observationSounds from observation_sounds", ( ) => {
      const remoteObservationSound = factory( "RemoteObservationSound" );
      const mappedObservation = Observation.mapApiToRealm( {
        observation_sounds: [remoteObservationSound],
      } );
      expect( mappedObservation.observationSounds[0].sound.file_url )
        .toEqual( remoteObservationSound.sound.file_url );
      expect( mappedObservation.observationSounds[0].uuid )
        .toEqual( remoteObservationSound.uuid );
    } );

    it( "should map project_observations to projectObservations with created_at metadata", ( ) => {
      const mockRemoteObservation = factory( "RemoteObservation", {
        project_observations: [factory( "RemoteProjectObservation" )],
      } );
      const mappedObservation = Observation.mapApiToRealm( mockRemoteObservation );
      expect( mappedObservation.projectObservations ).toHaveLength( 1 );
      expect( mappedObservation.projectObservations[0]._created_at ).toBeInstanceOf( Date );
    } );

    // The API never returns it, and the embedded photo list is replaced
    // wholesale on every sync, so without carrying it over an uploaded
    // observation loses the link to the photo in the device library the first
    // time it's downloaded again.
    it( "should keep the stored originalDevicePhotoUri the API doesn't return", ( ) => {
      const remoteObservationPhoto = factory( "RemoteObservationPhoto" );
      const realm = {
        objectForPrimaryKey: ( ) => ( {
          observationPhotos: [{
            uuid: remoteObservationPhoto.uuid,
            originalDevicePhotoUri: "ph://ABC/L0/001",
          }],
        } ),
      };
      const mappedObservation = Observation.mapApiToRealm( {
        uuid: "obs-uuid",
        observation_photos: [remoteObservationPhoto],
      }, realm );
      expect( mappedObservation.observationPhotos[0].originalDevicePhotoUri )
        .toEqual( "ph://ABC/L0/001" );
    } );

    it( "should keep the stored crop and brightness the API doesn't return", ( ) => {
      const remoteObservationPhoto = factory( "RemoteObservationPhoto" );
      const edit = {
        cropX: 0.1,
        cropY: 0.2,
        cropW: 0.5,
        cropH: 0.6,
        cropBrightness: 1.5,
        cropOriginalLocalFilePath: "photoUploads/original.jpg",
      };
      const realm = {
        objectForPrimaryKey: ( ) => ( {
          observationPhotos: [{ uuid: remoteObservationPhoto.uuid, photo: edit }],
        } ),
      };
      const mappedObservation = Observation.mapApiToRealm( {
        uuid: "obs-uuid",
        observation_photos: [remoteObservationPhoto],
      }, realm );
      expect( mappedObservation.observationPhotos[0].photo ).toMatchObject( edit );
    } );

    // A response cached before an edited photo uploaded still has the photo it
    // replaced
    describe( "for a photo replaced by an edit", ( ) => {
      const storeAndUpsert = ( storedId, remoteId ) => {
        const obsUuid = uuid.v4( );
        const syncedAt = new Date( Date.now( ) - 1000 );
        const stored = {
          id: storedId,
          url: `https://example.com/${storedId}/square.jpg`,
          localFilePath: "photoUploads/edited.jpg",
        };
        safeRealmWrite( global.realm, ( ) => {
          global.realm.create( "Observation", {
            uuid: obsUuid,
            _synced_at: syncedAt,
            _updated_at: new Date( 0 ),
            needs_sync: false,
            observationPhotos: [{
              uuid: "edited-photo",
              _synced_at: syncedAt,
              photo: { ...stored, _synced_at: syncedAt, _updated_at: new Date( 0 ) },
            }],
          } );
        }, "seed observation with an uploaded photo edit" );
        Observation.upsertRemoteObservations( [factory( "RemoteObservation", {
          uuid: obsUuid,
          taxon: null,
          observation_photos: [{
            uuid: "edited-photo",
            photo: { id: remoteId, url: `https://example.com/${remoteId}/square.jpg` },
          }],
        } )], global.realm );
        return global.realm.objectForPrimaryKey( "Observation", obsUuid )
          .observationPhotos[0].photo;
      };

      it( "should keep the uploaded edit over an out of date response", ( ) => {
        const photo = storeAndUpsert( 200, 100 );
        expect( photo.id ).toBe( 200 );
        expect( photo.url ).toBe( "https://example.com/200/square.jpg" );
        expect( photo.localFilePath ).toBe( "photoUploads/edited.jpg" );
      } );

      it( "should take a newer photo from the server", ( ) => {
        const photo = storeAndUpsert( 200, 300 );
        expect( photo.id ).toBe( 300 );
        expect( photo.url ).toBe( "https://example.com/300/square.jpg" );
      } );
    } );

    it( "should map ofvs to observationFieldValues with created_at metadata", ( ) => {
      const mockRemoteObservation = factory( "RemoteObservation", {
        ofvs: [factory( "RemoteObservationFieldValue" )],
      } );
      const mappedObservation = Observation.mapApiToRealm( mockRemoteObservation );
      expect( mappedObservation.observationFieldValues ).toHaveLength( 1 );
      expect( mappedObservation.observationFieldValues[0]._created_at ).toBeInstanceOf( Date );
    } );
  } );

  describe( "upsertRemoteObservations", ( ) => {
    it( "should persist observationFieldValues in Realm", ( ) => {
      const mockRemoteObservation = factory( "RemoteObservation", {
        ofvs: [factory( "RemoteObservationFieldValue" )],
      } );

      Observation.upsertRemoteObservations( [mockRemoteObservation], global.realm );

      const obs = global.realm.objectForPrimaryKey( "Observation", mockRemoteObservation.uuid );
      expect( obs.observationFieldValues ).toHaveLength( 1 );
      expect( obs.observationFieldValues[0].value ).toBe(
        mockRemoteObservation.ofvs[0].value,
      );
      expect( obs.observationFieldValues[0].obsFieldId ).toBe(
        mockRemoteObservation.ofvs[0].field_id,
      );
    } );

    it( "should persist projectObservations in Realm", ( ) => {
      const mockRemoteObservation = factory( "RemoteObservation", {
        project_observations: [factory( "RemoteProjectObservation" )],
      } );

      Observation.upsertRemoteObservations( [mockRemoteObservation], global.realm );

      const obs = global.realm.objectForPrimaryKey( "Observation", mockRemoteObservation.uuid );
      expect( obs.projectObservations ).toHaveLength( 1 );
      expect( obs.projectObservations[0].id ).toBe(
        mockRemoteObservation.project_observations[0].id,
      );
      expect( obs.projectObservations[0].projectId ).toBe(
        mockRemoteObservation.project_observations[0].project_id,
      );
    } );

    it( "should store the server's captive without setting the owner's captive_flag", ( ) => {
      const mockRemoteObservation = factory( "RemoteObservation", { captive: true } );
      Observation.upsertRemoteObservations( [mockRemoteObservation], global.realm );

      const obs = global.realm.objectForPrimaryKey( "Observation", mockRemoteObservation.uuid );
      expect( obs.captive ).toBe( true );
      expect( obs.captive_flag ).toBeNull( );
    } );

    it( "should keep captive from a detail fetch through a list fetch that omits it", ( ) => {
      const mockRemoteObservation = factory( "RemoteObservation", { captive: true } );
      Observation.upsertRemoteObservations( [mockRemoteObservation], global.realm );

      // Shaped like a MyObs list fetch, which doesn't request captive
      const { captive: _captive, ...listObservation } = mockRemoteObservation;
      Observation.upsertRemoteObservations( [listObservation], global.realm );

      const obs = global.realm.objectForPrimaryKey( "Observation", mockRemoteObservation.uuid );
      expect( obs.captive ).toBe( true );
    } );

    it( "should not wipe a stored taxon photo when the taxon has no default_photo", ( ) => {
      const taxonId = 47126;
      const photoUrl = "https://example.com/plantae/square.jpg";
      safeRealmWrite( global.realm, ( ) => {
        global.realm.create( "Taxon", {
          id: taxonId,
          name: "Plantae",
          default_photo: { id: 1, url: photoUrl },
        }, "modified" );
      }, "create Taxon for upsertRemoteObservations test" );

      // Shaped like a MyObs list fetch, which limits taxon fields and omits
      // default_photo
      const mockRemoteObservation = factory( "RemoteObservation", {
        taxon: {
          id: taxonId,
          name: "Plantae",
          preferred_common_name: "Plants",
          rank: "kingdom",
          rank_level: 70,
        },
      } );

      Observation.upsertRemoteObservations( [mockRemoteObservation], global.realm );

      const taxon = global.realm.objectForPrimaryKey( "Taxon", taxonId );
      expect( taxon.preferred_common_name ).toBe( "Plants" );
      expect( taxon.default_photo?.url ).toBe( photoUrl );
    } );
  } );

  describe( "needsSync", ( ) => {
    it.todo( "should need sync when a photo needs sync" );
    it.todo( "should need sync when a sound needs sync" );
    it( "should need sync when a project observation needs sync", ( ) => {
      const obsUuid = uuid.v4( );
      const syncDate = new Date( "2020-01-02" );
      safeRealmWrite( global.realm, ( ) => {
        global.realm.create( "Observation", {
          uuid: obsUuid,
          _synced_at: syncDate,
          _updated_at: syncDate,
          projectObservations: [ProjectObservation.new( 1 )],
        } );
      }, "create Observation with unsynced PO for needsSync test" );

      const obs = global.realm.objectForPrimaryKey( "Observation", obsUuid );
      expect( obs.needsSync( ) ).toBe( true );
    } );

    it( "should need sync when an observation field value needs sync", ( ) => {
      const obsUuid = uuid.v4( );
      const syncDate = new Date( "2020-01-02" );
      safeRealmWrite( global.realm, ( ) => {
        global.realm.create( "Observation", {
          uuid: obsUuid,
          _synced_at: syncDate,
          _updated_at: syncDate,
          observationFieldValues: [
            ObservationFieldValue.new( 5, "x" ),
          ],
        } );
      }, "create Observation with unsynced OFV for needsSync test" );

      const obs = global.realm.objectForPrimaryKey( "Observation", obsUuid );
      expect( obs.needsSync( ) ).toBe( true );
    } );
  } );

  describe( "filterUnsyncedObservations", ( ) => {
    it( "should include observations with unsynced project observations", ( ) => {
      const obsUuid = uuid.v4( );
      const syncDate = new Date( "2020-01-02" );
      safeRealmWrite( global.realm, ( ) => {
        global.realm.create( "Observation", {
          uuid: obsUuid,
          _synced_at: syncDate,
          _updated_at: syncDate,
          projectObservations: [ProjectObservation.new( 1 )],
        } );
      }, "create synced obs with unsynced PO" );

      const unsynced = Observation.filterUnsyncedObservations( global.realm );
      expect( unsynced.filtered( `uuid == "${obsUuid}"` ).length ).toBe( 1 );
    } );

    it( "should include observations with unsynced observation field values", ( ) => {
      const obsUuid = uuid.v4( );
      const syncDate = new Date( "2020-01-02" );
      safeRealmWrite( global.realm, ( ) => {
        global.realm.create( "Observation", {
          uuid: obsUuid,
          _synced_at: syncDate,
          _updated_at: syncDate,
          observationFieldValues: [
            ObservationFieldValue.new( 5, "x" ),
          ],
        } );
      }, "create synced obs with unsynced OFV" );

      const unsynced = Observation.filterUnsyncedObservations( global.realm );
      expect( unsynced.filtered( `uuid == "${obsUuid}"` ).length ).toBe( 1 );
    } );
  } );

  describe( "isUnsyncedObservation", ( ) => {
    it( "should return true for an unsynced observation", ( ) => {
      const obsUuid = uuid.v4( );
      safeRealmWrite( global.realm, ( ) => {
        global.realm.create( "Observation", {
          uuid: obsUuid,
          _synced_at: null,
        } );
      }, "create unsynced obs" );

      expect(
        Observation.isUnsyncedObservation( global.realm, { uuid: obsUuid } ),
      ).toBe( true );
    } );

    it( "should return false for a synced observation", ( ) => {
      const obsUuid = uuid.v4( );
      const updatedDate = new Date( "2020-01-01" );
      const syncDate = new Date( "2020-01-02" );
      safeRealmWrite( global.realm, ( ) => {
        global.realm.create( "Observation", {
          uuid: obsUuid,
          _synced_at: syncDate,
          _updated_at: updatedDate,
        } );
      }, "create synced obs" );

      expect(
        Observation.isUnsyncedObservation( global.realm, { uuid: obsUuid } ),
      ).toBe( false );
    } );
  } );

  describe( "saveLocalObservationsForUpload", ( ) => {
    const newObservation = ( ) => ( {
      uuid: uuid.v4( ),
      projectObservations: [],
      observationFieldValues: [],
      observationPhotos: [],
      observationSounds: [],
    } );
    const isSaved = ( { uuid: obsUuid } ) => !!global.realm
      .objectForPrimaryKey( "Observation", obsUuid );

    it( "saves several observations in one commit", async ( ) => {
      const observations = [newObservation( ), newObservation( ), newObservation( )];
      const commit = jest.spyOn( global.realm, "commitTransaction" );
      const results = await Observation.saveLocalObservationsForUpload(
        observations,
        global.realm,
      );
      expect( commit ).toHaveBeenCalledTimes( 1 );
      commit.mockRestore( );
      expect( results.map( ( { status } ) => status ) )
        .toEqual( ["fulfilled", "fulfilled", "fulfilled"] );
      expect( observations.every( isSaved ) ).toBe( true );
    } );

    it( "saves the others when one can't be saved", async ( ) => {
      const observations = [newObservation( ), newObservation( ), newObservation( )];
      observations[1].latitude = "not a number";
      const results = await Observation.saveLocalObservationsForUpload(
        observations,
        global.realm,
      );
      expect( results.map( ( { status } ) => status ) )
        .toEqual( ["fulfilled", "rejected", "fulfilled"] );
      expect( observations.map( isSaved ) ).toEqual( [true, false, true] );
    } );
  } );

  describe( "saveLocalObservationForUpload", ( ) => {
    it( "creates Realm tombstones from pending-removal POs", async ( ) => {
      const obsUuid = uuid.v4( );
      const syncedAt = new Date( "2020-01-02" );
      const poUuid = uuid.v4( ).toLowerCase( );

      const mockPO = factory( "LocalProjectObservation", {
        uuid: poUuid,
        _synced_at: syncedAt,
        _pendingRemoval: true,
      } );
      await Observation.saveLocalObservationForUpload( {
        uuid: obsUuid,
        projectObservations: [mockPO],
        observationFieldValues: [],
        observationPhotos: [],
        observationSounds: [],
      }, global.realm );

      const obs = global.realm.objectForPrimaryKey( "Observation", obsUuid );
      expect( obs.projectObservations ).toHaveLength( 1 );
      expect( obs.projectObservations[0]._pending_deletion ).toBe( true );
      expect( obs.projectObservations[0].uuid ).toBe( poUuid );
      expect( obs.projectObservations[0]._synced_at ).toEqual( syncedAt );
    } );

    it( "creates Realm tombstones from pending-removal OFVs", async ( ) => {
      const obsUuid = uuid.v4( );
      const syncedAt = new Date( "2020-01-02" );
      const ofvUuid = uuid.v4( ).toLowerCase( );

      const mockOFV = factory( "LocalObservationFieldValue", {
        uuid: ofvUuid,
        _synced_at: syncedAt,
        _pendingRemoval: true,
      } );
      await Observation.saveLocalObservationForUpload( {
        uuid: obsUuid,
        projectObservations: [],
        observationFieldValues: [mockOFV],
        observationPhotos: [],
        observationSounds: [],
      }, global.realm );

      const obs = global.realm.objectForPrimaryKey( "Observation", obsUuid );
      expect( obs.observationFieldValues ).toHaveLength( 1 );
      expect( obs.observationFieldValues[0]._pending_deletion ).toBe( true );
      expect( obs.observationFieldValues[0].uuid ).toBe( ofvUuid );
    } );

    it( "writes re-selected POs as active embeds without tombstones", async ( ) => {
      const obsUuid = uuid.v4( );
      const syncedAt = new Date( "2020-01-02" );
      const poUuid = uuid.v4( ).toLowerCase( );
      const poId = 4242;

      const mockPO = factory( "LocalProjectObservation", {
        uuid: poUuid,
        id: poId,
        _synced_at: syncedAt,
        _pending_deletion: true,
      } );

      safeRealmWrite( global.realm, ( ) => {
        global.realm.create( "Observation", {
          uuid: obsUuid,
          _synced_at: syncedAt,
          _updated_at: syncedAt,
          projectObservations: [mockPO],
        } );
      }, "seed tombstoned PO for re-select save test" );

      delete mockPO._pending_deletion;
      await Observation.saveLocalObservationForUpload( {
        uuid: obsUuid,
        projectObservations: [mockPO],
        observationFieldValues: [],
        observationPhotos: [],
        observationSounds: [],
      }, global.realm );

      const obs = global.realm.objectForPrimaryKey( "Observation", obsUuid );
      expect( obs.projectObservations[0]._pending_deletion ).toBeFalsy( );
      expect( obs.projectObservations[0].uuid ).toBe( poUuid );
      expect( obs.projectObservations[0].id ).toBe( poId );
      expect( obs.projectObservations[0]._synced_at ).toEqual( syncedAt );
    } );

    it( "leaves unchanged synced embed timestamps intact on re-edit", async ( ) => {
      const obsUuid = uuid.v4( );
      const syncedAt = new Date( "2020-01-02" );
      const poUuid = uuid.v4( ).toLowerCase( );
      const ofvUuid = uuid.v4( ).toLowerCase( );

      const mockPO = factory( "LocalProjectObservation", {
        uuid: poUuid,
        _synced_at: syncedAt,
      } );
      const mockOFV = factory( "LocalObservationFieldValue", {
        uuid: ofvUuid,
        _synced_at: syncedAt,
      } );
      const mockObs = factory( "LocalObservation", {
        uuid: obsUuid,
        projectObservations: [mockPO],
        observationFieldValues: [mockOFV],
        observationPhotos: [],
        observationSounds: [],
      } );

      safeRealmWrite( global.realm, ( ) => {
        global.realm.create( "Observation", mockObs );
      }, "seed synced PO/OFV for unchanged re-edit save test" );

      await Observation.saveLocalObservationForUpload( mockObs, global.realm );

      const obs = global.realm.objectForPrimaryKey( "Observation", obsUuid );
      expect( obs.projectObservations[0]._synced_at ).toEqual( syncedAt );
      expect( obs.observationFieldValues[0]._synced_at ).toEqual( syncedAt );
    } );

    it( "saves an edited photo's new file to the same observation photo", async ( ) => {
      const obsUuid = uuid.v4( );
      const obsPhotoUuid = uuid.v4( );
      const originalPath = `${photoUploadPath}/original.jpg`;
      const editedPath = `${photoUploadPath}/edited.jpg`;
      safeRealmWrite( global.realm, ( ) => {
        global.realm.create( "Observation", {
          uuid: obsUuid,
          observationPhotos: [{
            uuid: obsPhotoUuid,
            position: 0,
            photo: { localFilePath: originalPath },
          }],
        } );
      }, "seed unsynced obs with a local photo for photo edit save test" );

      const { prepareObsEdit, replacePhotoInObservation } = useStore.getState( );
      prepareObsEdit( global.realm.objectForPrimaryKey( "Observation", obsUuid ) );
      replacePhotoInObservation( Photo.getLocalPhotoUri( originalPath ), editedPath );
      await Observation.saveLocalObservationForUpload(
        useStore.getState( ).currentObservation,
        global.realm,
      );

      const obs = global.realm.objectForPrimaryKey( "Observation", obsUuid );
      expect( obs.observationPhotos ).toHaveLength( 1 );
      expect( obs.observationPhotos[0].uuid ).toBe( obsPhotoUuid );
      expect( obs.observationPhotos[0].photo.localFilePath ).toBe( editedPath );
      expect( obs.observationPhotos[0].needsSync( ) ).toBe( true );
    } );

    describe( "with synced photos", ( ) => {
      const updatedAt = new Date( "2020-01-01" );
      const syncedAt = new Date( "2020-01-02" );

      const seedSyncedObsWithPhotos = ( photoOverrides = [] ) => {
        const obsUuid = uuid.v4( );
        safeRealmWrite( global.realm, ( ) => {
          global.realm.create( "Observation", {
            uuid: obsUuid,
            captive_flag: false,
            _updated_at: updatedAt,
            _synced_at: syncedAt,
            observationPhotos: [0, 1, 2].map( position => ( {
              uuid: uuid.v4( ),
              position,
              _updated_at: updatedAt,
              _synced_at: syncedAt,
              photo: { id: position + 1, url: `https://example.org/${position}.jpg` },
              ...photoOverrides[position],
            } ) ),
          } );
        }, "seed synced obs with photos for save test" );
        return global.realm.objectForPrimaryKey( "Observation", obsUuid ).toJSON( );
      };

      const savedPhotos = async obs => {
        const saved = await Observation.saveLocalObservationForUpload( obs, global.realm );
        return saved.observationPhotos;
      };

      it( "does not mark photos for sync on an unrelated edit", async ( ) => {
        const obs = seedSyncedObsWithPhotos( );

        const photos = await savedPhotos( { ...obs, captive_flag: true } );

        expect( photos.map( op => op.needsSync( ) ) ).toEqual( [false, false, false] );
        expect( global.realm.objectForPrimaryKey( "Observation", obs.uuid ).needsSync( ) )
          .toBe( true );
      } );

      // Web-added photos have no position on the server, so a photo that keeps
      // its place still needs its position sent
      it( "marks every photo for sync when any photo moves", async ( ) => {
        const obs = seedSyncedObsWithPhotos( );
        const reordered = obs.observationPhotos.map( op => ( {
          ...op,
          position: 2 - op.position,
        } ) );

        const photos = await savedPhotos( { ...obs, observationPhotos: reordered } );

        expect( photos.map( op => op.needsSync( ) ) ).toEqual( [true, true, true] );
      } );

      it( "marks every photo for sync when a photo is added", async ( ) => {
        const obs = seedSyncedObsWithPhotos( );
        const newPhoto = {
          _created_at: new Date( ),
          _updated_at: new Date( ),
          uuid: uuid.v4( ),
          position: 3,
          photo: { localFilePath: "new.jpg" },
        };

        const photos = await savedPhotos( {
          ...obs,
          observationPhotos: [...obs.observationPhotos, newPhoto],
        } );

        expect( photos.map( op => op.needsSync( ) ) ).toEqual( [true, true, true, true] );
        expect( photos.map( op => op.wasSynced( ) ) ).toEqual( [true, true, true, false] );
      } );

      it( "keeps a photo change from an earlier save pending", async ( ) => {
        const obs = seedSyncedObsWithPhotos( [
          undefined,
          { _updated_at: new Date( "2020-01-03" ) },
        ] );

        const photos = await savedPhotos( { ...obs, captive_flag: true } );

        expect( photos.map( op => op.needsSync( ) ) ).toEqual( [false, true, false] );
      } );
    } );

    it( "should index the device photos it was imported from", async ( ) => {
      const obsUuid = uuid.v4( );
      const devicePhotoUri = `ph://${uuid.v4( )}`;

      await Observation.saveLocalObservationForUpload( {
        uuid: obsUuid,
        observationPhotos: [{
          uuid: uuid.v4( ),
          position: 0,
          originalDevicePhotoUri: devicePhotoUri,
          photo: { uuid: uuid.v4( ), url: "file:///local.jpg" },
        }],
      }, global.realm );

      const indexed = global.realm.objects( "UploadedDevicePhotoUri" )
        .filtered( "uri == $0", devicePhotoUri );
      expect( indexed.length ).toBe( 1 );
    } );
  } );

  describe( "createObservationFromGalleryPhotos", ( ) => {
    const galleryPhoto = timestamp => ( {
      image: { uri: "file:///photo.jpg", timestamp },
    } );

    beforeEach( ( ) => {
      Exify.read.mockResolvedValue( undefined );
    } );

    it( "should use the photo's timestamp when it has no EXIF date", async ( ) => {
      const obs = await Observation.createObservationFromGalleryPhotos( [
        galleryPhoto( "1754467200" ),
      ] );
      // observed_on_string has no timezone, so it parses back as local time
      expect( new Date( obs.observed_on_string ).getTime( ) ).toEqual( 1754467200 * 1000 );
    } );

    it( "should treat a milliseconds timestamp as milliseconds", async ( ) => {
      const obs = await Observation.createObservationFromGalleryPhotos( [
        galleryPhoto( 1754467200000 ),
      ] );
      expect( new Date( obs.observed_on_string ).getTime( ) ).toEqual( 1754467200 * 1000 );
    } );

    it( "should prefer the EXIF date over the photo's timestamp", async ( ) => {
      Exify.read.mockResolvedValue( { DateTimeOriginal: "2018:03:07 08:19:49" } );
      const obs = await Observation.createObservationFromGalleryPhotos( [
        galleryPhoto( "1754467200" ),
      ] );
      expect( obs.observed_on_string ).toEqual( "2018-03-07T08:19:49" );
    } );

    it( "should leave the date unset when there is no EXIF date or timestamp", async ( ) => {
      const obs = await Observation.createObservationFromGalleryPhotos( [
        galleryPhoto( undefined ),
      ] );
      expect( obs.observed_on_string ).toBeFalsy( );
    } );

    // A camera with no GPS writes no GPS tags, and a location set by hand in
    // the Photos app is recorded against the asset, never written back into the
    // file we import.
    it( "should use the device asset's location when the photo has no GPS EXIF", async ( ) => {
      const obs = await Observation.createObservationFromGalleryPhotos( [{
        image: {
          uri: "file:///photo.jpg",
          timestamp: "1754467200",
          deviceLocation: { latitude: 38.07, longitude: -122.85 },
        },
      }] );
      expect( obs.latitude ).toEqual( 38.07 );
      expect( obs.longitude ).toEqual( -122.85 );
    } );

    it( "should prefer the device asset's location over the photo's GPS EXIF", async ( ) => {
      Exify.read.mockResolvedValue( {
        GPSLatitude: 1,
        GPSLongitude: 2,
        GPSHPositioningError: 5,
      } );
      const obs = await Observation.createObservationFromGalleryPhotos( [{
        image: {
          uri: "file:///photo.jpg",
          deviceLocation: { latitude: 38.07, longitude: -122.85 },
        },
      }] );
      expect( obs.latitude ).toEqual( 38.07 );
      expect( obs.longitude ).toEqual( -122.85 );
      // The camera's accuracy described the point the user moved away from
      expect( obs.positional_accuracy ).toBeUndefined( );
    } );

    it( "should keep the EXIF accuracy when the device location matches", async ( ) => {
      Exify.read.mockResolvedValue( {
        GPSLatitude: 38.07,
        GPSLongitude: 122.85,
        GPSLongitudeRef: "W",
        GPSHPositioningError: 5,
      } );
      const obs = await Observation.createObservationFromGalleryPhotos( [{
        image: {
          uri: "file:///photo.jpg",
          deviceLocation: { latitude: 38.07, longitude: -122.85 },
        },
      }] );
      expect( obs.positional_accuracy ).toEqual( 5 );
    } );

    it( "should throw rather than import a photo whose metadata cannot be read", async ( ) => {
      Exify.read.mockRejectedValue( new Error( "Invalid URI" ) );
      await expect(
        Observation.createObservationFromGalleryPhotos( [galleryPhoto( "1754467200" )] ),
      ).rejects.toThrow( );
    } );
  } );

  describe( "deleteLocalObservation", ( ) => {
    it( "should keep hiding the device photos it was imported from", async ( ) => {
      const obsUuid = uuid.v4( );
      const devicePhotoUri = `ph://${uuid.v4( )}`;
      await Observation.saveLocalObservationForUpload( {
        uuid: obsUuid,
        observationPhotos: [{
          uuid: uuid.v4( ),
          position: 0,
          originalDevicePhotoUri: devicePhotoUri,
          photo: { uuid: uuid.v4( ), url: "file:///local.jpg" },
        }],
      }, global.realm );

      Observation.deleteLocalObservation( global.realm, obsUuid );

      expect( global.realm.objectForPrimaryKey( "Observation", obsUuid ) ).toBeNull( );
      expect(
        getPreviouslyUploadedDevicePhotoUrisSet( global.realm ).has( devicePhotoUri ),
      ).toBe( true );
    } );
  } );
} );
