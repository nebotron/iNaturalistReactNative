import { NativeModules } from "react-native";
import type { LatLng } from "react-native-maps";
import { log } from "sharedHelpers/logger";
import { getTunable } from "sharedHelpers/tunableParams";

const logger = log.extend( "placeSearch" );

export interface PlaceResult {
  place_id: number | string;
  display_name: string;
  lat: string;
  lon: string;
}

// Apple Maps search (the PlaceSearch native module) matches partial street
// addresses and businesses about as well as Google Maps, needs no key, and
// returns coordinates with each result. It's iOS only: elsewhere a search finds
// nothing.
const MAX_SUGGESTIONS = getTunable( "placeSearchMaxSuggestions" );
// ~100 miles
const BIAS_METERS = 160000;

interface PlaceSearchModule {
  search: (
    query: string,
    latitude: number,
    longitude: number,
    radiusMeters: number,
    limit: number,
  ) => Promise<PlaceResult[]>;
}
const { PlaceSearch } = NativeModules as { PlaceSearch?: PlaceSearchModule };

// Suggestions carry their own coordinates, so selecting one needs no follow-up
// place details lookup.
export async function searchPlaces(
  text: string,
  nearbyLatLng?: LatLng,
): Promise<PlaceResult[]> {
  if ( !PlaceSearch ) return [];
  try {
    return await PlaceSearch.search(
      text,
      nearbyLatLng?.latitude ?? 0,
      nearbyLatLng?.longitude ?? 0,
      // 0 means no bias point; Apple then biases by the device's region.
      nearbyLatLng
        ? BIAS_METERS
        : 0,
      MAX_SUGGESTIONS,
    );
  } catch ( error ) {
    logger.error( "Apple place search threw", error );
    return [];
  }
}

export default searchPlaces;
