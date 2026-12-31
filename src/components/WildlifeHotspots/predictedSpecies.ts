import { distanceInKm } from "sharedHelpers/geoDistance";
import { fetchHabitatWeights, fetchSuitedShares } from "sharedHelpers/speciesHabitats";

// Which species a visit to a place could turn up beyond those recorded there.
// Of what the search found, those recorded nearby are likelier, and so are those
// whose habitat it is. A place is taken to have as many species to find as
// good places where people have looked, so one with that many recorded already has
// none predicted. The species are among those the search found, so they match its
// filters and the season.

interface Point { latitude: number; longitude: number }

interface Species { id?: number; count: number }

// Somewhere the search found observations
interface Recorded<T extends Species> extends Point {
  species: T[];
}

export interface Prediction<T extends Species> {
  species: T;
  // That a visit finds it, 0 to 1
  chance: number;
}

// How much likelier a species' records are on habitat that suits it than places
// people go are, and on other habitat: 72% of its records and 49% of those
// places are on suitable habitat (scripts/species_range/README.md)
const SUITED = 0.72 / 0.49;
const UNSUITED = 0.28 / 0.51;
// With less of it suitable than this, a place isn't a species' habitat
const MIN_SUITED_SHARE = 0.1;
const fitOf = ( share?: number ) => {
  if ( share === undefined ) return 1;
  return share < MIN_SUITED_SHARE
    ? 0
    : share * SUITED + ( 1 - share ) * UNSUITED;
};

// How the odds of finding a species fall with the distance to where it was
// recorded, as fitted to what people found at little-recorded places
const nearness = ( km: number ) => ( 1 + km / 200 ) ** -5.4;

// How many species a good place has: a quarter of all records come from places
// with at least this many
export const goodSpeciesCount = ( speciesCounts: number[] ) => {
  const sorted = [...speciesCounts].sort( ( a, b ) => a - b );
  const most = sorted.reduce( ( sum, count ) => sum + count, 0 ) * 0.75;
  let sum = 0;
  return sorted.find( count => {
    sum += count;
    return sum >= most;
  } ) ?? 0;
};

export interface Predictor<T extends Species> {
  // What's predicted at a place besides the species recorded there, the
  // likeliest first. `suited` is from fetchSuited, or left out for a first guess.
  predict: (
    place: Point,
    recordedHere: { id?: number }[],
    suited?: Map<number, number>
  ) => Prediction<T>[];
  // How much of a place suits each species, 0 to 1, by taxon id
  fetchSuited: ( place: Point, radiusKm: number ) => Promise<Map<number, number>>;
}

// Null if there's nothing to go by: the search found no species, or none the
// habitat model knows
export const makePredictor = async <T extends Species>(
  places: Recorded<T>[],
): Promise<Predictor<T> | null> => {
  const known = new Map<number, T>( );
  places.forEach( place => place.species.forEach( species => {
    if ( species.id ) known.set( species.id, species );
  } ) );
  if ( known.size === 0 ) return null;
  const weights = await fetchHabitatWeights( [...known.keys( )] );
  if ( weights.size === 0 ) return null;
  const good = goodSpeciesCount( places.map( place => place.species.length ) );
  const ids = [...weights.keys( )];

  return {
    predict: ( { latitude, longitude }, recordedHere, suited ) => {
      const toFind = good - recordedHere.length;
      if ( toFind <= 0 ) return [];
      let total = 0;
      const nearby = new Map<number, number>( );
      places.forEach( place => {
        const near = nearness(
          distanceInKm( latitude, longitude, place.latitude, place.longitude ),
        );
        place.species.forEach( ( { id, count } ) => {
          total += near * count;
          if ( id ) nearby.set( id, ( nearby.get( id ) ?? 0 ) + near * count );
        } );
      } );
      const here = new Set( recordedHere.map( ( { id } ) => id ) );
      return ids.flatMap( id => {
        const species = known.get( id );
        if ( !species || here.has( id ) ) return [];
        const expected = toFind * ( ( nearby.get( id ) ?? 0 ) / total )
          * fitOf( suited?.get( id ) );
        return expected === 0
          ? []
          : [{ species, chance: 1 - Math.exp( -expected ) }];
      } ).sort( ( a, b ) => b.chance - a.chance );
    },
    fetchSuited: async ( place, radiusKm ) => {
      const shares = await fetchSuitedShares( place, radiusKm, [...weights.values( )] );
      return new Map( ids.map( ( id, i ) => [id, shares[i]] ) );
    },
  };
};
