import { taxonLineageIds } from "sharedHelpers/taxonomicSort";

export type SharedRank = "genus" | "family" | "order" | "class" | "phylum" | "kingdom";

const SHARED_RANK_BY_LEVEL: Record<number, SharedRank> = {
  20: "genus",
  30: "family",
  40: "order",
  50: "class",
  60: "phylum",
  70: "kingdom",
};

export interface RelatableTaxon {
  id: number;
  ancestor_ids?: ArrayLike<number> | null;
}

// Root-to-tip ids of the taxa that contain both. Includes a or b itself when one contains the
// other
export function sharedLineageIds( a: RelatableTaxon, b: RelatableTaxon ): number[] {
  const lineageOfB = new Set( taxonLineageIds( b ) );
  return taxonLineageIds( a ).filter( id => lineageOfB.has( id ) );
}

// The finest well-known rank two taxa share. Null when there's nothing to say: they're the same
// taxon, one contains the other, they share no kingdom, or a rank on the way isn't known (yet),
// since then they may be more closely related than what's known
export function closestSharedRank(
  a: RelatableTaxon,
  b: RelatableTaxon,
  rankLevelOf: ( id: number ) => number | null | undefined,
): SharedRank | null {
  const sharedIds = sharedLineageIds( a, b );
  if ( sharedIds.includes( a.id ) || sharedIds.includes( b.id ) ) return null;
  for ( let i = sharedIds.length - 1; i >= 0; i -= 1 ) {
    const rankLevel = rankLevelOf( sharedIds[i] );
    if ( typeof rankLevel !== "number" ) return null;
    if ( SHARED_RANK_BY_LEVEL[rankLevel] ) return SHARED_RANK_BY_LEVEL[rankLevel];
  }
  return null;
}

// Spelled out so each key can be statically checked
export function sharedRankLabel( rank: SharedRank, t: ( key: string ) => string ): string {
  switch ( rank ) {
    case "genus": return t( "Same-genus" );
    case "family": return t( "Same-family" );
    case "order": return t( "Same-order" );
    case "class": return t( "Same-class" );
    case "phylum": return t( "Same-phylum" );
    default: return t( "Same-kingdom" );
  }
}

export function sharedRankWithTopSuggestionLabel(
  rank: SharedRank,
  t: ( key: string ) => string,
): string {
  switch ( rank ) {
    case "genus": return t( "Same-genus-as-top-suggestion" );
    case "family": return t( "Same-family-as-top-suggestion" );
    case "order": return t( "Same-order-as-top-suggestion" );
    case "class": return t( "Same-class-as-top-suggestion" );
    case "phylum": return t( "Same-phylum-as-top-suggestion" );
    default: return t( "Same-kingdom-as-top-suggestion" );
  }
}
