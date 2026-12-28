import { fetchTaxaBasics } from "api/taxa";
import { RealmContext } from "providers/contexts";
import { useEffect, useMemo, useState } from "react";
import type { RealmTaxon } from "realmModels/types";
import { loadTaxonomyCache } from "sharedHelpers/offlineTaxonomy";
import type { RelatableTaxon, SharedRank } from "sharedHelpers/taxonRelationship";
import { closestSharedRank, sharedLineageIds } from "sharedHelpers/taxonRelationship";
import useNonAuthenticatedQuery from "sharedHooks/useQuery";

const { useRealm } = RealmContext;

type OfflineTaxonomy = Awaited<ReturnType<typeof loadTaxonomyCache>>;

const NO_OFFLINE_TAXONOMY: OfflineTaxonomy = new Map( );

// The most ids the API's /taxa/:ids takes in one request
const TAXA_PER_REQUEST = 30;

type MaybeRelatable = { id?: number; ancestor_ids?: ArrayLike<number> | null } | null | undefined;

const isRelatable = ( taxon: MaybeRelatable ): taxon is RelatableTaxon => (
  typeof taxon?.id === "number" && !!taxon.ancestor_ids?.length
);

// Index of taxon id → the finest well-known rank that taxon shares with `base`, without an entry
// for taxa there's nothing to say about. The ranks of the ancestors come from the on-device
// model's taxonomy file, then Realm, and only what neither has is requested
const useSharedRanks = (
  base: MaybeRelatable,
  others: MaybeRelatable[],
): Map<number, SharedRank> => {
  const realm = useRealm( );
  const [taxonomy, setTaxonomy] = useState<OfflineTaxonomy | null>( null );

  // Lists come as a new array on every render, so go by what's in them
  const pairsKey = JSON.stringify( isRelatable( base )
    ? [base, ...others.filter( isRelatable )].map(
      taxon => [taxon.id, Array.from( taxon.ancestor_ids ?? [] )],
    )
    : [] );
  const { relatableBase, relatableOthers, sharedIds } = useMemo( ( ) => {
    const [first, ...rest] = ( JSON.parse( pairsKey ) as [number, number[]][] )
      .map( ( [id, ancestorIds] ) => ( { id, ancestor_ids: ancestorIds } ) );
    return {
      relatableBase: first,
      relatableOthers: rest,
      sharedIds: [...new Set( rest.flatMap( other => sharedLineageIds( first, other ) ) )],
    };
  }, [pairsKey] );

  const enabled = sharedIds.length > 0;
  useEffect( ( ) => {
    if ( !enabled || taxonomy ) return;
    let cancelled = false;
    loadTaxonomyCache( )
      .catch( ( ) => NO_OFFLINE_TAXONOMY )
      .then( loaded => { if ( !cancelled ) setTaxonomy( loaded ); } );
    // eslint-disable-next-line consistent-return
    return ( ) => { cancelled = true; };
  }, [enabled, taxonomy] );

  const { localLevels, missingIds } = useMemo( ( ) => {
    const levels = new Map<number, number>( );
    const missing: number[] = [];
    sharedIds.forEach( id => {
      const level = taxonomy?.get( id )?.rank_level
        ?? realm.objectForPrimaryKey<RealmTaxon>( "Taxon", id )?.rank_level;
      if ( typeof level === "number" ) levels.set( id, level );
      else missing.push( id );
    } );
    return {
      localLevels: levels,
      // Wait for the taxonomy file so we don't request what it would have had. Two taxa rarely
      // share more than one request's worth of ancestors, and the finest are what matters
      missingIds: taxonomy
        ? missing.slice( -TAXA_PER_REQUEST )
        : [],
    };
  }, [realm, sharedIds, taxonomy] );

  const { data: remoteTaxa } = useNonAuthenticatedQuery(
    ["fetchTaxaRankLevels", missingIds.join( "," )],
    ( ) => fetchTaxaBasics( missingIds, {}, { fields: { id: true, rank_level: true } } ),
    { enabled: missingIds.length > 0, staleTime: Infinity },
  );

  return useMemo( ( ) => {
    const remoteLevels = new Map<number, number>( );
    if ( Array.isArray( remoteTaxa ) ) {
      remoteTaxa.forEach( taxon => {
        if ( taxon?.id ) remoteLevels.set( taxon.id, taxon.rank_level );
      } );
    }
    const ranks = new Map<number, SharedRank>( );
    relatableOthers.forEach( other => {
      const rank = closestSharedRank(
        relatableBase,
        other,
        id => localLevels.get( id ) ?? remoteLevels.get( id ),
      );
      if ( rank ) ranks.set( other.id, rank );
    } );
    return ranks;
  }, [localLevels, relatableBase, relatableOthers, remoteTaxa] );
};

export default useSharedRanks;
