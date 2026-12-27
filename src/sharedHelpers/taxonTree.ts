// The ranks people know. The taxonomy views fold away everything between them (tribes,
// infraorders, ...) unless asked to show it
const MAJOR_RANKS = new Set( [
  "kingdom", "phylum", "class", "order", "family", "genus", "species",
] );

const SPECIES_LEVEL = 10;
const LIFE_LEVEL = 100;

interface RankedTaxon {
  rank?: string | null;
  rank_level?: number | null;
}

// Taxa whose rank isn't known, and anything below species, are never folded away
export const isMinorRank = ( { rank, rank_level: rankLevel }: RankedTaxon ): boolean => {
  if ( !rank || MAJOR_RANKS.has( rank.toLowerCase( ) ) ) return false;
  return typeof rankLevel !== "number" || rankLevel > SPECIES_LEVEL;
};

// One taxon in what observations/taxonomy returns, or the same made from local observations
export interface ObservedTaxonNode {
  id: number;
  name?: string;
  rank?: string;
  rank_level?: number;
  // Missing for the root
  parent_id?: number | null;
  direct_obs_count?: number;
}

export interface SpeciesTreeNode {
  taxon: ObservedTaxonNode;
  childIds: number[];
  // Counted like the species total elsewhere: a taxon identified no further than, say, genus
  // counts as one if nothing in it is identified further, and subspecies count as their species
  speciesCount: number;
}

export interface SpeciesTree {
  rootIds: number[];
  nodes: Map<number, SpeciesTreeNode>;
}

export function buildSpeciesTree( taxa: ObservedTaxonNode[] ): SpeciesTree {
  const taxaById = new Map( taxa.map( taxon => [taxon.id, taxon] ) );
  const childIdsByParent = new Map<number, number[]>( );
  const topIds: number[] = [];
  taxaById.forEach( ( { id, parent_id: parentId } ) => {
    if ( typeof parentId !== "number" || parentId === id || !taxaById.has( parentId ) ) {
      topIds.push( id );
      return;
    }
    const siblings = childIdsByParent.get( parentId );
    if ( siblings ) siblings.push( id );
    else childIdsByParent.set( parentId, [id] );
  } );

  const nodes = new Map<number, SpeciesTreeNode>( );

  // Most species first, then by name
  const sortIds = ( ids: number[] ) => ids.sort( ( a, b ) => (
    ( nodes.get( b )?.speciesCount ?? 0 ) - ( nodes.get( a )?.speciesCount ?? 0 )
    || ( taxaById.get( a )?.name ?? "" ).localeCompare( taxaById.get( b )?.name ?? "" )
  ) );

  // A minor rank is replaced by what's in it, so an order holds families directly
  const unfold = ( id: number ): number[] => {
    const node = nodes.get( id );
    return node && node.childIds.length > 0 && isMinorRank( node.taxon )
      ? node.childIds
      : [id];
  };

  // Children before their parents, so each node can use what its children worked out
  const visit = ( id: number ) => {
    const taxon = taxaById.get( id );
    if ( !taxon ) return;
    const directChildIds = childIdsByParent.get( id ) ?? [];
    directChildIds.forEach( visit );
    const isSpecies = typeof taxon.rank_level === "number" && taxon.rank_level <= SPECIES_LEVEL;
    const childrenCount = directChildIds.reduce(
      ( sum, childId ) => sum + ( nodes.get( childId )?.speciesCount ?? 0 ),
      0,
    );
    nodes.set( id, {
      taxon,
      childIds: sortIds( directChildIds.flatMap( unfold ) ),
      speciesCount: isSpecies || directChildIds.length === 0
        ? 1
        : childrenCount,
    } );
  };
  topIds.forEach( visit );

  // "Life" says nothing as a heading, so the kingdoms are the roots
  const rootIds = topIds.flatMap( id => {
    const node = nodes.get( id );
    return node?.taxon.rank_level === LIFE_LEVEL
      ? node.childIds
      : unfold( id );
  } );
  return { rootIds: sortIds( rootIds ), nodes };
}

export interface SpeciesTreeRow {
  node: SpeciesTreeNode;
  depth: number;
}

// The rows to draw, top to bottom, given which taxa are open
export function flattenSpeciesTree(
  tree: SpeciesTree,
  expandedIds: ReadonlySet<number>,
): SpeciesTreeRow[] {
  const rows: SpeciesTreeRow[] = [];
  const add = ( id: number, depth: number ) => {
    const node = tree.nodes.get( id );
    if ( !node ) return;
    rows.push( { node, depth } );
    if ( expandedIds.has( id ) ) node.childIds.forEach( childId => add( childId, depth + 1 ) );
  };
  tree.rootIds.forEach( id => add( id, 0 ) );
  return rows;
}

// Opening a taxon that holds only one other opens that too, down to where there's a choice
export function idsToExpand( tree: SpeciesTree, id: number ): number[] {
  const ids: number[] = [];
  let node = tree.nodes.get( id );
  while ( node && node.childIds.length > 0 ) {
    ids.push( node.taxon.id );
    node = node.childIds.length === 1
      ? tree.nodes.get( node.childIds[0] )
      : undefined;
  }
  return ids;
}
