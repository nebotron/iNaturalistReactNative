import {
  ALIVE_OR_DEAD_TERM_ID,
  EVIDENCE_OF_PRESENCE_TERM_ID,
  EVIDENCE_TERM_VALUE_IDS,
  ORGANISM_TERM_VALUE_ID,
} from "components/Explore/helpers/evidenceTypes";
import { EVIDENCE_TYPE } from "providers/ExploreContext";
import Annotation from "realmModels/Annotation";
import type { RealmAnnotationPojo } from "realmModels/types";

// An organism nobody has marked as alive or dead
export const ORGANISM = "ORGANISM";

export type EvidenceAnnotationType
  = Exclude<EVIDENCE_TYPE, EVIDENCE_TYPE.UNKNOWN> | typeof ORGANISM;

interface EvidenceTaxon {
  id?: number;
  ancestor_ids?: ArrayLike<number> | null;
}

type TermAndValue = [number, number];

const ORGANISM_TYPES: EvidenceAnnotationType[] = [
  EVIDENCE_TYPE.LIVE_ORGANISM,
  EVIDENCE_TYPE.DEAD_ORGANISM,
  ORGANISM,
];

const ANIMALIA = 1;
const PLANTAE = 47126;
const HUMANS = 43583;

// Which taxa the server accepts each value for, from
// https://api.inaturalist.org/v1/controlled_terms. No `only` means all life.
const TAXA: Record<EvidenceAnnotationType, { only?: number[]; except?: number[] }> = {
  [EVIDENCE_TYPE.LIVE_ORGANISM]: { only: [ANIMALIA] },
  [EVIDENCE_TYPE.DEAD_ORGANISM]: { only: [ANIMALIA] },
  [ORGANISM]: { only: [ANIMALIA] },
  [EVIDENCE_TYPE.FEATHER]: { only: [3] },
  [EVIDENCE_TYPE.SCAT]: { only: [ANIMALIA] },
  [EVIDENCE_TYPE.TRACK]: { only: [ANIMALIA] },
  [EVIDENCE_TYPE.BONE]: { only: [355675] },
  [EVIDENCE_TYPE.MOLT]: { only: [26036, 47120] },
  [EVIDENCE_TYPE.GALL]: {
    except: [
      47167, 54743, 48341, 47380, 2, 47549, 51508, 47534, 85493, 47115, 47118, 47792, 48717,
      48708, 55013, 55115, 48112, 48445, 48427, 48419, 48222,
    ],
  },
  [EVIDENCE_TYPE.EGG]: { only: [ANIMALIA], except: [848320] },
  [EVIDENCE_TYPE.HAIR]: { only: [40151] },
  [EVIDENCE_TYPE.LEAFMINE]: {
    only: [47158],
    except: [
      47792, 81769, 47793, 48011, 48112, 49369, 47864, 48763, 53795, 47651, 47504, 83187, 47794,
      83204, 83202, 83201, 62164, 83200, 56834, 47744, 55699, 461443, 48301,
    ],
  },
  [EVIDENCE_TYPE.CONSTRUCTION]: { only: [ANIMALIA] },
};

const EVIDENCE_ANNOTATION_TYPES = Object.keys( TAXA ) as EvidenceAnnotationType[];

const isApplicable = ( type: EvidenceAnnotationType, taxon?: EvidenceTaxon | null ) => {
  // Without a lineage there's nothing to rule out, and the server accepts any
  // evidence for an observation with no taxon
  if ( !taxon?.ancestor_ids?.length ) return true;
  const lineage = [...Array.from( taxon.ancestor_ids ), taxon.id];
  const { only, except = [] } = TAXA[type];
  return ( !only || only.some( id => lineage.includes( id ) ) )
    && ![PLANTAE, HUMANS, ...except].some( id => lineage.includes( id ) );
};

