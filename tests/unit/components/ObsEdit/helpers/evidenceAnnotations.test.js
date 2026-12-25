import {
  getEvidenceTypeOptions,
  getEvidenceTypes,
  ORGANISM,
  setEvidenceTypes,
  toggleEvidenceType,
} from "components/ObsEdit/helpers/evidenceAnnotations";
import { EVIDENCE_TYPE } from "providers/ExploreContext";

const synced = ( termId, valueId ) => ( {
  uuid: `${termId}-${valueId}`,
  controlled_attribute_id: termId,
  controlled_value_id: valueId,
  _synced_at: new Date( ),
} );

describe( "getEvidenceTypes", ( ) => {
  it( "reads live, dead and unspecified organisms", ( ) => {
    expect( getEvidenceTypes( [synced( 22, 24 ), synced( 17, 18 )] ) )
      .toEqual( [EVIDENCE_TYPE.LIVE_ORGANISM] );
    expect( getEvidenceTypes( [synced( 17, 19 )] ) ).toEqual( [EVIDENCE_TYPE.DEAD_ORGANISM] );
    expect( getEvidenceTypes( [synced( 22, 24 )] ) ).toEqual( [ORGANISM] );
  } );

  it( "ignores other terms and removed annotations", ( ) => {
    expect( getEvidenceTypes( [
      synced( 1, 7 ),
      { ...synced( 22, 23 ), _pendingRemoval: true },
      { ...synced( 22, 25 ), _pending_deletion: true },
    ] ) ).toEqual( [] );
    expect( getEvidenceTypes( undefined ) ).toEqual( [] );
  } );
} );

describe( "getEvidenceTypeOptions", ( ) => {
  it( "offers what applies to the taxon", ( ) => {
    const bird = getEvidenceTypeOptions( { id: 3, ancestor_ids: [48460, 1, 2, 355675, 3] }, [] );
    expect( bird ).toEqual( expect.arrayContaining( [
      EVIDENCE_TYPE.LIVE_ORGANISM, EVIDENCE_TYPE.FEATHER, EVIDENCE_TYPE.BONE,
      EVIDENCE_TYPE.CONSTRUCTION,
    ] ) );
    [EVIDENCE_TYPE.HAIR, EVIDENCE_TYPE.MOLT, EVIDENCE_TYPE.GALL, EVIDENCE_TYPE.LEAFMINE]
      .forEach( type => expect( bird ).not.toContain( type ) );
  } );

  it( "offers everything when the lineage is unknown", ( ) => {
    expect( getEvidenceTypeOptions( null, [] ) ).toHaveLength( 12 );
    expect( getEvidenceTypeOptions( { id: 3 }, [] ) ).toHaveLength( 12 );
  } );

  it( "offers nothing for plants or people, except what's chosen already", ( ) => {
    const plant = { id: 47126, ancestor_ids: [48460, 47126] };
    expect( getEvidenceTypeOptions( plant, [] ) ).toEqual( [] );
    expect( getEvidenceTypeOptions( { id: 43583, ancestor_ids: [48460, 1, 43583] }, [] ) )
      .toEqual( [] );
    expect( getEvidenceTypeOptions( plant, [EVIDENCE_TYPE.SCAT] ) )
      .toEqual( [EVIDENCE_TYPE.SCAT] );
  } );
} );

describe( "toggleEvidenceType", ( ) => {
  it( "swaps live and dead but keeps other evidence", ( ) => {
    expect( toggleEvidenceType(
      [EVIDENCE_TYPE.LIVE_ORGANISM, EVIDENCE_TYPE.EGG],
      EVIDENCE_TYPE.DEAD_ORGANISM,
    ) ).toEqual( [EVIDENCE_TYPE.EGG, EVIDENCE_TYPE.DEAD_ORGANISM] );
  } );
} );

describe( "setEvidenceTypes", ( ) => {
  const pairs = annotations => annotations
    .filter( a => !a._pendingRemoval )
    .map( a => [a.controlled_attribute_id, a.controlled_value_id] );

  it( "keeps the organism annotation when live becomes dead", ( ) => {
    const result = setEvidenceTypes(
      [synced( 22, 24 ), synced( 17, 18 ), synced( 1, 2 )],
      [EVIDENCE_TYPE.DEAD_ORGANISM],
    );
    expect( pairs( result ) ).toEqual( [[22, 24], [1, 2], [17, 19]] );
    expect( result.find( a => a._pendingRemoval ).uuid ).toBe( "17-18" );
  } );

  it( "keeps 'cannot be determined' until alive or dead replaces it", ( ) => {
    const unknown = [synced( 17, 20 )];
    expect( pairs( setEvidenceTypes( unknown, [EVIDENCE_TYPE.SCAT] ) ) )
      .toEqual( [[17, 20], [22, 25]] );
    expect( pairs( setEvidenceTypes( unknown, [EVIDENCE_TYPE.LIVE_ORGANISM] ) ) )
      .toEqual( [[22, 24], [17, 18]] );
  } );

  it( "drops one never uploaded, and restores one removed and chosen again", ( ) => {
    const unsynced = { ...synced( 22, 25 ), _synced_at: null };
    expect( setEvidenceTypes( [unsynced], [] ) ).toEqual( [] );
    const removed = setEvidenceTypes( [synced( 22, 25 )], [] );
    expect( pairs( removed ) ).toEqual( [] );
    const restored = setEvidenceTypes( removed, [EVIDENCE_TYPE.SCAT] );
    expect( pairs( restored ) ).toEqual( [[22, 25]] );
    expect( restored[0].uuid ).toBe( "22-25" );
  } );
} );
