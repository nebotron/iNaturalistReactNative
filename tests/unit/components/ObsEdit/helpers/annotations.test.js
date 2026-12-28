import {
  applyChoices,
  getAnnotationTerms,
  getApplicableTerms,
  getChoices,
  isLocked,
  toggleChoice,
} from "components/ObsEdit/helpers/annotations";

const terms = getAnnotationTerms( key => key );
const term = id => terms.find( ( { id: termId } ) => termId === id );
const choice = ( termId, valueId ) => ( { termId, valueId } );
const toggle = ( choices, termId, valueId ) => toggleChoice(
  choices,
  term( termId ),
  term( termId ).values.find( ( { id } ) => id === valueId ),
);
const synced = ( termId, valueId ) => ( {
  uuid: `${termId}-${valueId}`,
  controlled_attribute_id: termId,
  controlled_value_id: valueId,
  _synced_at: new Date( ),
} );
const optionsFor = ( taxon, choices = [] ) => Object.fromEntries(
  getApplicableTerms( terms, taxon, choices )
    .map( ( { id, values } ) => [id, values.map( v => v.id )] ),
);

describe( "getApplicableTerms", ( ) => {
  it( "offers what applies to a bird", ( ) => {
    const options = optionsFor( { id: 3, ancestor_ids: [48460, 1, 2, 355675, 3] } );
    expect( options ).toEqual( {
      1: [7, 8, 2],
      17: [18, 19, 20],
      9: [10, 11, 20],
      22: [24, 23, 25, 26, 27, 30, 35],
    } );
  } );

  it( "offers what applies to a flowering tree", ( ) => {
    const options = optionsFor( {
      id: 47126000, ancestor_ids: [48460, 47126, 211194, 47125],
    } );
    expect( options ).toEqual( {
      9: [10, 11, 20],
      12: [15, 13, 14, 21],
      36: [37, 38, 39, 40],
    } );
  } );

  it( "offers a frog Larva and Not established", ( ) => {
    const options = optionsFor( { id: 20979, ancestor_ids: [48460, 1, 2, 355675, 20978, 20979] } );
    expect( options[1] ).toContain( 6 );
    expect( options[33] ).toEqual( [34] );
  } );

  it( "offers everything when the lineage is unknown", ( ) => {
    expect( Object.keys( optionsFor( null ) ) ).toHaveLength( 7 );
    expect( Object.keys( optionsFor( { id: 3 } ) ) ).toHaveLength( 7 );
  } );

  it( "keeps a choice that no longer applies, so it can be removed", ( ) => {
    const human = { id: 43583, ancestor_ids: [48460, 1, 43583] };
    expect( optionsFor( human ) ).toEqual( {} );
    expect( optionsFor( human, [choice( 22, 25 )] ) ).toEqual( { 22: [25] } );
  } );
} );

describe( "toggleChoice", ( ) => {
  it( "replaces the value of a term that takes only one", ( ) => {
    expect( toggle( [choice( 17, 20 ), choice( 9, 20 )], 17, 19 ) )
      .toEqual( [choice( 9, 20 ), choice( 17, 19 )] );
  } );

  it( "adds to a term that takes several, and removes again", ( ) => {
    const both = toggle( [choice( 22, 24 )], 22, 35 );
    expect( both ).toEqual( [choice( 22, 24 ), choice( 22, 35 )] );
    expect( toggle( both, 22, 24 ) ).toEqual( [choice( 22, 35 )] );
  } );

  it( "treats No flowers or fruits as ruling out the others", ( ) => {
    const none = toggle( [choice( 12, 13 ), choice( 12, 15 )], 12, 21 );
    expect( none ).toEqual( [choice( 12, 21 )] );
    expect( toggle( none, 12, 13 ) ).toEqual( [choice( 12, 13 )] );
  } );
} );

describe( "isLocked", ( ) => {
  const locked = ( choices, termId, valueId ) => isLocked(
    choices,
    term( termId ),
    term( termId ).values.find( ( { id } ) => id === valueId ),
  );

  it( "locks a whole term that takes one value, but not other terms", ( ) => {
    const theirs = [choice( 17, 18 )];
    expect( locked( theirs, 17, 18 ) ).toBe( true );
    expect( locked( theirs, 17, 19 ) ).toBe( true );
    expect( locked( theirs, 1, 2 ) ).toBe( false );
  } );

  it( "lets values be added next to someone else's unless one rules out the other", ( ) => {
    expect( locked( [choice( 12, 13 )], 12, 13 ) ).toBe( true );
    expect( locked( [choice( 12, 13 )], 12, 14 ) ).toBe( false );
    expect( locked( [choice( 12, 13 )], 12, 21 ) ).toBe( true );
    expect( locked( [choice( 12, 21 )], 12, 13 ) ).toBe( true );
  } );
} );

describe( "applyChoices", ( ) => {
  it( "marks a replaced annotation for removal and keeps the rest", ( ) => {
    // 99|100 stands for a term added to iNaturalist after this version
    const existing = [synced( 17, 18 ), synced( 1, 2 ), synced( 99, 100 )];
    const result = applyChoices( existing, toggle( getChoices( existing ), 17, 19 ) );
    expect( getChoices( result ) )
      .toEqual( [choice( 1, 2 ), choice( 99, 100 ), choice( 17, 19 )] );
    expect( result.find( a => a._pendingRemoval ).uuid ).toBe( "17-18" );
  } );

  it( "drops one never uploaded, and restores one removed and chosen again", ( ) => {
    expect( applyChoices( [{ ...synced( 22, 25 ), _synced_at: null }], [] ) ).toEqual( [] );
    const removed = applyChoices( [synced( 22, 25 )], [] );
    expect( getChoices( removed ) ).toEqual( [] );
    const restored = applyChoices( removed, [choice( 22, 25 )] );
    expect( getChoices( restored ) ).toEqual( [choice( 22, 25 )] );
    expect( restored[0].uuid ).toBe( "22-25" );
  } );
} );
