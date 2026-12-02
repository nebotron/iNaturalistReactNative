// Lays out the species poster: every species as a round photo sticker on the
// rim, joined to the center through a radial tree of their shared ancestors.
// Pure geometry, in the poster's own units; the view scales it to the screen.

export interface PosterPhoto {
  url: string;
  attribution: string;
  licenseCode: string;
}

export interface PosterSpecies {
  id: number;
  name: string;
  commonName?: string | null;
  iconicTaxonName?: string | null;
  // The species' lineage from the root, not including the species itself
  ancestorIds: number[];
  count: number;
  photo?: PosterPhoto | null;
}

export interface PosterLeaf {
  species: PosterSpecies;
  x: number;
  y: number;
  angle: number;
  diameter: number;
  color: string;
}

export interface PosterBranch {
  id: number;
  x: number;
  y: number;
  leafCount: number;
  isRoot: boolean;
  color: string;
}

export interface PosterEdge {
  key: string;
  path: string;
  color: string;
  width: number;
}

export interface PosterClade {
  id: number;
  // Along the outside of the stickers it groups
  arcPath: string;
  labelX: number;
  labelY: number;
  // Degrees, so the label runs along the arc and is never upside down
  labelRotation: number;
  color: string;
  leafCount: number;
  // Length of the arc the label sits on, so a name too long for it can be left off
  labelArcLength: number;
}

export interface PosterLayout {
  // The poster is a square this wide, centered on (0, 0)
  size: number;
  leaves: PosterLeaf[];
  branches: PosterBranch[];
  edges: PosterEdge[];
  clades: PosterClade[];
}

// iNaturalist's colors for the iconic taxa, as on the website
const ICONIC_COLORS: Record<string, string> = {
  plantae: "#73AC13",
  fungi: "#FF1493",
  protozoa: "#691776",
  chromista: "#993300",
  animalia: "#1E90FF",
  aves: "#1E90FF",
  mammalia: "#1E90FF",
  reptilia: "#1E90FF",
  amphibia: "#1E90FF",
  actinopterygii: "#1E90FF",
  mollusca: "#FF4500",
  insecta: "#FF4500",
  arachnida: "#FF4500",
};
export const MIXED_COLOR = "#8E8E8E";

export const iconicColor = ( iconicTaxonName?: string | null ) => (
  ICONIC_COLORS[( iconicTaxonName || "" ).toLowerCase( )] || MIXED_COLOR
);

// Sticker diameters, smallest (fewest observations) to largest
export const MIN_DIAMETER = 22;
export const MAX_DIAMETER = 48;
const GAP = 4;
// More species than this go on two staggered rings so the poster stays compact
const STAGGER_ABOVE = 24;
// Each sticker's share of the inner ring when staggered. Neighbors on one ring
// have another sticker between them, so they're this far apart at least
// when a small sticker sits between two big ones
const STAGGERED_SLOT = 0.7;
// How far out the outer ring is, in largest sticker diameters
const OUTER_RING_OFFSET = 0.9;
// Between the tips of the tree and the inner ring of stickers
const LEAD = 8;
const MIN_TREE_RADIUS = 120;
// Room each level of the tree needs at least
const LEVEL_SPACING = 14;
const CLADE_BAND_OFFSET = 12;
const CLADE_LABEL_OFFSET = 14;
// Room around the outside for the clade labels
const MARGIN = 90;
const ROOT = -1;

interface TreeNode {
  id: number;
  depth: number;
  children: TreeNode[];
  species?: PosterSpecies;
  leafCount: number;
  iconic: string | null | undefined;
  angle: number;
  radius: number;
}

const polar = ( angle: number, radius: number ) => ( {
  x: radius * Math.cos( angle ),
  y: radius * Math.sin( angle ),
} );

// Two decimals, and never -0
const round = ( n: number ) => Math.round( n * 100 ) / 100 || 0;

export const stickerDiameter = ( count: number, minCount: number, maxCount: number ) => {
  if ( maxCount <= minCount ) return MAX_DIAMETER;
  const t = ( Math.log( count ) - Math.log( minCount ) )
    / ( Math.log( maxCount ) - Math.log( minCount ) );
  return MIN_DIAMETER + ( MAX_DIAMETER - MIN_DIAMETER ) * Math.sqrt( Math.max( 0, t ) );
};

