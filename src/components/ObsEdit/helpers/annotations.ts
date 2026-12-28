import type { TFunction } from "i18next";
import Annotation from "realmModels/Annotation";
import type { RealmAnnotationPojo } from "realmModels/types";

interface AnnotatedTaxon {
  id?: number;
  ancestor_ids?: ArrayLike<number> | null;
}

// Taxa the server accepts something for. No `only` means any.
interface TaxonLimits {
  only?: number[];
  except?: number[];
}

export interface AnnotationValue extends TaxonLimits {
  id: number;
  label: string;
  // Rules out the term's other values, e.g. No flowers or fruits
  blocking?: boolean;
}

export interface AnnotationTerm extends TaxonLimits {
  id: number;
  label: string;
  // Whether an observation can have several of its values at once
  multivalued?: boolean;
  values: AnnotationValue[];
}

// A term's id and one of its values' ids. Both are needed, as Alive or Dead
// and Sex share the value Cannot Be Determined.
export interface AnnotationChoice {
  termId: number;
  valueId: number;
}

const ANIMALIA = 1;
const PLANTAE = 47126;
const ANGIOSPERMAE = 47125;
const HUMANS = 43583;
const AMPHIBIA = 20978;
const REPTILIA = 26036;

// Every annotation iNaturalist has, from
// https://api.inaturalist.org/v1/controlled_terms. Kept here so they can be
// chosen offline.
export const getAnnotationTerms = ( t: TFunction ): AnnotationTerm[] => [
  {
    id: 1,
    label: t( "Life-stage--annotation" ),
    only: [ANIMALIA],
    except: [HUMANS],
    values: [
      {
        id: 7, label: t( "Egg--life-stage" ), except: [848317],
      },
      {
        id: 6,
        label: t( "Larva--life-stage" ),
        only: [
          AMPHIBIA, 47208, 47822, 47201, 47157, 49369, 47864, 48763, 47794, 83204, 83202, 62164,
        ],
      },
      {
        id: 5,
        label: t( "Nymph--life-stage" ),
        only: [
          47793, 81769, 56834, 47744, 47792, 47651, 47504, 48011, 48112, 53795, 47198, 83187,
          83201, 83200,
        ],
      },
      {
        id: 4,
        label: t( "Pupa--life-stage" ),
        only: [47208, 48763, 49369, 47157, 47822, 47201, 62164, 47864, 83204, 83202, 47794],
      },
      { id: 16, label: t( "Subimago--life-stage" ), only: [48011] },
      { id: 3, label: t( "Teneral--life-stage" ), only: [47792, 50190] },
      {
        id: 8, label: t( "Juvenile--life-stage" ), except: [184884],
      },
      { id: 2, label: t( "Adult--life-stage" ) },
    ],
  },
  {
    id: 17,
    label: t( "Alive-or-dead--annotation" ),
    only: [ANIMALIA],
    except: [HUMANS],
    values: [
      { id: 18, label: t( "Alive--annotation" ) },
      { id: 19, label: t( "Dead--annotation" ) },
      { id: 20, label: t( "Cannot-be-determined--annotation" ) },
    ],
  },
  {
    id: 9,
    label: t( "Sex--annotation" ),
    except: [47170, 333586, 131236, 63081, 47113, 67333, 151817, HUMANS],
    values: [
      { id: 10, label: t( "Female--sex" ) },
      { id: 11, label: t( "Male--sex" ) },
      { id: 20, label: t( "Cannot-be-determined--annotation" ) },
    ],
  },
  {
    id: 22,
    label: t( "Evidence-of-presence--annotation" ),
    multivalued: true,
    except: [HUMANS, PLANTAE],
    values: [
      { id: 24, label: t( "Organism--evidence" ), only: [ANIMALIA] },
      { id: 23, label: t( "Feather--evidence" ), only: [3] },
      { id: 25, label: t( "Scat--evidence" ), only: [ANIMALIA] },
      { id: 26, label: t( "Track--evidence" ), only: [ANIMALIA] },
      { id: 27, label: t( "Bone--evidence" ), only: [355675] },
      { id: 28, label: t( "Molt--evidence" ), only: [REPTILIA, 47120] },
      {
        id: 29,
        label: t( "Gall--evidence" ),
        except: [
          47167, 54743, 48341, 47380, 2, 47549, 51508, 47534, 85493, 47115, 47118, 47792, 48717,
          48708, 55013, 55115, 48112, 48445, 48427, 48419, 48222,
        ],
      },
      {
        id: 30, label: t( "Egg--evidence" ), only: [ANIMALIA], except: [848320],
      },
      { id: 31, label: t( "Hair--evidence" ), only: [40151] },
      {
        id: 32,
        label: t( "Leafmine--evidence" ),
        only: [47158],
        except: [
          47792, 81769, 47793, 48011, 48112, 49369, 47864, 48763, 53795, 47651, 47504, 83187,
          47794, 83204, 83202, 83201, 62164, 83200, 56834, 47744, 55699, 461443, 48301,
        ],
      },
      { id: 35, label: t( "Construction-nest-web-burrow--evidence" ), only: [ANIMALIA] },
    ],
  },
  {
    id: 12,
    label: t( "Flowers-and-fruits--annotation" ),
    multivalued: true,
    only: [ANGIOSPERMAE],
    values: [
      { id: 15, label: t( "Flower-buds--annotation" ) },
      { id: 13, label: t( "Flowers--annotation" ) },
      { id: 14, label: t( "Fruits-or-seeds--annotation" ) },
      { id: 21, label: t( "No-flowers-or-fruits--annotation" ), blocking: true },
    ],
  },
  {
    id: 36,
    label: t( "Leaves--annotation" ),
    multivalued: true,
    only: [211194],
    values: [
      { id: 37, label: t( "Breaking-leaf-buds--annotation" ) },
      { id: 38, label: t( "Green-leaves--annotation" ) },
      { id: 39, label: t( "Colored-leaves--annotation" ) },
      { id: 40, label: t( "No-live-leaves--annotation" ), blocking: true },
    ],
  },
  {
    id: 33,
    label: t( "Established--annotation" ),
    only: [REPTILIA, AMPHIBIA],
    values: [{ id: 34, label: t( "Not-established--annotation" ) }],
  },
];

