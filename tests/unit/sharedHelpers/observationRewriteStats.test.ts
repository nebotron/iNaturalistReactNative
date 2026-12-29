import hashString from "sharedHelpers/hashString";
import {
  recordObservationRewrite,
  takeObservationRewriteStats,
} from "sharedHelpers/observationRewriteStats";

// Observations are compared by a sample of their uuids
const uuids = Array.from( { length: 200 }, ( _, i ) => `obs-${i}` );
const sampled = uuids.filter( uuid => hashString( uuid ) % 4 === 0 );
const notSampled = uuids.filter( uuid => hashString( uuid ) % 4 !== 0 );

const payload = ( uuid: string ) => ( {
  uuid,
  quality_grade: "needs_id",
  user: { id: 1, observations_count: 10 },
  taxon: null as object | null,
  identifications: [
    { uuid: "a", user: { id: 2, login: "kestrel" } },
    { uuid: "b", user: { id: 3, login: "wren" } },
  ],
} );

const fieldsAfter = ( uuid: string, next: object ) => {
  recordObservationRewrite( "new", payload( uuid ) );
  takeObservationRewriteStats( );
  recordObservationRewrite( "changed", { ...payload( uuid ), ...next } );
  const { observationFields, observationsCompared } = takeObservationRewriteStats( );
  expect( observationsCompared ).toBe( 1 );
  return JSON.parse( observationFields );
};

describe( "observationRewriteStats", ( ) => {
  beforeEach( ( ) => { takeObservationRewriteStats( ); } );

  it( "counts observations by why they were written, then starts over", ( ) => {
    recordObservationRewrite( "new", payload( notSampled[0] ) );
    recordObservationRewrite( "unchanged", payload( notSampled[0] ) );
    recordObservationRewrite( "unchanged", payload( notSampled[1] ) );

    expect( JSON.parse( takeObservationRewriteStats( ).observations ) )
      .toEqual( { new: 1, unchanged: 2 } );
    expect( JSON.parse( takeObservationRewriteStats( ).observations ) ).toEqual( {} );
  } );

  it( "names nested fields that differ", ( ) => {
    expect( fieldsAfter( sampled[0], {
      user: { id: 1, observations_count: 11 },
      identifications: [
        { uuid: "a", user: { id: 2, login: "kestrel" } },
        { uuid: "b", user: { id: 3, login: "troglodytes" } },
      ],
    } ) ).toEqual( { "user.observations_count": 1, "identifications[].user.login": 1 } );
  } );

  it( "names a list whose length changed once", ( ) => {
    expect( fieldsAfter( sampled[1], {
      identifications: [{ uuid: "a", user: { id: 2, login: "kestrel" } }],
    } ) ).toEqual( { "identifications#": 1 } );
  } );

  it( "marks fields only one payload has", ( ) => {
    const uuid = sampled[2];
    recordObservationRewrite( "new", payload( uuid ) );
    const { user, ...withoutUser } = payload( uuid );
    recordObservationRewrite( "changed", { ...withoutUser, votes: [] } as { uuid: string } );
    expect( JSON.parse( takeObservationRewriteStats( ).observationFields ) )
      .toEqual( { "-user": 1, "+votes": 1 } );
    expect( user ).toBeDefined( );
  } );

  it( "names a field that went from nothing to something", ( ) => {
    expect( fieldsAfter( sampled[3], { taxon: { id: 5 } } ) ).toEqual( { taxon: 1 } );
  } );

  it( "leaves the fields of most observations alone", ( ) => {
    recordObservationRewrite( "new", payload( notSampled[0] ) );
    recordObservationRewrite( "changed", { ...payload( notSampled[0] ), uuid: notSampled[0] } );
    expect( takeObservationRewriteStats( ).observationsCompared ).toBe( 0 );
  } );
} );
