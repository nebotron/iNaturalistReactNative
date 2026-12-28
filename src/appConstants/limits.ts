// The longest side, in pixels, of an uploaded photo: what iNaturalist keeps.
// Well under the API's payload limit, so POST /v2/photos doesn't reject
// uploads with HTTP 413.
export const UPLOAD_MAX_DIMENSION = 2048;

// How long local copies of photos and sounds no longer in use are kept
export const MEDIA_CACHE_TTL_MS = 2 * 24 * 60 * 60 * 1000;

// Below this detector confidence a grid photo is shown whole rather than
// framed on a subject the detector isn't sure of
export const GRID_SUBJECT_MIN_CONFIDENCE = 0.45;