export const isChosen = ( choices: AnnotationChoice[], termId: number, valueId: number ) => (
  choices.some( choice => choice.termId === termId && choice.valueId === valueId )
);

const isApplicable = ( { only, except }: TaxonLimits, taxon?: AnnotatedTaxon | null ) => {
  // Without a lineage there's nothing to rule out, and the server accepts any
  // annotation for an observation with no taxon
  if ( !taxon?.ancestor_ids?.length ) return true;
  const lineage = [...Array.from( taxon.ancestor_ids ), taxon.id];
  return ( !only || only.some( id => lineage.includes( id ) ) )
    && !except?.some( id => lineage.includes( id ) );
};

export const getChoices = (
  annotations: RealmAnnotationPojo[] | null | undefined,
): AnnotationChoice[] => ( annotations || [] )
  .filter( annotation => Annotation.isActive( annotation ) )
  .map( annotation => ( {
    termId: annotation.controlled_attribute_id,
    valueId: annotation.controlled_value_id,
  } ) );

// The terms and values that apply to the taxon, plus any already chosen so
// they can be removed
export const getApplicableTerms = (
  terms: AnnotationTerm[],
  taxon: AnnotatedTaxon | null | undefined,
  choices: AnnotationChoice[],
): AnnotationTerm[] => terms
  .map( term => ( {
    ...term,
    values: term.values.filter( value => isChosen( choices, term.id, value.id )
      || ( isApplicable( term, taxon ) && isApplicable( value, taxon ) ) ),
  } ) )
  .filter( term => term.values.length > 0 );

export const toggleChoice = (
  choices: AnnotationChoice[],
  term: AnnotationTerm,
  value: AnnotationValue,
): AnnotationChoice[] => {
  if ( isChosen( choices, term.id, value.id ) ) {
    return choices.filter(
      ( { termId, valueId } ) => termId !== term.id || valueId !== value.id,
    );
  }
  const canStay = ( valueId: number ) => term.multivalued
    && !value.blocking
    && !term.values.find( v => v.id === valueId )?.blocking;
  return [
    ...choices.filter( choice => choice.termId !== term.id || canStay( choice.valueId ) ),
    { termId: term.id, valueId: value.id },
  ];
};

// Whether choosing or clearing a value would touch a choice that has to stay,
// i.e. someone else's
export const isLocked = (
  lockedChoices: AnnotationChoice[],
  term: AnnotationTerm,
  value: AnnotationValue,
): boolean => {
  const after = toggleChoice( lockedChoices, term, value );
  return lockedChoices.some( ( { termId, valueId } ) => !isChosen( after, termId, valueId ) );
};

export const getChosenTerms = ( terms: AnnotationTerm[], choices: AnnotationChoice[] ) => terms
  .map( ( { id, label, values } ) => ( {
    id,
    label,
    value: values
      .filter( value => isChosen( choices, id, value.id ) )
      .map( value => value.label )
      .join( ", " ),
  } ) )
  .filter( ( { value } ) => value );

// e.g. "Life stage: Adult; Sex: Female"
export const describeChoices = (
  terms: AnnotationTerm[],
  choices: AnnotationChoice[],
) => getChosenTerms( terms, choices )
  .map( ( { label, value } ) => `${label}: ${value}` )
  .join( "; " );

// Choices start out as everything on the observation (getChoices), so ones
// this version of the app doesn't know about are kept
export const applyChoices = (
  annotations: RealmAnnotationPojo[] | null | undefined,
  choices: AnnotationChoice[],
): RealmAnnotationPojo[] => {
  const existing = annotations || [];
  const kept = existing.flatMap( ( annotation ): RealmAnnotationPojo[] => {
    if ( isChosen(
      choices,
      annotation.controlled_attribute_id,
      annotation.controlled_value_id,
    ) ) {
      return [{ ...annotation, _pendingRemoval: undefined, _pending_deletion: undefined }];
    }
    // The server still has to be told about removing one it knows of
    return annotation._synced_at
      ? [{ ...annotation, _pendingRemoval: true }]
      : [];
  } );
  const added = choices
    .filter( ( { termId, valueId } ) => !existing.some(
      annotation => annotation.controlled_attribute_id === termId
        && annotation.controlled_value_id === valueId,
    ) )
    .map( ( { termId, valueId } ) => Annotation.new( termId, valueId ) );
  return [...kept, ...added];
};
