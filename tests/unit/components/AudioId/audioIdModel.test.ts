import {
  hasTaxon, prepareAudioId, speciesOutput, splitTaxon,
} from "components/AudioId/audioIdModel";
import SPECIES from "components/AudioId/audioIdSpecies.json";

const SEATTLE = { latitude: 47.6, longitude: -122.3 };
const BOSTON = { latitude: 42.36, longitude: -71.06 };

describe( "splitTaxon", ( ) => {
  it( "gives a species iNaturalist hasn't split no taxon", ( ) => {
    expect( splitTaxon( "Turdus migratorius", SEATTLE ) ).toBeNull( );
  } );

  it( "gives a Marsh Wren the daughter species observed near the user", ( ) => {
    expect( splitTaxon( "Cistothorus palustris", SEATTLE )?.[1] ).toBe( "Cistothorus paludicola" );
    expect( splitTaxon( "Cistothorus palustris", BOSTON )?.[1] ).toBe( "Cistothorus palustris" );
  } );

  it( "gives a Warbling Vireo the daughter species observed near the user", ( ) => {
    expect( splitTaxon( "Vireo gilvus", SEATTLE )?.[1] ).toBe( "Vireo swainsoni" );
    expect( splitTaxon( "Vireo gilvus", BOSTON )?.[1] ).toBe( "Vireo gilvus" );
  } );

  it( "gives the taxon the daughters share without a location", ( ) => {
    const shared = splitTaxon( "Cistothorus palustris", null );
    expect( shared?.[1] ).not.toBe( "Cistothorus palustris" );
    expect( shared?.[1] ).not.toBe( "Cistothorus paludicola" );
  } );
} );

describe( "speciesOutput", ( ) => {
  it( "finds the model output of a species picked for a split one", ( ) => {
    const original = speciesOutput( {
      name: "Cistothorus palustris", commonName: "Marsh Wren", taxonId: 7601,
    } );
    expect( original ).toBeGreaterThanOrEqual( 0 );
    expect( speciesOutput( {
      name: "Cistothorus paludicola",
      commonName: "Western Marsh Wren",
      taxonId: 1721810,
      modelName: "Cistothorus palustris",
    } ) ).toBe( original );
  } );

  it( "finds the output of every species the model knows", ( ) => {
    const species = SPECIES as [string, string, number, number, number, string?][];
    const outputs = species.map( ( [name, commonName, taxonId, , , modelName] ) => (
      speciesOutput( {
        name, commonName, taxonId, modelName,
      } )
    ) );
    expect( outputs ).toEqual( species.map( ( _, output ) => output ) );
  } );

  it( "has none for a species the model lacks, or whose taxon differs", ( ) => {
    const marshWren = { name: "Cistothorus palustris", commonName: "Marsh Wren", taxonId: 1 };
    expect( speciesOutput( marshWren ) ).toBe( -1 );
    expect( speciesOutput( { ...marshWren, name: "Not a species" } ) ).toBe( -1 );
  } );
} );

describe( "audioIdSpecies", ( ) => {
  // BirdNET calls these Hyliola regilla, Dryobates villosus and Troglodytes pacificus
  it.each( [
    ["Pseudacris regilla", 24259],
    ["Leuconotopicus villosus", 1651487],
    ["Nannus pacificus", 1720021],
  ] )( "has %s, which BirdNET lists under another name", ( name, taxonId ) => {
    expect( speciesOutput( { name, commonName: "", taxonId } ) ).toBeGreaterThanOrEqual( 0 );
  } );

  it( "tells the outputs of a species BirdNET has under several names apart", async ( ) => {
    const setup = await prepareAudioId( jest.fn( ), null );
    const flycatchers = setup.species.filter( sp => sp.name === "Empidonax difficilis" );
    expect( flycatchers.map( sp => sp.modelName ).sort( ) )
      .toEqual( ["Empidonax occidentalis", undefined] );
    expect( new Set( flycatchers.map( sp => sp.taxonId ) ).size ).toBe( 1 );
    setup.species.forEach( ( sp, i ) => {
      if ( sp.modelName ) expect( speciesOutput( sp ) ).toBe( setup.outputs[i] );
    } );
  } );

  it( "keeps a BirdNET species iNaturalist has no match for, without a taxon", ( ) => {
    const row = ( SPECIES as [string, string, number][] )
      .find( ( [name] ) => name === "Setophaga auduboni" );
    expect( row?.[1] ).toBe( "Audubon's Warbler" );
    expect( hasTaxon( { taxonId: row?.[2] ?? 1 } ) ).toBe( false );
  } );

  it( "names BirdNET's name for all but one output of a taxon", ( ) => {
    const main = ( SPECIES as ( string | number )[][] ).filter( s => !s[5] ).map( s => s[2] );
    expect( new Set( main ).size ).toBe( main.length );
  } );
} );
