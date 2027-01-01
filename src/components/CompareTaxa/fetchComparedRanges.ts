import { searchObservations } from "api/observations";
import type { ApiOpts } from "api/types";
import type { MapBoundaries } from "components/SharedComponents/Map/helpers/mapHelpers";

// As far apart as possible from each other and the map, the first few most of all, since
// few taxa are usually compared. More taxa than this start over.
const COLORS = [
  [255, 0, 0],
  [0, 0, 255],
  [255, 230, 0],
  [0, 0, 0],
  [255, 0, 255],
  [0, 255, 255],
  [255, 128, 0],
  [120, 60, 0],
];

export interface RangeTaxon {
  id: number;
  name: string;
}

export interface ComparedRange {
  taxon: RangeTaxon;
  // Red, green and blue
  color: number[];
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

// Each taxon with a color of its own, and where they've all been observed
const fetchComparedRanges = async (
  taxa: RangeTaxon[],
  opts: ApiOpts,
): Promise<ComparedRanges> => {
  const bounds = await Promise.all(
    taxa.map( ( { id } ) => fetchObservationBounds( id, opts ) ),
  );
  return {
    ranges: taxa.map( ( taxon, index ) => ( { taxon, color: COLORS[index % COLORS.length] } ) ),
    bounds: boundsAround( bounds.filter( found => found !== null ) ),
  };
};

export default fetchComparedRanges;
