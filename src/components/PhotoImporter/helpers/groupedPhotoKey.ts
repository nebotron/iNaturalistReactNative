interface KeyedPhoto {
  image: {
    uri: string;
    key?: string;
  };
}

// What a grouped photo is known by on screen. A crop writes a new file and
// gives the photo its uri, so a list keyed on the uri took a cropped photo for
// a new one and remounted its cell, blank until the new file loaded: a flash
// each time a pinch in the Group Photos grid was saved. A cropped photo keeps
// the uri it had before its first crop as its key (see groupPhotoCrops).
const groupedPhotoKey = ( photo: KeyedPhoto ): string => photo.image.key || photo.image.uri;

export default groupedPhotoKey;
