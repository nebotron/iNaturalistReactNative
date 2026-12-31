import { Realm } from "@realm/react";
import { PHOTO_FIELDS } from "api/fields";
import deleteRemoteObservationPhoto from "api/observationPhotos";
import type { ApiObservationPhoto } from "api/types";
import { FileUpload } from "inaturalistjs";
import type { Asset } from "react-native-image-picker";
import type {
  RealmObservation,
  RealmObservationPhoto,
  RealmObservationPhotoPojo,
  RealmPhoto,
} from "realmModels/types";
import type { GroupedPhotoCropMetadata } from "sharedHelpers/cropPhotoMetadata";
import {
  getGalleryAssetDevicePhotoUri,
  normalizeDevicePhotoUri,
} from "sharedHelpers/getOriginalDevicePhotoUri";
import { isAnimatedImageUri } from "sharedHelpers/importedFileTypes";
import { readCameraInfo } from "sharedHelpers/photoCameraInfo";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import { stringifyCameraInfo } from "sharedHelpers/savedCameraInfo";
import * as uuid from "uuid";

import Photo from "./Photo";

interface DeletableObservationPhoto {
  _synced_at?: Date | null;
  id?: number | null;
  originalPhotoUri?: string | null;
  photo?: RealmPhoto | null;
  uuid?: string;
}

class ObservationPhoto extends Realm.Object {
  _created_at?: Date;

  _synced_at?: Date;

  _updated_at?: Date;

  static OBSERVATION_PHOTOS_FIELDS = {
    id: true,
    photo: PHOTO_FIELDS,
    position: true,
    uuid: true,
  } as const;

  needsSync( ) {
    return !this._synced_at || this._synced_at <= this._updated_at;
  }

  wasSynced( ) {
    return this._synced_at !== null;
  }

  static mapApiToRealm( observationPhoto: ApiObservationPhoto, realm = null ) {
    const localObsPhoto = {
      ...observationPhoto,
      _synced_at: new Date( ),
      photo: Photo.mapApiToRealm( observationPhoto.photo, realm ),
    };
    return localObsPhoto;
  }

  // Saves an edit to a photo's image (its crop or brightness) onto the stored
  // observation, leaving the rest of the observation as it was, so every screen
  // that reads Realm shows it and it uploads with the next sync. Returns
  // whether there was a stored photo to save it to; a new observation has none
  // until it's saved.
  static savePhotoEdit(
    observationUuid: string,
    edited: RealmObservationPhotoPojo,
    realm: Realm,
  ): boolean {
    const observation = realm.objectForPrimaryKey<RealmObservation>(
      "Observation",
      observationUuid,
    );
    const stored = observation?.observationPhotos?.find( op => op.uuid === edited.uuid );
    if ( !observation || !stored?.photo ) return false;
    const {
      localFilePath,
      cropOriginalLocalFilePath,
      cropX,
      cropY,
      cropW,
      cropH,
      cropBrightness,
    } = edited.photo;
    const now = new Date( );
    safeRealmWrite( realm, ( ) => {
      Object.assign( stored.photo, {
        localFilePath,
        cropOriginalLocalFilePath,
        cropX,
        cropY,
        cropW,
        cropH,
        cropBrightness,
        _updated_at: now,
      } );
      stored._updated_at = now;
      // Also what tells the grids, which only listen to the observation itself
      observation._updated_at = now;
      observation.needs_sync = true;
    }, "saving a photo edit in ObservationPhoto" );
    return true;
  }

  static mapPhotoForUpload( photo: RealmPhoto ) {
    const uri = Photo.getLocalPhotoUri( photo.localFilePath );
    return {
      file: new FileUpload( {
        uri,
        name: uri?.split( "/" ).pop( ),
        type: isAnimatedImageUri( uri )
          ? "image/gif"
          : "image/jpeg",
      } ),
    };
  }

  static needsPhotoReupload( photo?: RealmPhoto ) {
    return Photo.hasLocalEdits( photo );
  }

  static mapPhotoForAttachingToObs(
    observationID: number,
    observationPhoto: RealmObservationPhoto,
  ) {
    return {
      observation_photo: {
        uuid: observationPhoto.uuid,
        observation_id: observationID,
        photo_id: observationPhoto.photo.id,
        position: observationPhoto.position,
      },
    };
  }

