import { fetchSpeciesCounts } from "api/observations";
import { fetchTaxaBasics } from "api/taxa";
import {
  localCounts, withCurrentTaxa, withoutLocallyRare,
} from "components/AudioId/audioIdLocalSpecies";
import type { AudioIdSetup } from "components/AudioId/audioIdModel";

jest.mock( "api/observations", ( ) => ( {
  fetchSpeciesCounts: jest.fn( ),
} ) );

jest.mock( "api/taxa", ( ) => ( {
  fetchTaxaBasics: jest.fn( ),
} ) );

const mockFetchTaxa = fetchTaxaBasics as jest.Mock;
const mockFetch = fetchSpeciesCounts as jest.Mock;

const setupOf = ( species: AudioIdSetup["species"] ): AudioIdSetup => ( {
  outputs: species.map( ( _sp, i ) => i * 10 ),
  species,
  occurrence: species.map( ( ) => 0.5 ),
  located: true,
  location: null,
} );

const bird = ( taxonId: number, modelName?: string, split = false ) => ( {
  name: `bird ${taxonId}`, commonName: "", taxonId, bird: true, modelName, split,
} );
const mammal = ( taxonId: number ) => ( {
  name: `mammal ${taxonId}`, commonName: "", taxonId, bird: false,
} );

// 100,000 bird observations: 1 is common, 2 has 5 (under 10 per 100,000)
const COUNTS = {
  Aves: { 1: 99995, 2: 5 },
  Mammalia: { 10: 20000 },
  Amphibia: { 20: 20000 },
  Insecta: { 30: 20000 },
};

describe( "withoutLocallyRare", ( ) => {
  it( "leaves out species rarely observed nearby, keeping their outputs aligned", ( ) => {
    const setup = setupOf( [bird( 1 ), bird( 2 ), mammal( 10 )] );
    const local = withoutLocallyRare( setup, COUNTS );
    expect( local.species.map( sp => sp.taxonId ) ).toEqual( [1, 10] );
    expect( local.outputs ).toEqual( [0, 20] );
    expect( local.occurrence ).toHaveLength( 2 );
  } );

  it( "leaves out species nobody has observed nearby", ( ) => {
    const local = withoutLocallyRare( setupOf( [bird( 1 ), bird( 3 ), mammal( 11 )] ), COUNTS );
    expect( local.species.map( sp => sp.taxonId ) ).toEqual( [1] );
  } );

  it( "leaves nothing out where few people observe", ( ) => {
    const counts = { ...COUNTS, Aves: { 1: 9000, 2: 1 } };
    const setup = setupOf( [bird( 2 ), bird( 3 )] );
    expect( withoutLocallyRare( setup, counts ) ).toBe( setup );
  } );

  it( "keeps species mapped through an iNaturalist split", ( ) => {
    const local = withoutLocallyRare( setupOf( [bird( 2, "Split name", true )] ), COUNTS );
    expect( local.species ).toHaveLength( 1 );
  } );

  it( "keeps species iNaturalist has no taxon for, which nobody can observe", ( ) => {
    const setup = setupOf( [bird( 1 ), bird( -5 )] );
    expect( withoutLocallyRare( setup, COUNTS ) ).toBe( setup );
  } );

  it( "checks a species BirdNET has under several names like any other", ( ) => {
    const setup = setupOf( [bird( 1, "Lumped name" ), bird( 2, "Rare lumped name" )] );
    const local = withoutLocallyRare( setup, COUNTS );
    expect( local.species.map( sp => sp.taxonId ) ).toEqual( [1] );
  } );

  it( "keeps a species missing from a full page unless even the last one is rare", ( ) => {
    const full: Record<string, number> = {};
    for ( let i = 0; i < 500; i += 1 ) full[1000 + i] = 2000;
    const counts = { ...COUNTS, Aves: full };
    const setup = setupOf( [bird( 3 )] );
    expect( withoutLocallyRare( setup, counts ) ).toBe( setup );
    full[1000] = 1;
    expect( withoutLocallyRare( setup, counts ).species ).toHaveLength( 0 );
  } );
} );

describe( "withCurrentTaxa", ( ) => {
  const taxa = [
    {
      id: 101, name: "Troglodytes pacificus", is_active: false, current_synonymous_taxon_ids: [1],
    },
    {
      id: 102, name: "Split up", is_active: false, current_synonymous_taxon_ids: [1, 2],
    },
    {
      id: 103, name: "Just not here", is_active: true, current_synonymous_taxon_ids: null,
    },
    { id: 1, name: "Nannus pacificus", is_active: true },
  ];
  beforeEach( ( ) => {
    mockFetchTaxa.mockReset( );
    mockFetchTaxa.mockImplementation( ( ids: number[] ) => Promise.resolve(
      taxa.filter( taxon => ids.includes( taxon.id ) ),
    ) );
  } );

  it( "leaves species alone when offline", async ( ) => {
    mockFetchTaxa.mockResolvedValue( null );
    const setup = setupOf( [bird( 101 )] );
    expect( await withCurrentTaxa( setup, COUNTS ) ).toBe( setup );
  } );

  it( "keeps a likely species whose taxon was retired, under its current one", async ( ) => {
    const setup = setupOf( [bird( 1 ), bird( 101 ), bird( 102 ), bird( 103 )] );
    const current = await withCurrentTaxa( setup, COUNTS );
    expect( mockFetchTaxa.mock.calls[0][0] ).toEqual( [101, 102, 103] );
    expect( current.species[1] ).toMatchObject( {
      taxonId: 1, name: "Nannus pacificus", modelName: "bird 101",
    } );
    expect( withoutLocallyRare( current, COUNTS ).outputs ).toEqual( [0, 10] );

    mockFetchTaxa.mockClear( );
    await withCurrentTaxa( setup, COUNTS );
    expect( mockFetchTaxa ).not.toHaveBeenCalled( );
  } );

  it( "doesn't look up species unlikely here", async ( ) => {
    const setup = { ...setupOf( [bird( 101 )] ), occurrence: [0.05] };
    expect( await withCurrentTaxa( setup, COUNTS ) ).toBe( setup );
    expect( mockFetchTaxa ).not.toHaveBeenCalled( );
  } );
} );

describe( "localCounts", ( ) => {
  beforeEach( ( ) => mockFetch.mockReset( ) );

  it( "fetches each group's counts once per place and reuses them offline", async ( ) => {
    mockFetch.mockImplementation( ( { iconic_taxa: group } ) => Promise.resolve( {
      results: group === "Aves"
        ? [{ count: 7, taxon: { id: 1 } }]
        : [],
    } ) );
    const counts = await localCounts( 47.61, -122.33 );
    expect( counts?.Aves ).toEqual( { 1: 7 } );
    expect( mockFetch ).toHaveBeenCalledTimes( 4 );
    expect( mockFetch.mock.calls[0][0] ).toMatchObject( { lat: 47.6, lng: -122.3, radius: 50 } );

    mockFetch.mockRejectedValue( new Error( "offline" ) );
    expect( ( await localCounts( 47.64, -122.31 ) )?.Aves ).toEqual( { 1: 7 } );
    expect( mockFetch ).toHaveBeenCalledTimes( 4 );
  } );

  it( "returns null offline for a place never fetched", async ( ) => {
    mockFetch.mockRejectedValue( new Error( "offline" ) );
    expect( await localCounts( 10, 10 ) ).toBeNull( );
  } );
} );
