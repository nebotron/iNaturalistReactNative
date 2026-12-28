import { exists } from "@dr.pogodin/react-native-fs";
import { createOrUpdateEvidence } from "api/observations";
import inatjs from "inaturalistjs";
import Photo from "realmModels/Photo";
import prepareMediaForUpload from "uploaders/dataTransformation/prepareMediaForUpload";
import { attachMediaToObservation, uploadObservationMedia } from "uploaders/mediaUploader";
import { trackEvidenceUpload } from "uploaders/utils/progressTracker";
import markRecordUploaded from "uploaders/utils/realmSync";

jest.mock( "api/observations" );
jest.mock( "inaturalistjs" );
jest.mock( "uploaders/dataTransformation/prepareMediaForUpload" );
jest.mock( "uploaders/utils/realmSync" );
jest.mock( "uploaders/utils/progressTracker" );

const mockedCreateOrUpdateEvidence = jest.mocked( createOrUpdateEvidence );
const mockedPrepareMediaForUpload = jest.mocked( prepareMediaForUpload );
const mockedTrackEvidenceUpload = jest.mocked( trackEvidenceUpload );
const mockedMarkRecordUploaded = jest.mocked( markRecordUploaded );

describe( "mediaUploader", () => {
  beforeEach( () => {
    jest.resetAllMocks();

    const mockProgress = {
      attached: jest.fn(),
      uploaded: jest.fn(),
    };
    mockedTrackEvidenceUpload.mockReturnValue( mockProgress );
    mockedCreateOrUpdateEvidence.mockResolvedValue( { id: 123 } );
    mockedPrepareMediaForUpload.mockImplementation( ( evidence, type, action, observationId ) => ( {
      id: evidence.uuid,
      type,
      action,
      observation_id: observationId,
      file_url: evidence.url,
    } ) );
  } );

  describe( "uploadObservationMedia", () => {
    it( "should upload photos and sounds in parallel", async () => {
      const observation = {
        uuid: "obs-uuid-123",
        observationPhotos: [
          {
            wasSynced: () => false,
            photo: {
              uuid: "photo-uuid-1", url: "photo1.jpg", localFilePath: "photoUploads/photo1.jpg",
            },
          },
        ],
        observationSounds: [
          {
            wasSynced: () => false,
            uuid: "sound-uuid-1",
            sound: { file_url: "file://soundUploads/sound1.mp3" },
          },
        ],
      };
      const options = { api_token: "test-token" };
      const realm = {};

      const result = await uploadObservationMedia( observation, options, realm );

      expect( createOrUpdateEvidence ).toHaveBeenCalledTimes( 2 );
      expect( result ).toEqual( {
        unsyncedObservationPhotos: observation.observationPhotos,
        modifiedObservationPhotos: [],
        modifiedPhotosNeedingReupload: [],
        unsyncedObservationSounds: observation.observationSounds,
      } );
    } );

    it( "drops never-uploaded photos whose file is gone instead of uploading them", async () => {
      jest.mocked( exists ).mockImplementation( async path => !path.includes( "deleted" ) );
      const keptObsPhoto = {
        uuid: "kept",
        wasSynced: () => false,
        photo: { uuid: "photo-kept", localFilePath: "photoUploads/kept.jpg" },
      };
      const deletedObsPhoto = {
        uuid: "deleted",
        wasSynced: () => false,
        photo: { uuid: "photo-deleted", localFilePath: "photoUploads/deleted.jpg" },
      };
      const uploadedObsPhoto = {
        uuid: "uploaded",
        wasSynced: () => false,
        photo: { id: 7, uuid: "photo-uploaded", localFilePath: "photoUploads/deleted-too.jpg" },
      };
      const observation = {
        uuid: "obs-uuid-missing",
        observationPhotos: [keptObsPhoto, deletedObsPhoto, uploadedObsPhoto],
      };
      const realm = {
        write: jest.fn( cb => cb( ) ),
        delete: jest.fn( obsPhoto => {
          observation.observationPhotos = observation.observationPhotos
            .filter( op => op !== obsPhoto );
        } ),
      };

      await uploadObservationMedia( observation, { api_token: "t" }, realm );

      // The already-uploaded photo only needs attaching, which needs no file.
      expect( realm.delete ).toHaveBeenCalledTimes( 1 );
      expect( realm.delete ).toHaveBeenCalledWith( deletedObsPhoto );
      expect( observation.observationPhotos ).toEqual( [keptObsPhoto, uploadedObsPhoto] );
      const uploadedUuids = mockedPrepareMediaForUpload.mock.calls.map( call => call[0].uuid );
      expect( uploadedUuids ).not.toContain( "photo-deleted" );
      expect( uploadedUuids ).toContain( "photo-kept" );
    } );

    it( "only sends what an interrupted attempt hadn't already uploaded", async () => {
      jest.mocked( exists ).mockResolvedValue( true );
      const minutesAgo = minutes => new Date( Date.now( ) - minutes * 60_000 );
      const obsPhoto = ( uuid, photo ) => ( {
        uuid: `op-${uuid}`,
        wasSynced: () => false,
        photo: { uuid, localFilePath: `photoUploads/${uuid}.jpg`, ...photo },
      } );
      const observation = {
        uuid: "obs-uuid-resumed",
        observationPhotos: [
          obsPhoto( "never-sent", {} ),
          obsPhoto( "sent", { id: 1, _synced_at: minutesAgo( 5 ), _updated_at: minutesAgo( 9 ) } ),
          obsPhoto( "edited-since", {
            id: 2, _synced_at: minutesAgo( 5 ), _updated_at: minutesAgo( 1 ),
          } ),
          obsPhoto( "sent-long-ago", { id: 3, _synced_at: minutesAgo( 60 * 48 ) } ),
        ],
        observationSounds: [{
          uuid: "os-sent",
          wasSynced: () => false,
          sound: {
            uuid: "sound-sent",
            id: 4,
            _synced_at: minutesAgo( 5 ),
            file_url: "file://soundUploads/sent.mp3",
          },
        }],
      };

      const result = await uploadObservationMedia( observation, { api_token: "t" }, {} );

      expect( mockedPrepareMediaForUpload.mock.calls.map( call => call[0].uuid ) )
        .toEqual( ["never-sent", "edited-since", "sent-long-ago"] );
      // All of them still get attached
      expect( result.unsyncedObservationPhotos ).toEqual( observation.observationPhotos );
      expect( result.unsyncedObservationSounds ).toEqual( observation.observationSounds );
      expect( mockedTrackEvidenceUpload.mock.results[0].value.uploaded )
        .toHaveBeenCalledTimes( 5 );
    } );

    it( "should handle empty media arrays", async () => {
      const observation = {
        uuid: "obs-uuid-123",
        observationPhotos: [],
        observationSounds: [],
      };
      const options = { api_token: "test-token" };
      const realm = {};

      const result = await uploadObservationMedia( observation, options, realm );

      expect( createOrUpdateEvidence ).not.toHaveBeenCalled();
      expect( result ).toEqual( {
        unsyncedObservationPhotos: [],
        modifiedObservationPhotos: [],
        modifiedPhotosNeedingReupload: [],
        unsyncedObservationSounds: [],
      } );
    } );

    it( "seeds the image cache before marking an uploaded photo synced", async () => {
      const calls = [];
      const seedSpy = jest.spyOn( Photo, "seedImageCache" )
        .mockImplementation( async ( ) => { calls.push( "seed" ); } );
      mockedMarkRecordUploaded.mockImplementation( ( ) => { calls.push( "mark" ); } );
      mockedCreateOrUpdateEvidence.mockResolvedValue( {
        results: [{ id: 7, url: "https://example.org/photos/7/square.jpg" }],
      } );
      const observation = {
        uuid: "obs-uuid-123",
        observationPhotos: [
          {
            wasSynced: () => false,
            photo: { uuid: "photo-uuid-1", localFilePath: "photoUploads/photo1.jpg" },
          },
        ],
        observationSounds: [],
      };

      await uploadObservationMedia( observation, { api_token: "test-token" }, {} );

      expect( seedSpy ).toHaveBeenCalledWith(
        "https://example.org/photos/7/square.jpg",
        "photoUploads/photo1.jpg",
      );
      expect( calls ).toEqual( ["seed", "mark"] );
      seedSpy.mockRestore( );
    } );

    it( "should handle photos that need updates", async () => {
      const observation = {
        uuid: "obs-uuid-123",
        observationPhotos: [
          {
            wasSynced: () => true,
            needsSync: () => true,
            photo: {
              uuid: "photo-uuid-1",
              url: "photo1.jpg",
              localFilePath: "file:///tmp/photoUploads/cropped.jpg",
              _synced_at: new Date( "2024-01-01T12:00:00Z" ),
              _updated_at: new Date( "2024-01-02T12:00:00Z" ),
            },
          },
        ],
        observationSounds: [],
      };
      const options = { api_token: "test-token" };
      const realm = {};

      const result = await uploadObservationMedia( observation, options, realm );

      expect( createOrUpdateEvidence ).toHaveBeenCalledTimes( 1 );
      expect( result.modifiedObservationPhotos.length ).toBe( 1 );
      expect( result.modifiedPhotosNeedingReupload.length ).toBe( 1 );
    } );

    it( "should handle missing photo objects gracefully", async () => {
      const observation = {
        uuid: "obs-uuid-123",
        observationPhotos: [
          {
            wasSynced: () => false,
            get photo() {
              throw new Error( "No object with key photo-uuid-missing" );
            },
          },
          {
            wasSynced: () => false,
            photo: {
              uuid: "photo-uuid-1", url: "photo1.jpg", localFilePath: "photoUploads/photo1.jpg",
            },
          },
        ],
        observationSounds: [],
      };
      const options = { api_token: "test-token" };
      const realm = {};

      const result = await uploadObservationMedia( observation, options, realm );

      expect( createOrUpdateEvidence ).toHaveBeenCalledTimes( 1 );
      expect( result.unsyncedObservationPhotos.length ).toBe( 2 );
    } );
  } );

  describe( "attachMediaToObservation", () => {
    it( "should attach photos and sounds to an observation", async () => {
      const observationUUID = "obs-uuid-123";
      const mediaItems = {
        unsyncedObservationPhotos: [
          { uuid: "photo-uuid-1", url: "photo1.jpg" },
        ],
        modifiedObservationPhotos: [
          { uuid: "photo-uuid-2", url: "photo2.jpg" },
        ],
        unsyncedObservationSounds: [
          { uuid: "sound-uuid-1", url: "sound1.mp3" },
        ],
      };
      const options = { api_token: "test-token" };
      const realm = {};

      await attachMediaToObservation( observationUUID, mediaItems, options, realm );

      expect( createOrUpdateEvidence ).toHaveBeenCalledTimes( 3 );

      expect( mockedPrepareMediaForUpload ).toHaveBeenCalledWith(
        mediaItems.unsyncedObservationPhotos[0],
        "ObservationPhoto",
        "attach",
        observationUUID,
      );

      expect( mockedPrepareMediaForUpload ).toHaveBeenCalledWith(
        mediaItems.unsyncedObservationSounds[0],
        "ObservationSound",
        "attach",
        observationUUID,
      );

      expect( mockedPrepareMediaForUpload ).toHaveBeenCalledWith(
        mediaItems.modifiedObservationPhotos[0],
        "ObservationPhoto",
        "update",
        observationUUID,
      );

      expect( mockedCreateOrUpdateEvidence ).toHaveBeenCalledWith(
        inatjs.observation_photos.create,
        expect.any( Object ),
        options,
      );
      expect( mockedCreateOrUpdateEvidence ).toHaveBeenCalledWith(
        inatjs.observation_sounds.create,
        expect.any( Object ),
        options,
      );
      expect( mockedCreateOrUpdateEvidence ).toHaveBeenCalledWith(
        inatjs.observation_photos.update,
        expect.any( Object ),
        options,
      );
    } );

    it( "should handle empty media arrays", async () => {
      const observationUUID = "obs-uuid-123";
      const mediaItems = {
        unsyncedObservationPhotos: [],
        modifiedObservationPhotos: [],
        unsyncedObservationSounds: [],
      };
      const options = { api_token: "test-token" };
      const realm = {};

      await attachMediaToObservation( observationUUID, mediaItems, options, realm );

      expect( createOrUpdateEvidence ).not.toHaveBeenCalled();
    } );
  } );

  describe( "filterMediaForUpload", () => {
    it( "should correctly filter media for upload", async () => {
      const observation = {
        uuid: "obs-uuid-123",
        observationPhotos: [
          { wasSynced: () => false, photo: { uuid: "photo-uuid-1", url: "photo1.jpg" } },
          {
            wasSynced: () => true,
            needsSync: () => true,
            photo: { uuid: "photo-uuid-2", url: "photo2.jpg" },
          },
          {
            wasSynced: () => true,
            needsSync: () => false,
            photo: { uuid: "photo-uuid-3", url: "photo3.jpg" },
          },
        ],
        observationSounds: [
          {
            wasSynced: () => false,
            uuid: "sound-uuid-1",
            sound: { file_url: "file://soundUploads/sound1.mp3" },
          },
          {
            wasSynced: () => true,
            uuid: "sound-uuid-2",
            sound: { file_url: "file://soundUploads/sound2.mp3" },
          },
        ],
      };
      const options = { api_token: "test-token" };
      const realm = {};

      const result = await uploadObservationMedia( observation, options, realm );

      expect( result.unsyncedObservationPhotos.length ).toBe( 1 );
      expect( result.modifiedObservationPhotos.length ).toBe( 1 );
      expect( result.unsyncedObservationSounds.length ).toBe( 1 );
    } );
  } );

  describe( "progress tracking", () => {
    it( "should track progress for upload evidence operations", async () => {
      const observation = {
        uuid: "obs-uuid-123",
        observationPhotos: [
          {
            wasSynced: () => false,
            photo: {
              uuid: "photo-uuid-1", url: "photo1.jpg", localFilePath: "photoUploads/photo1.jpg",
            },
          },
        ],
        observationSounds: [],
      };
      const options = { api_token: "test-token" };
      const realm = {};
      const mockProgress = {
        attached: jest.fn(),
        uploaded: jest.fn(),
      };
      mockedTrackEvidenceUpload.mockReturnValue( mockProgress );

      await uploadObservationMedia( observation, options, realm );

      expect( trackEvidenceUpload ).toHaveBeenCalledWith( "obs-uuid-123" );
      expect( mockProgress.uploaded ).toHaveBeenCalled();
      expect( mockProgress.attached ).not.toHaveBeenCalled();
    } );

    it( "should track progress for attach operations", async () => {
      const observationUUID = "obs-uuid-123";
      const mediaItems = {
        unsyncedObservationPhotos: [
          { uuid: "photo-uuid-1", url: "photo1.jpg" },
        ],
        modifiedObservationPhotos: [],
        unsyncedObservationSounds: [],
      };
      const options = { api_token: "test-token" };
      const realm = {};
      const mockProgress = {
        attached: jest.fn(),
        uploaded: jest.fn(),
      };
      mockedTrackEvidenceUpload.mockReturnValue( mockProgress );

      await attachMediaToObservation( observationUUID, mediaItems, options, realm );

      expect( trackEvidenceUpload ).toHaveBeenCalledWith( "obs-uuid-123" );
      expect( mockProgress.attached ).toHaveBeenCalled();
    } );
  } );

  describe( "error handling", () => {
    it( "should handle API errors gracefully", async () => {
      const observation = {
        uuid: "obs-uuid-123",
        observationPhotos: [
          {
            wasSynced: () => false,
            photo: {
              uuid: "photo-uuid-1", url: "photo1.jpg", localFilePath: "photoUploads/photo1.jpg",
            },
          },
        ],
        observationSounds: [],
      };
      const options = { api_token: "test-token" };
      const realm = {};
      mockedCreateOrUpdateEvidence.mockRejectedValue( new Error( "API Error" ) );

      await expect( uploadObservationMedia( observation, options, realm ) )
        .rejects.toThrow( "API Error" );
    } );

    it( "should filter out null photos", async () => {
      const observation = {
        uuid: "obs-uuid-123",
        observationPhotos: [
          {
            wasSynced: () => false,
            photo: null,
          },
        ],
        observationSounds: [],
      };
      const options = { api_token: "test-token" };
      const realm = {};

      const result = await uploadObservationMedia( observation, options, realm );

      expect( createOrUpdateEvidence ).not.toHaveBeenCalled();
      expect( result.unsyncedObservationPhotos.length ).toBe( 1 );
    } );
  } );
} );
