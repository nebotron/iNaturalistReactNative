import type { GroupedPhoto } from "stores/createObservationFlowSlice";

import groupedPhotoKey from "./groupedPhotoKey";

type Photo = NonNullable<GroupedPhoto["photos"]>[number];

const sameGroup = ( a: GroupedPhoto, b: GroupedPhoto ) => {
  const aPhotos = a.photos || [];
  const bPhotos = b.photos || [];
  return a.soundUri === b.soundUri
    && aPhotos.length === bPhotos.length
    && aPhotos.every( ( photo, index ) => photo === bPhotos[index] );
};

// The grid an undo goes back to: the grid as it was before the edit, laid out
// as it was then, but with each photo as it is now. A photo cropped (or a
// placeholder filled in) since then keeps its crop, so undoing a grouping
// doesn't also undo the crops made after it. Photos missing from the grid now
// come back only if the edit being undone is what removed them
// (removedKeys); one deleted some other way, in the cropper, stays deleted.
// Groups that come out the same as one in the grid now are kept as that same
// object, so their cells don't re-render as if they held new photos.
const restoreGroupedPhotos = (
  snapshot: GroupedPhoto[],
  current: GroupedPhoto[],
  removedKeys: string[] = [],
): GroupedPhoto[] => {
  const currentPhotos = new Map<string, Photo>( );
  const currentSounds = new Set<string>( );
  const currentGroups = new Map<string, GroupedPhoto>( );
  current.forEach( group => {
    ( group.photos || [] ).forEach( photo => {
      currentPhotos.set( groupedPhotoKey( photo ), photo );
    } );
    if ( group.soundUri ) currentSounds.add( group.soundUri );
    const firstKey = group.photos?.[0]
      ? groupedPhotoKey( group.photos[0] )
      : group.soundUri;
    if ( firstKey ) currentGroups.set( firstKey, group );
  } );
  const restorable = new Set( removedKeys );

  return snapshot.flatMap( group => {
    const photos = ( group.photos || [] ).flatMap( photo => {
      const key = groupedPhotoKey( photo );
      const now = currentPhotos.get( key );
      if ( now ) return [now];
      return restorable.has( key )
        ? [photo]
        : [];
    } );
    const soundUri = group.soundUri
      && ( currentSounds.has( group.soundUri ) || restorable.has( group.soundUri ) )
      ? group.soundUri
      : undefined;
    if ( photos.length === 0 && !soundUri ) return [];
    const restored: GroupedPhoto = { ...group, photos, soundUri };
    if ( !group.photos ) delete restored.photos;
    if ( !soundUri ) delete restored.soundUri;
    const firstKey = photos[0]
      ? groupedPhotoKey( photos[0] )
      : soundUri;
    const existing = firstKey
      ? currentGroups.get( firstKey )
      : undefined;
    return [existing && sameGroup( existing, restored )
      ? existing
      : restored];
  } );
};

export default restoreGroupedPhotos;