  static mapPhotoForUpdating(
    observationID: number,
    observationPhoto: RealmObservationPhoto,
  ) {
    const observationPhotoParams: {
      observation_id: number;
      position?: number;
      photo_id?: number;
    } = {
      observation_id: observationID,
      position: observationPhoto.position,
    };

    // Always point the observation photo at whatever photo id the record
    // carries now. Not gated on needsPhotoReupload( photo ): a re-uploaded
    // photo is already marked synced by this point, so that check would drop
    // the new id (e.g. a crop). When nothing was re-uploaded this is the id the
    // server already has.
    const { photo } = observationPhoto;
    if ( photo?.id ) {
      observationPhotoParams.photo_id = photo.id;
    }

    return {
      id: observationPhoto.uuid,
      observation_photo: observationPhotoParams,
    };
  }

  // TODO: I don't know how what the type for this is outside of this context,
  // I think it is only called after certain transformations on the Realm result,
  // but it is not important for my current linear ticket so I'll skip typing it more
  static mapObservationPhotoForMyObsDefaultMode( observationPhoto: {
    photo?: {
      url?: string;
      localFilePath?: string;
      _synced_at?: Date;
      _updated_at?: Date;
    };
    uuid?: string;
  } ) {
    return {
      photo: {
        url: observationPhoto?.photo?.url,
        localFilePath: observationPhoto?.photo?.localFilePath,
        // Photo.hasLocalEdits reads these to decide whether the local file is
        // newer than what was uploaded. Dropping them made every photo here
        // look unedited, so an uploaded observation whose photo had been
        // cropped (or otherwise edited) locally showed the remote original
        // instead of the local file -- the crop looked lost as soon as the
        // observation was saved and My Observations drew it again.
        _synced_at: observationPhoto?.photo?._synced_at,
        _updated_at: observationPhoto?.photo?._updated_at,
      },
      uuid: observationPhoto?.uuid,
    };
  }

  static async new(
    uri: string,
    position: number,
    originalDevicePhotoUri?: string | null,
    cropMetadata?: GroupedPhotoCropMetadata,
  ) {
    // Read before resizing, from the uncropped original where there is one, and
    // kept so the camera settings outlive the original in the photo library.
    const [photo, cameraInfo] = await Promise.all( [
      Photo.new( uri, cropMetadata ),
      readCameraInfo( cropMetadata?.cropOriginalUri || uri ),
    ] );
    return {
      _created_at: new Date( ),
      _updated_at: new Date( ),
      uuid: uuid.v4( ),
      photo,
      originalPhotoUri: uri,
      originalDevicePhotoUri: originalDevicePhotoUri ?? undefined,
      cameraInfo: cameraInfo
        ? stringifyCameraInfo( cameraInfo )
        : undefined,
      position,
    };
  }

  static createObsPhotosWithPosition = async (
    photos: string[] | { image: Asset }[],
    { position, local }: { position: number; local: boolean },
  ) => Promise.all(
    photos.map( async ( photo, index ) => {
      const uri = local
        ? photo as string
        : ( photo as { image: Asset } )?.image?.uri;
      const galleryPhoto = photo as {
        image: Asset & GroupedPhotoCropMetadata;
        originalDevicePhotoUri?: string | null;
      };
      const originalDevicePhotoUri = local
        ? null
        : normalizeDevicePhotoUri( galleryPhoto.originalDevicePhotoUri )
          ?? getGalleryAssetDevicePhotoUri( galleryPhoto.image );
      // Carry over any crop framed in the Group Photos grid so the observation
      // photo remembers the crop box, not just the cropped pixels.
      const cropMetadata = local
        ? undefined
        : {
          cropOriginalUri: galleryPhoto.image?.cropOriginalUri,
          crop: galleryPhoto.image?.crop,
          brightness: galleryPhoto.image?.brightness,
        };
      return ObservationPhoto.new(
        uri,
        position + index,
        originalDevicePhotoUri,
        cropMetadata,
      );
    } ),
  );

  // Every URI a screen might show an observation photo by: its local file, its
  // remote URL in any size, its crop source, or the device original.
  static matchesUri( obsPhoto: DeletableObservationPhoto | undefined, uri: string ): boolean {
    const photo = obsPhoto?.photo;
    if ( !photo ) return false;
    return [
      Photo.getLocalPhotoUri( photo.localFilePath ),
      photo.url,
      Photo.displayLocalOrRemoteSquarePhoto( photo ),
      Photo.displayLocalOrRemoteMediumPhoto( photo ),
      Photo.displayLocalOrRemoteLargePhoto( photo ),
      Photo.displayLocalOrRemoteOriginalPhoto( photo ),
      Photo.displayCropSourcePhoto( photo ),
      obsPhoto?.originalPhotoUri,
    ].some( candidateUri => !!candidateUri && candidateUri === uri );
  }

