import { getBrightness, saveBrightness } from "sharedHelpers/brightnessLog";
import imageFileSize from "sharedHelpers/imageFileSize";
import { awaitPendingGroupPhotoCrops } from "sharedHelpers/pendingGroupPhotoCrops";
import useStore from "stores/useStore";

import groupedPhotoKey from "./groupedPhotoKey";
import { cropGroupPhotoFile } from "./groupPhotoCrops";
import type { VideoClip } from "./videoImportHelpers";
import { makeVideoGif } from "./videoImportHelpers";

export interface VideoGifPhoto {
  image: { uri: string; key?: string };
  videoUri?: string;
  videoClip?: VideoClip;
  originalDevicePhotoUri?: string | null;
}

// Makes a Group Photos GIF again from its video, with a different clip, and
// puts it in the old one's place, cropped the same way. The old file is left
// for clearCaches.
const saveVideoGif = async ( photo: VideoGifPhoto, clip: VideoClip ): Promise<void> => {
  if ( !photo.videoUri ) return;
  const gifUri = await makeVideoGif( photo.videoUri, clip );
  const key = groupedPhotoKey( photo );
  // A crop made just before may still be on its way to the store
  await awaitPendingGroupPhotoCrops( );
  const current = useStore.getState( ).groupedPhotos
    .flatMap( group => group.photos ?? [] )
    .find( item => groupedPhotoKey( item ) === key )?.image;
  let image: Awaited<ReturnType<typeof cropGroupPhotoFile>> = { uri: gifUri };
  if ( current?.crop ) {
    const size = await imageFileSize( gifUri );
    if ( !size ) throw new Error( "Could not read the size of a GIF" );
    const brightness = getBrightness( current.uri ) ?? 1;
    image = await cropGroupPhotoFile( current.crop, gifUri, gifUri, size, undefined, brightness );
    if ( image.uri && brightness !== 1 ) saveBrightness( image.uri, brightness );
  }
  const uri = image.uri ?? gifUri;
  const store = useStore.getState( );
  // Keeps the video attached to the new file, as it was to the old one
  store.addImportedPhotoDeviceUriMappings( [{
    localUri: uri,
    deviceUri: photo.originalDevicePhotoUri,
  }] );
  store.setGroupedPhotos( store.groupedPhotos.map( group => (
    group.photos?.some( item => groupedPhotoKey( item ) === key )
      ? {
        ...group,
        photos: group.photos.map( item => ( groupedPhotoKey( item ) === key
          // Still known on screen by its first uri, like a cropped photo
          ? {
            ...item,
            image: {
              ...item.image, ...image, uri, key, fileName: uri.split( "/" ).pop( ),
            },
            videoClip: clip,
          }
          : item ) ),
      }
      : group ) ) );
};

export default saveVideoGif;
