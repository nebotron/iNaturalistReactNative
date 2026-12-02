import { fetchSpeciesCounts } from "api/observations";
import { fetchTaxaBasics } from "api/taxa";
import { fetchPosterSpecies } from "components/Explore/hooks/usePosterSpecies";

jest.mock( "api/observations", ( ) => ( {
  fetchSpeciesCounts: jest.fn( ),
} ) );
jest.mock( "api/taxa", ( ) => ( {
  fetchTaxaBasics: jest.fn( ),
} ) );

const mockFetchSpeciesCounts = fetchSpeciesCounts as jest.Mock;
const mockFetchTaxaBasics = fetchTaxaBasics as jest.Mock;

const photo = ( id: number, licenseCode: string | null ) => ( {
  url: `https://static.inaturalist.org/photos/${id}/square.jpg`,
  attribution: `(c) photographer ${id}`,
  license_code: licenseCode,
} );

const result = ( id: number, defaultPhoto: ReturnType<typeof photo> | null ) => ( {
  count: 3,
  taxon: {
    id,
    name: `Species ${id}`,
    preferred_common_name: `Common ${id}`,
    iconic_taxon_name: "Aves",
    ancestor_ids: [48460, 1, 3, id],
    default_photo: defaultPhoto,
  },
} );

describe( "fetchPosterSpecies", ( ) => {
  beforeEach( ( ) => {
    mockFetchSpeciesCounts.mockReset( );
    mockFetchTaxaBasics.mockReset( );
  } );

  it( "asks for the most observed species matching the filters", async ( ) => {
    mockFetchSpeciesCounts.mockResolvedValue( { total_results: 0, results: [] } );
    await fetchPosterSpecies( { place_id: 1, iconic_taxa: "Aves" }, "en", {} );
    expect( mockFetchSpeciesCounts ).toHaveBeenCalledWith( expect.objectContaining( {
      place_id: 1,
      iconic_taxa: "Aves",
      order_by: "count",
      order: "desc",
      locale: "en",
    } ), {} );
  } );

  it( "uses a default photo with a license that allows adaptation", async ( ) => {
    mockFetchSpeciesCounts.mockResolvedValue( {
      total_results: 1,
      results: [result( 10, photo( 1, "cc-by-nc" ) )],
    } );
    const { species } = await fetchPosterSpecies( {}, undefined, {} );
    expect( species[0] ).toMatchObject( {
      id: 10,
      ancestorIds: [48460, 1, 3],
      photo: {
        url: "https://static.inaturalist.org/photos/1/small.jpg",
        attribution: "(c) photographer 1",
        licenseCode: "cc-by-nc",
      },
    } );
    expect( mockFetchTaxaBasics ).not.toHaveBeenCalled( );
  } );

  it( "looks through a species' other photos when its default can't be used", async ( ) => {
    mockFetchSpeciesCounts.mockResolvedValue( {
      total_results: 2,
      results: [
        result( 10, photo( 1, null ) ),
        result( 11, photo( 2, "cc-by-nd" ) ),
      ],
    } );
    mockFetchTaxaBasics.mockResolvedValue( [
      { id: 10, taxon_photos: [{ photo: photo( 3, null ) }, { photo: photo( 4, "cc0" ) }] },
      { id: 11, taxon_photos: [{ photo: photo( 5, "cc-by-nc-nd" ) }] },
    ] );
    const { species } = await fetchPosterSpecies( {}, undefined, {} );
    expect( mockFetchTaxaBasics ).toHaveBeenCalledWith(
      [10, 11],
      {},
      expect.objectContaining( {
        fields: expect.objectContaining( { taxon_photos: expect.anything( ) } ),
      } ),
    );
    expect( species[0].photo?.attribution ).toBe( "(c) photographer 4" );
    // Nothing it may use, so it goes on the poster as an outline
    expect( species[1].photo ).toBeNull( );
  } );

  it( "fails rather than showing an empty poster when the request fails", async ( ) => {
    mockFetchSpeciesCounts.mockResolvedValue( null );
    await expect( fetchPosterSpecies( {}, undefined, {} ) ).rejects.toThrow( );
  } );
} );