const annotationsForType = ( type: EvidenceAnnotationType ): TermAndValue[] => {
  const organism: TermAndValue = [EVIDENCE_OF_PRESENCE_TERM_ID, ORGANISM_TERM_VALUE_ID];
  if ( type === ORGANISM ) return [organism];
  const valueId = EVIDENCE_TERM_VALUE_IDS[type];
  return ORGANISM_TYPES.includes( type )
    ? [organism, [ALIVE_OR_DEAD_TERM_ID, valueId]]
    : [[EVIDENCE_OF_PRESENCE_TERM_ID, valueId]];
};

export const getEvidenceTypes = (
  annotations: RealmAnnotationPojo[] | null | undefined,
): EvidenceAnnotationType[] => {
  const valueIds = ( annotations || [] )
    .filter( annotation => Annotation.isActive( annotation )
      && [EVIDENCE_OF_PRESENCE_TERM_ID, ALIVE_OR_DEAD_TERM_ID]
        .includes( annotation.controlled_attribute_id ) )
    .map( annotation => annotation.controlled_value_id );
  const types = EVIDENCE_ANNOTATION_TYPES.filter(
    type => type !== ORGANISM && valueIds.includes( EVIDENCE_TERM_VALUE_IDS[type] ),
  );
  return valueIds.includes( ORGANISM_TERM_VALUE_ID )
    && !types.some( type => ORGANISM_TYPES.includes( type ) )
    ? [ORGANISM, ...types]
    : types;
};

// Those that apply to the taxon, plus any already chosen so they can be removed
export const getEvidenceTypeOptions = (
  taxon: EvidenceTaxon | null | undefined,
  selected: EvidenceAnnotationType[],
): EvidenceAnnotationType[] => EVIDENCE_ANNOTATION_TYPES.filter(
  type => selected.includes( type ) || ( type !== ORGANISM && isApplicable( type, taxon ) ),
);

// An organism is alive or dead, so choosing one replaces the other
export const toggleEvidenceType = (
  selected: EvidenceAnnotationType[],
  type: EvidenceAnnotationType,
): EvidenceAnnotationType[] => {
  if ( selected.includes( type ) ) return selected.filter( t => t !== type );
  const kept = ORGANISM_TYPES.includes( type )
    ? selected.filter( t => !ORGANISM_TYPES.includes( t ) )
    : selected;
  return [...kept, type];
};

export const setEvidenceTypes = (
  annotations: RealmAnnotationPojo[] | null | undefined,
  types: EvidenceAnnotationType[],
): RealmAnnotationPojo[] => {
  const wanted = types.flatMap( annotationsForType );
  const isWanted = ( annotation: RealmAnnotationPojo ) => wanted.some(
    ( [termId, valueId] ) => annotation.controlled_attribute_id === termId
      && annotation.controlled_value_id === valueId,
  );
  const wantsAliveOrDead = wanted.some( ( [termId] ) => termId === ALIVE_OR_DEAD_TERM_ID );
  // Leaves alone what the choices can't express: other terms such as Life
  // Stage, and "cannot be determined" unless alive or dead is replacing it
  const isManaged = ( { controlled_attribute_id: termId, controlled_value_id: valueId }:
    RealmAnnotationPojo ) => termId === EVIDENCE_OF_PRESENCE_TERM_ID
    || ( termId === ALIVE_OR_DEAD_TERM_ID
      && ( wantsAliveOrDead || Object.values( EVIDENCE_TERM_VALUE_IDS ).includes( valueId ) ) );

  const existing = annotations || [];
  const kept = existing.flatMap( annotation => {
    if ( !isManaged( annotation ) ) return [annotation];
    if ( isWanted( annotation ) ) {
      return [{ ...annotation, _pendingRemoval: undefined, _pending_deletion: undefined }];
    }
    // The server still has to be told about removing one it knows of
    return annotation._synced_at
      ? [{ ...annotation, _pendingRemoval: true }]
      : [];
  } );
  const added = wanted
    .filter( ( [termId, valueId], index ) => !existing.some(
      annotation => annotation.controlled_attribute_id === termId
        && annotation.controlled_value_id === valueId,
    ) && wanted.findIndex( ( [t, v] ) => t === termId && v === valueId ) === index )
    .map( ( [termId, valueId] ) => Annotation.new( termId, valueId ) );
  return [...kept, ...added];
};
