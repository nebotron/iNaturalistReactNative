import type { PosterPhoto } from "components/Explore/helpers/posterLayout";

// Licenses a photo may carry to go on the poster. The poster crops every photo
// into a round sticker and sets it among others, so it needs a license that
// allows adaptations: Creative Commons licenses with No Derivatives are left
// out, as are photos with all rights reserved (no license code at all).
// The NonCommercial licenses are fine for a poster viewed in the app.
const POSTER_LICENSES = new Set( [
  "cc0",
  "cc-by",
  "cc-by-sa",
  "cc-by-nc",
  "cc-by-nc-sa",
] );

export interface ApiLicensedPhoto {
  url?: string | null;
  attribution?: string | null;
  license_code?: string | null;
}

export const isPosterLicense = ( licenseCode?: string | null ) => (
  !!licenseCode && POSTER_LICENSES.has( licenseCode.toLowerCase( ) )
);

// Big enough to stay sharp when the poster is zoomed in on a sticker. The API
// gives default photos as the 75px square.
const posterPhotoUrl = ( url: string ) => url.replace(
  /\/(square|thumb|small|medium|large|original)\.(jpe?g|png|gif)/i,
  "/small.$2",
);

// The photo as it goes on the poster, or null if its license doesn't allow it
// or there's nothing to credit it to
export const toPosterPhoto = ( photo?: ApiLicensedPhoto | null ): PosterPhoto | null => {
  if ( !photo?.url || !photo.attribution || !isPosterLicense( photo.license_code ) ) return null;
  return {
    url: posterPhotoUrl( photo.url ),
    attribution: photo.attribution,
    licenseCode: photo.license_code!.toLowerCase( ),
  };
};

// The first of a taxon's photos the poster may use
export const firstPosterPhoto = (
  photos: ( ApiLicensedPhoto | null | undefined )[],
): PosterPhoto | null => {
  for ( let i = 0; i < photos.length; i += 1 ) {
    const posterPhoto = toPosterPhoto( photos[i] );
    if ( posterPhoto ) return posterPhoto;
  }
  return null;
};