// The full tree of every lineage, under a synthetic root so species with
// different (or missing) roots still share one
const buildTree = ( species: PosterSpecies[] ): TreeNode => {
  const nodes = new Map<number, TreeNode>( );
  const node = ( id: number, depth: number ) => {
    let existing = nodes.get( id );
    if ( !existing ) {
      existing = {
        id, depth, children: [], leafCount: 0, iconic: undefined, angle: 0, radius: 0,
      };
      nodes.set( id, existing );
    }
    return existing;
  };
  const root = node( ROOT, 0 );
  const speciesIds = new Set( species.map( item => item.id ) );
  species.forEach( item => {
    // A taxon can't be its own ancestor, nor appear twice in one lineage
    const lineage = Array.from( new Set( item.ancestorIds.filter( id => id !== item.id ) ) );
    let parent = root;
    lineage.forEach( id => {
      // An ancestor that's also on the poster as a species stays a leaf
      if ( speciesIds.has( id ) ) return;
      const child = node( id, parent.depth + 1 );
      if ( !parent.children.includes( child ) ) parent.children.push( child );
      parent = child;
    } );
    const leaf = node( item.id, parent.depth + 1 );
    leaf.species = item;
    if ( !parent.children.includes( leaf ) ) parent.children.push( leaf );
  } );
  return root;
};

// Drops the ancestors with only one child, so the tree only branches where
// species actually diverge
const compress = ( node: TreeNode ): TreeNode => {
  let current = node;
  while ( !current.species && current.children.length === 1 ) {
    [current] = current.children;
  }
  current.children = current.children.map( compress );
  return current;
};

// Leaf counts and the iconic taxon all of a node's species share, if any
const summarize = ( node: TreeNode ) => {
  if ( node.species ) {
    node.leafCount = 1;
    node.iconic = node.species.iconicTaxonName || null;
    return;
  }
  node.children.forEach( summarize );
  node.leafCount = node.children.reduce( ( sum, child ) => sum + child.leafCount, 0 );
  const iconics = new Set( node.children.map( child => child.iconic ) );
  node.iconic = iconics.size === 1
    ? [...iconics][0]
    : null;
  // Bigger groups first, then a stable order so the poster doesn't reshuffle
  node.children.sort( ( a, b ) => b.leafCount - a.leafCount || a.id - b.id );
};

const leavesInOrder = ( node: TreeNode, out: TreeNode[] = [] ): TreeNode[] => {
  if ( node.species ) {
    out.push( node );
  } else {
    node.children.forEach( child => leavesInOrder( child, out ) );
  }
  return out;
};

const maxDepth = ( node: TreeNode ): number => (
  node.species
    ? node.depth
    : Math.max( ...node.children.map( maxDepth ) )
);

// SVG arc from one angle to another at a fixed radius
const arc = ( radius: number, from: number, to: number ) => {
  const end = polar( to, radius );
  const large = Math.abs( to - from ) > Math.PI
    ? 1
    : 0;
  const sweep = to > from
    ? 1
    : 0;
  const r = round( radius );
  return `A ${r} ${r} 0 ${large} ${sweep} ${round( end.x )} ${round( end.y )}`;
};

// The groups banded around the rim: the tree is split into smaller groups
// until each holds at most an eighth of the species, or only species, so the
// bands name groups at a useful level whatever the filters
const cladesOf = ( root: TreeNode, total: number ): TreeNode[] => {
  const threshold = Math.max( 3, Math.ceil( total / 8 ) );
  const out: TreeNode[] = [];
  const visit = ( node: TreeNode ) => {
    const splittable = !node.species
      && node.leafCount > threshold
      && node.children.some( child => !child.species );
    if ( splittable ) {
      node.children.forEach( visit );
    } else {
      out.push( node );
    }
  };
  visit( root );
  return out;
};

