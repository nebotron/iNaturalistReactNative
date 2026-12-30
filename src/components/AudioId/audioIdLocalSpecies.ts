import { fetchSpeciesCounts } from "api/observations";
import { fetchTaxaBasics } from "api/taxa";
import type { ApiCount } from "api/types";
import { MMKV } from "react-native-mmkv";
import { log } from "sharedHelpers/logger";

import type { AudioIdSetup } from "./audioIdModel";
import { hasTaxon } from "./audioIdModel";

// Leaves out of Audio ID the species iNaturalist users almost never record
// near the user: fewer than RARE_PER_100K of every 100,000 verifiable
// observations of the species' group (birds, mammals, frogs, insects) within
// RADIUS_KM, at any time of year. Of the labeled field detections it would
// still report, it dropped 33 wrong and no right ones; on 300 research-grade
// sound observations from ten regions it would have dropped the true species
// once (a vagrant Plumbeous Vireo in Seattle). scripts/bird_audio/eval_local.py
// re-checks it. A share rather than a count keeps it from
// silencing everything where few people observe. See
// .claude/skills/sound/SKILL.md, session 6.
//
// One species_counts page per group, cached per 0.1 degree cell, so a place
// visited before is filtered offline too. Without the data nothing is dropped.

const logger = log.extend( "audioIdLocalSpecies" );

const RARE_PER_100K = 10;
const RADIUS_KM = 50;
const PER_PAGE = 500;
const MAX_AGE_MS = 30 * 86400000;
// Where a group has fewer observations nearby than this, a species' share
// says little (and a species nobody has recorded may well be there), so
// nothing in it is left out. Every labeled field place had 20,000+.
const MIN_GROUP_TOTAL = 10000;
const GROUPS = ["Aves", "Mammalia", "Amphibia", "Insecta"] as const;

// Per group: observations of each of its top PER_PAGE species, by taxon ID
type LocalCounts = Record<string, Record<string, number>>;

const store = new MMKV( { id: "audio-id-local-species" } );

const cellOf = ( latitude: number, longitude: number ) => ( {
  lat: Math.round( latitude * 10 ) / 10,
  lng: Math.round( longitude * 10 ) / 10,
} );

const fetchGroup = async ( lat: number, lng: number, group: string ) => {
  const response = await fetchSpeciesCounts<ApiCount & { taxon: { id: number } | null }>( {
    verifiable: true,
    iconic_taxa: group,
    lat,
    lng,
    radius: RADIUS_KM,
    per_page: PER_PAGE,
    fields: { taxon: { id: true } },
  } );
  if ( !response || !( "results" in response ) || !response.results ) {
    throw new Error( `no species counts for ${group}` );
  }
  const counts: Record<string, number> = {};
  response.results.forEach( r => {
    if ( r.taxon ) counts[r.taxon.id] = r.count;
  } );
  return counts;
};

// Cached counts for the user's cell, fetched when missing or old. null when
// they can't be had (offline with nothing cached).
export const localCounts = async (
  latitude: number,
  longitude: number,
): Promise<LocalCounts | null> => {
  const { lat, lng } = cellOf( latitude, longitude );
  const key = `${lat},${lng}`;
  const cached = store.getString( key );
  const old = cached
    ? JSON.parse( cached ) as { at: number; counts: LocalCounts }
    : null;
  if ( old && Date.now( ) - old.at < MAX_AGE_MS ) return old.counts;
  try {
    const groups = await Promise.all( GROUPS.map( g => fetchGroup( lat, lng, g ) ) );
    const counts: LocalCounts = {};
    GROUPS.forEach( ( g, i ) => { counts[g] = groups[i]; } );
    store.set( key, JSON.stringify( { at: Date.now( ), counts } ) );
    return counts;
  } catch ( e ) {
    logger.info( `local species counts unavailable: ${( e as Error ).message}` );
    return old?.counts || null;
  }
};

// iNaturalist retires a taxon's ID when it moves the species to another genus
// or lumps it, and then nobody seems to observe the ID the app was built with:
// it looks locally rare and would be dropped (Pacific Wren in Seattle). The
// giveaway is a species the geomodel finds likely here with no observations at
// all, so ask iNaturalist about those and use the taxon each has become. In
// six cities 14 to 40-odd species qualified, retired ones near the top.
const LIKELY_OCCURRENCE = 0.1;
const MAX_LOOKUPS = 30; // the most /taxa/:ids takes
interface Current { id: number; name: string }
const currentTaxaStore = new MMKV( { id: "audio-id-current-taxa" } );

