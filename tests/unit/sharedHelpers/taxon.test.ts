import { capitalizeCommonName, generateTaxonPieces } from "sharedHelpers/taxon";

describe( "capitalizeCommonName", ( ) => {
  it.each( [
    ["american goldfinch", "American Goldfinch"],
    ["GREAT-TAILED GRACKLE", "Great-tailed Grackle"],
    ["queen of the prairie", "Queen of the Prairie"],
    ["épinette de norvège", "Épinette de Norvège"],
    ["orchis d'italie", "Orchis d'Italie"],
    ["\"mystery\" beetle", "\"Mystery\" Beetle"],
    ["北美金翅雀", "北美金翅雀"],
  ] )( "capitalizes %s, the same each time", ( name, expected ) => {
    expect( capitalizeCommonName( name ) ).toBe( expected );
    expect( capitalizeCommonName( name ) ).toBe( expected );
  } );

  it( "capitalizes each of several common names", ( ) => {
    expect( generateTaxonPieces( {
      name: "Spinus tristis",
      rank: "species",
      rank_level: 10,
      preferred_common_name: "goldfinch · chardonneret jaune",
    } ) ).toMatchObject( { commonName: "Goldfinch · Chardonneret Jaune", rank: "Species" } );
  } );
} );
