import { fetchTaxaBasics } from "api/taxa";
import rollUpToSpecies from "components/WildlifeHotspots/rollUpToSpecies";

jest.mock( "api/taxa", ( ) => ( { fetchTaxaBasics: jest.fn( ) } ) );
const mockFetchTaxa = fetchTaxaBasics as jest.Mock;

const subspecies = {
  id: 11,
  name: "Junco hyemalis oreganus",
  preferred_common_name: "Oregon Junco",
  rank: "subspecies",
  rank_level: 5,
  ancestor_ids: [1, 9, 10, 11],
};
const species = {
  id: 10,
  name: "Junco hyemalis",
  preferred_common_name: "Dark-eyed Junco",
  rank: "species",
  rank_level: 10,
  ancestor_ids: [1, 9, 10],
};
const genus = {
  id: 9, name: "Junco", rank: "genus", rank_level: 20, ancestor_ids: [1, 9],
};

const rollUp = async ( taxa: object[] ) => (
  await rollUpToSpecies( taxa.map( taxon => ( { taxon } ) ), new AbortController( ).signal )
).map( ( { taxon } ) => taxon );

describe( "rollUpToSpecies", ( ) => {
  beforeEach( ( ) => mockFetchTaxa.mockReset( ) );

  it( "uses the species among the observations without a request", async ( ) => {
    expect( await rollUp( [subspecies, species, genus] ) ).toEqual( [species, species, genus] );
    expect( mockFetchTaxa ).not.toHaveBeenCalled( );
  } );

  it( "looks up a species that isn't among them", async ( ) => {
    mockFetchTaxa.mockResolvedValue( [species] );
    expect( await rollUp( [subspecies, subspecies] ) ).toEqual( [species, species] );
    expect( mockFetchTaxa ).toHaveBeenCalledTimes( 1 );
    expect( mockFetchTaxa.mock.calls[0][0] ).toEqual( [10] );
  } );

  it( "falls back on the scientific name if the lookup fails", async ( ) => {
    mockFetchTaxa.mockRejectedValue( new Error( "offline" ) );
    const [taxon] = await rollUp( [subspecies] );
    expect( taxon ).toMatchObject( { id: 10, name: "Junco hyemalis" } );
    expect( taxon ).not.toHaveProperty( "preferred_common_name" );
  } );
} );