const layoutPoster = ( species: PosterSpecies[] ): PosterLayout => {
  if ( species.length === 0 ) {
    return {
      size: 0, leaves: [], branches: [], edges: [], clades: [],
    };
  }
  const root = compress( buildTree( species ) );
  summarize( root );
  const leafNodes = leavesInOrder( root );
  const total = leafNodes.length;

  const counts = species.map( item => Math.max( 1, item.count ) );
  const minCount = Math.min( ...counts );
  const maxCount = Math.max( ...counts );
  const diameters = new Map( leafNodes.map( leaf => [
    leaf.id,
    stickerDiameter( Math.max( 1, leaf.species!.count ), minCount, maxCount ),
  ] ) );

  const staggered = total > STAGGER_ABOVE;
  const slots = leafNodes.map( leaf => ( diameters.get( leaf.id )! + GAP ) * ( staggered
    ? STAGGERED_SLOT
    : 1 ) );
  const circumference = slots.reduce( ( sum, slot ) => sum + slot, 0 );
  const rootDepth = root.depth;
  const levels = Math.max( 1, maxDepth( root ) - rootDepth );
  const innerRing = Math.max(
    circumference / ( 2 * Math.PI ),
    Math.max( MIN_TREE_RADIUS, levels * LEVEL_SPACING ) + MAX_DIAMETER / 2 + LEAD,
  );
  const treeRadius = innerRing - MAX_DIAMETER / 2 - LEAD;
  const outerRing = innerRing + MAX_DIAMETER * OUTER_RING_OFFSET;
  const rim = ( staggered
    ? outerRing
    : innerRing ) + MAX_DIAMETER / 2;

  // Angles start at the top and run clockwise, each sticker in the middle of
  // its share of the circle
  const angleScale = ( 2 * Math.PI ) / circumference;
  let cursor = -Math.PI / 2;
  const halfSlotAngles = new Map<number, number>( );
  leafNodes.forEach( ( leaf, index ) => {
    const half = ( slots[index] * angleScale ) / 2;
    leaf.angle = cursor + half;
    halfSlotAngles.set( leaf.id, half );
    cursor += half * 2;
  } );

  const placeBranches = ( node: TreeNode ) => {
    if ( node.species ) return;
    node.children.forEach( placeBranches );
    node.angle = ( node.children[0].angle + node.children[node.children.length - 1].angle ) / 2;
    node.radius = node === root
      ? 0
      : treeRadius * ( ( node.depth - rootDepth ) / levels );
  };
  placeBranches( root );

  const leaves: PosterLeaf[] = [];
  const branches: PosterBranch[] = [];
  const edges: PosterEdge[] = [];
  const colorOf = ( node: TreeNode ) => ( node.iconic
    ? iconicColor( node.iconic )
    : MIXED_COLOR );

  leafNodes.forEach( ( leaf, index ) => {
    const ring = staggered && index % 2 === 1
      ? outerRing
      : innerRing;
    const { x, y } = polar( leaf.angle, ring );
    leaf.radius = ring - diameters.get( leaf.id )! / 2;
    leaves.push( {
      species: leaf.species!,
      x: round( x ),
      y: round( y ),
      angle: leaf.angle,
      diameter: round( diameters.get( leaf.id )! ),
      color: colorOf( leaf ),
    } );
  } );

  const visit = ( node: TreeNode, parent: TreeNode | null ) => {
    if ( parent ) {
      // Along the parent's ring to this node's angle, then straight out to it
      const start = polar( parent.angle, parent.radius );
      const end = polar( node.angle, node.radius );
      const path = parent.radius > 0
        ? `M ${round( start.x )} ${round( start.y )} `
          + `${arc( parent.radius, parent.angle, node.angle )} `
          + `L ${round( end.x )} ${round( end.y )}`
        : `M 0 0 L ${round( end.x )} ${round( end.y )}`;
      edges.push( {
        key: `${parent.id}-${node.id}`,
        path,
        color: colorOf( node ),
        width: round( 0.8 + 2.4 * Math.sqrt( node.leafCount / total ) ),
      } );
    }
    if ( !node.species ) {
      const { x, y } = polar( node.angle, node.radius );
      branches.push( {
        id: node.id,
        x: round( x ),
        y: round( y ),
        leafCount: node.leafCount,
        isRoot: node === root,
        color: colorOf( node ),
      } );
      node.children.forEach( child => visit( child, node ) );
    }
  };
  visit( root, null );

  const cladeNodes = cladesOf( root, total );
  const clades: PosterClade[] = cladeNodes.length < 2
    ? []
    : cladeNodes.filter( node => !node.species ).map( node => {
      const nodeLeaves = leavesInOrder( node );
      const first = nodeLeaves[0];
      const last = nodeLeaves[nodeLeaves.length - 1];
      // Short of the slot edges, so neighboring bands don't touch
      const from = first.angle - halfSlotAngles.get( first.id )! * 0.7;
      const to = last.angle + halfSlotAngles.get( last.id )! * 0.7;
      const bandRadius = rim + CLADE_BAND_OFFSET;
      const start = polar( from, bandRadius );
      const mid = ( from + to ) / 2;
      const label = polar( mid, bandRadius + CLADE_LABEL_OFFSET );
      let rotation = ( mid * 180 ) / Math.PI + 90;
      // On the lower half the text would be upside down, so turn it around
      const normalized = ( ( rotation % 360 ) + 360 ) % 360;
      if ( normalized > 90 && normalized < 270 ) rotation += 180;
      return {
        id: node.id,
        arcPath: `M ${round( start.x )} ${round( start.y )} ${arc( bandRadius, from, to )}`,
        labelX: round( label.x ),
        labelY: round( label.y ),
        labelRotation: round( rotation ),
        color: colorOf( node ),
        leafCount: node.leafCount,
        labelArcLength: round( ( to - from ) * ( bandRadius + CLADE_LABEL_OFFSET ) ),
      };
    } );

  return {
    size: round( 2 * ( rim + CLADE_BAND_OFFSET + MARGIN ) ),
    leaves,
    branches,
    edges,
    clades,
  };
};

