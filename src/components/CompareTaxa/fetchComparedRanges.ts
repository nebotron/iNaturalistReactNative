import { searchObservations } from "api/observations";
import type { ApiOpts } from "api/types";
import type { MapBoundaries } from "components/SharedComponents/Map/helpers/mapHelpers";
import type { SpeciesRange } from "sharedHelpers/speciesRanges";
import fetchSpeciesRange from "sharedHelpers/speciesRanges";

const SPECIES_RANK_LEVEL = 10;

// Easy to tell apart on land, on any map type. More taxa than this start over.
const COLORS = [
  [200, 0, 140],
  [0, 90, 220],
  [235, 110, 0],
  [0, 165, 175],
  [215, 25, 30],
  [115, 70, 20],
  [245, 205, 0],
  [60, 60, 60],
];
// See-through enough to show where ranges overlap
const ALPHA = 115;

export interface RangeTaxon {
  id: number;
  name: string;
  rankLevel?: number;
}

export interface ComparedRange {
  taxon: RangeTaxon;
  // Red, green and blue
  color: number[];
  // Missing for those without a prediction, e.g. genera and sea life, whose
  // observations are shown instead
  range: SpeciesRange | null;
}

export interface ComparedRanges {
  ranges: ComparedRange[];
  // What it takes to see them all
  bounds: MapBoundaries;
}

const WORLD: MapBoundaries = {
  swlat: -60, swlng: -180, nelat: 80, nelng: 180,
};

const fetchObservationBounds = async (
  taxonId: number,
  opts: ApiOpts,
): Promise<MapBoundaries | null> => {
  try {
    const response = await searchObservations( {
      taxon_id: taxonId,
      verifiable: true,
      return_bounds: true,
      per_page: 0,
      ttl: -1,
    }, opts );
    return response?.total_results > 0
      ? response.total_bounds ?? null
      : null;
  } catch {
    // Already logged. It only decides where the map opens
    return null;
  }
};

export const boundsAround = ( all: MapBoundaries[] ): MapBoundaries => {
  if ( all.length === 0 ) return WORLD;
  // One across the date line takes the whole width of the map, unless it's alone
  const crossesDateLine = all.length > 1 && all.some( ( { swlng, nelng } ) => swlng > nelng );
  return {
    swlat: Math.min( ...all.map( ( { swlat } ) => swlat ) ),
    nelat: Math.max( ...all.map( ( { nelat } ) => nelat ) ),
    swlng: crossesDateLine
      ? WORLD.swlng
      : Math.min( ...all.map( ( { swlng } ) => swlng ) ),
    nelng: crossesDateLine
      ? WORLD.nelng
      : Math.max( ...all.map( ( { nelng } ) => nelng ) ),
  };
};

// Where each taxon occurs, in a color of its own
const fetchComparedRanges = async (
  taxa: RangeTaxon[],
  opts: ApiOpts,
): Promise<ComparedRanges> => {
  const found = await Promise.all( taxa.map( async ( taxon, index ) => {
    const color = COLORS[index % COLORS.length];
    const range = taxon.rankLevel === SPECIES_RANK_LEVEL
      ? await fetchSpeciesRange( taxon.id, [...color, ALPHA] )
      : null;
    if ( !range ) {
      return {
        taxon, color, range, bounds: await fetchObservationBounds( taxon.id, opts ),
      };
    }
    const [[nelat, nelng], [swlat, swlng]] = range.bounds;
    return {
      taxon,
      color,
      range,
      bounds: {
        swlat, swlng, nelat, nelng,
      },
    };
  } ) );
  return {
    ranges: found.map( ( { taxon, color, range } ) => ( { taxon, color, range } ) ),
    bounds: boundsAround( found.flatMap( ( { bounds } ) => bounds ?? [] ) ),
  };
};

export default fetchComparedRanges;