const fetchCurrentTaxa = async ( ids: number[] ) => {
  const fetchTaxa = async ( taxonIds: number[] ) => {
    const taxa = await fetchTaxaBasics( taxonIds, {}, {
      fields: {
        id: true, name: true, is_active: true, current_synonymous_taxon_ids: true,
      },
    } );
    if ( !Array.isArray( taxa ) ) throw new Error( "no taxa" );
    return taxa as {
      id: number; name: string; is_active?: boolean;
      current_synonymous_taxon_ids?: number[] | null;
    }[];
  };
  const became = new Map<number, number>( );
  const taxa = await fetchTaxa( ids );
  taxa.forEach( taxon => {
    const synonyms = taxon.current_synonymous_taxon_ids || [];
    // More than one is a split, which doesn't say which species this is
    if ( taxon.is_active === false && synonyms.length === 1 ) {
      became.set( taxon.id, synonyms[0] );
    }
  } );
  const current = became.size > 0
    ? await fetchTaxa( [...new Set( became.values( ) )] )
    : [];
  taxa.forEach( ( { id } ) => {
    const now = current.find( taxon => taxon.id === became.get( id ) );
    currentTaxaStore.set( String( id ), JSON.stringify( {
      at: Date.now( ),
      current: now
        ? { id: now.id, name: now.name }
        : null,
    } ) );
  } );
};

// The setup with retired taxa replaced by what they've become. Offline, those
// not looked up before stay as they are.
export const withCurrentTaxa = async (
  setup: AudioIdSetup,
  counts: LocalCounts,
): Promise<AudioIdSetup> => {
  const suspects = setup.species
    .map( ( sp, i ) => ( { sp, p: setup.occurrence[i] } ) )
    .filter( ( { sp, p } ) => p >= LIKELY_OCCURRENCE && !sp.split && hasTaxon( sp )
      && !GROUPS.some( g => counts[g]?.[sp.taxonId] != null ) )
    .sort( ( a, b ) => b.p - a.p )
    .slice( 0, MAX_LOOKUPS )
    .map( ( { sp } ) => sp.taxonId );
  const cached = ( taxonId: number ) => {
    const value = currentTaxaStore.getString( String( taxonId ) );
    return value
      ? JSON.parse( value ) as { at: number; current: Current | null }
      : null;
  };
  const stale = [...new Set( suspects )]
    .filter( id => Date.now( ) - ( cached( id )?.at ?? 0 ) > MAX_AGE_MS );
  if ( stale.length > 0 ) {
    try {
      await fetchCurrentTaxa( stale );
    } catch ( e ) {
      logger.info( `current taxa unavailable: ${( e as Error ).message}` );
    }
  }
  const replacements = new Map<number, Current>( );
  suspects.forEach( id => {
    const current = cached( id )?.current;
    if ( current ) replacements.set( id, current );
  } );
  if ( replacements.size === 0 ) return setup;
  logger.info( `retired taxa replaced: ${[...replacements.entries( )]
    .map( ( [id, now] ) => `${id} -> ${now.id} ${now.name}` ).join( ", " )}` );
  return {
    ...setup,
    species: setup.species.map( sp => {
      const now = replacements.get( sp.taxonId );
      return now
        ? {
          ...sp, name: now.name, taxonId: now.id, modelName: sp.modelName || sp.name,
        }
        : sp;
    } ),
  };
};

const sum = ( counts: Record<string, number> ) => Object.values( counts )
  .reduce( ( a, b ) => a + b, 0 );

// Whether a species is rare near the user. Its share is an upper bound when
// it's missing from a full page (it has at most the last species' count), so
// it's only called rare when even that is under the cut.
const isLocallyRare = ( taxonId: number, bird: boolean, counts: LocalCounts ) => {
  const groups = bird
    ? ["Aves"]
    : GROUPS.filter( g => g !== "Aves" );
  const found = groups.find( g => counts[g]?.[taxonId] != null );
  const cut = RARE_PER_100K / 100000;
  if ( found ) {
    const total = sum( counts[found] );
    return total >= MIN_GROUP_TOTAL && counts[found][taxonId] / total < cut;
  }
  // Not in any of its possible groups' pages: rare only if each page is
  // complete (so it truly has none there) or even its last species is rare.
  return groups.every( g => {
    const c = counts[g];
    if ( !c ) return false;
    const total = sum( c );
    if ( total < MIN_GROUP_TOTAL ) return false;
    const values = Object.values( c );
    return values.length < PER_PAGE || Math.min( ...values ) / total < cut;
  } );
};

// The setup without the species that are rare near the user. Species mapped
// through an iNaturalist split are kept: their taxon may be a genus, or a
// daughter species counted differently from BirdNET's. So are those without an
// iNaturalist taxon, which can't be counted.
export const withoutLocallyRare = ( setup: AudioIdSetup, counts: LocalCounts ): AudioIdSetup => {
  const keep = setup.species.map( sp => !!sp.split || !hasTaxon( sp )
    || !isLocallyRare( sp.taxonId, !!sp.bird, counts ) );
  const dropped = setup.species.filter( ( _sp, i ) => !keep[i] );
  if ( dropped.length === 0 ) return setup;
  logger.info( `left out ${dropped.length} species rare within ${RADIUS_KM} km` );
  return {
    ...setup,
    outputs: setup.outputs.filter( ( _o, i ) => keep[i] ),
    species: setup.species.filter( ( _sp, i ) => keep[i] ),
    occurrence: setup.occurrence.filter( ( _o, i ) => keep[i] ),
  };
};