export default layoutPoster;

// Roughly how wide a label is, for fitting labels without measuring text
export const labelWidth = ( text: string, fontSize: number ) => text.length * fontSize * 0.56;

export const CLADE_FONT_SIZE = 13;

export const cladeLabelFits = ( clade: PosterClade, name: string ) => (
  labelWidth( name, CLADE_FONT_SIZE ) <= clade.labelArcLength
);

// The groups worth naming in the tree: the center, and any holding a fair
// share of the species
const labelableBranches = ( layout: PosterLayout ) => {
  const minLeaves = Math.max( 3, Math.ceil( layout.leaves.length / 25 ) );
  return layout.branches.filter( branch => branch.id > 0
    && ( branch.isRoot || branch.leafCount >= minLeaves ) );
};

export interface PosterLabel {
  id: number;
  x: number;
  y: number;
  fontSize: number;
  text: string;
  color: string;
}

// Names for the tree's bigger groups, the biggest first, leaving out any that
// would run into one already placed
export const branchLabels = (
  layout: PosterLayout,
  nameOf: ( id: number ) => string,
): PosterLabel[] => {
  const total = layout.leaves.length;
  const placed: PosterLabel[] = [];
  const box = ( label: PosterLabel ) => {
    const halfWidth = labelWidth( label.text, label.fontSize ) / 2;
    return {
      left: label.x - halfWidth,
      right: label.x + halfWidth,
      top: label.y - label.fontSize,
      bottom: label.y + 2,
    };
  };
  labelableBranches( layout )
    .sort( ( a, b ) => b.leafCount - a.leafCount )
    .forEach( branch => {
      const text = nameOf( branch.id );
      if ( !text ) return;
      const label = {
        id: branch.id,
        // Just above the branch point
        x: branch.x,
        y: branch.y - 4,
        fontSize: round( 8 + 10 * Math.sqrt( branch.leafCount / total ) ),
        text,
        color: branch.color,
      };
      const mine = box( label );
      const collides = placed.some( other => {
        const theirs = box( other );
        return mine.left < theirs.right && mine.right > theirs.left
          && mine.top < theirs.bottom && mine.bottom > theirs.top;
      } );
      if ( !collides ) placed.push( label );
    } );
  return placed;
};

// The groups whose names the poster may show, to fetch before they're known
export const namedGroupIds = ( layout: PosterLayout ): number[] => Array.from( new Set( [
  ...labelableBranches( layout ).map( branch => branch.id ),
  ...layout.clades.map( clade => clade.id ),
] ) );