  // Deletes the observation photo on the server if it ever got there. Throws
  // when the server still has it, so the caller can keep showing the photo.
  static async deleteRemotePhoto( obsPhoto: DeletableObservationPhoto ) {
    const onServer = obsPhoto._synced_at != null || obsPhoto.id != null;
    if ( !onServer || !obsPhoto.uuid ) return;
    // Removing this require breaks tests, so I am leaving it here
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getJWT } = require( "components/LoginSignUp/AuthenticationService" );
    const apiToken = await getJWT( );
    try {
      await deleteRemoteObservationPhoto( obsPhoto.uuid, { api_token: apiToken } );
    } catch ( error ) {
      const { status, response } = error as { status?: number; response?: { status?: number } };
      // Already gone from the server, which is what was asked for.
      if ( ( status ?? response?.status ) === 404 ) return;
      throw error;
    }
  }

  static async deleteLocalPhoto( uri: string, realm?: Realm, obsUUID?: string ) {
    // delete uri on disk
    await Photo.deletePhotoFromDeviceStorage( uri );
    if ( !realm || !obsUUID ) return;
    const realmObs = realm.objectForPrimaryKey<RealmObservation>( "Observation", obsUUID );
    const obsPhotoToDelete = realmObs?.observationPhotos
      ?.find( p => Photo.getLocalPhotoUri( p.photo?.localFilePath ) === uri );
    if ( obsPhotoToDelete ) {
      safeRealmWrite( realm, ( ) => {
        realm.delete( obsPhotoToDelete );
      }, "deleting local observation photo in ObservationPhoto" );
    }
  }

  // A photo can be on the server and on the device at once, and screens show
  // it by either URI, so the URI's form doesn't say where to delete it: delete
  // it on the server whenever it got there, then its local file and record.
  static async deletePhoto(
    uri: string,
    currentObservation?: {
      observationPhotos?: DeletableObservationPhoto[];
      uuid?: string;
    },
    realm?: Realm,
  ) {
    const obsPhoto = currentObservation?.observationPhotos?.find(
      op => ObservationPhoto.matchesUri( op, uri ),
    );
    if ( obsPhoto ) {
      await ObservationPhoto.deleteRemotePhoto( obsPhoto );
    }
    if ( !uri.includes( "https://" ) ) {
      await ObservationPhoto.deleteLocalPhoto( uri, realm, currentObservation?.uuid );
    }
  }

  // TODO: I don't know how what the type for currentObservation is outside of this context here,
  // in the zustand store slice that is referenced in the two places this function is called
  // there are no types yet as far as I can see. This function is not important for my current
  // linear ticket so I'll skip typing it
  static mapObsPhotoUris(
    observation: {
      observationPhotos?: { photo: RealmPhoto }[];
      observation_photos?: { photo: RealmPhoto }[];
    },
  ) {
    const obsPhotos = observation?.observationPhotos || observation?.observation_photos;
    const obsPhotoUris = ( obsPhotos || [] ).map(
      // Ensure that if this URI is a remote thumbnail that we are resizing
      // a reasonably-sized image for Suggestions and not delivering a handful of
      // upsampled pixels
      obsPhoto => Photo.displayLocalOrRemoteMediumPhoto( obsPhoto.photo ),
    );
    return obsPhotoUris;
  }

  // TODO: I don't know how what the type for currentObservation is outside of this context here,
  // in the zustand store slice that is referenced in the two places this function is called
  // there are no types yet as far as I can see. This function is not important for my current
  // linear ticket so I'll skip typing it
  static mapInnerPhotos(
    observation: {
      observationPhotos?: { photo: object }[];
      observation_photos?: { photo: object }[];
    },
  ) {
    const obsPhotos = observation?.observationPhotos || observation?.observation_photos;
    const innerPhotos = ( obsPhotos || [] ).map(
      obsPhoto => obsPhoto.photo,
    );
    return innerPhotos;
  }

  static schema = {
    name: "ObservationPhoto",
    embedded: true,
    properties: {
      // datetime the obsPhoto was created on the device
      _created_at: "date?",
      // datetime the obsPhoto was last synced with the server
      _synced_at: "date?",
      // datetime the obsPhoto was updated on the device (i.e. edited locally)
      _updated_at: "date?",
      uuid: "string",
      id: "int?",
      originalDevicePhotoUri: "string?",
      // Local-only PhotoCameraInfo read from the photo when it was added, as
      // JSON (see savedCameraInfo)
      cameraInfo: "string?",
      photo: "Photo?",
      position: "int?",
      // this creates an inverse relationship so observation photos
      // automatically keep track of which Observation they are assigned to
      assignee: {
        type: "linkingObjects",
        objectType: "Observation",
        property: "observationPhotos",
      },
    },
  };
}

export default ObservationPhoto;
