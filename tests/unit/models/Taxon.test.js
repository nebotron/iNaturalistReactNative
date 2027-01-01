import Taxon from "realmModels/Taxon";
import safeRealmWrite from "sharedHelpers/safeRealmWrite";
import { takeTaxonRewriteStats } from "sharedHelpers/taxonRewriteStats";

describe( "Taxon", ( ) => {
  describe( "mapApiToRealm", ( ) => {
    it( "maps default_photo when the API taxon has one", ( ) => {
      const result = Taxon.mapApiToRealm( {
        id: "1",
        default_photo: { id: 7, url: "https://example.com/photo.jpg" },
      } );
      expect( result.id ).toBe( 1 );
      expect( result.default_photo.url ).toBe( "https://example.com/photo.jpg" );
      expect( result.default_photo._synced_at ).toBeInstanceOf( Date );
    } );

    it( "omits default_photo when the API taxon does not include it", ( ) => {
      expect( Taxon.mapApiToRealm( { id: 1 } ) ).not.toHaveProperty( "default_photo" );
    } );

    it( "keeps an explicit null default_photo so a removed photo is cleared", ( ) => {
      expect( Taxon.mapApiToRealm( { id: 1, default_photo: null } ).default_photo ).toBeNull( );
    } );
  } );

  describe( "savedDifferences", ( ) => {
    const apiTaxon = {
      id: 9745,
      name: "Silphium perfoliatum",
      rank: "species",
      rank_level: 10,
      iconic_taxon_name: "Plantae",
      ancestor_ids: [1, 2, 3],
      preferred_common_name: "Cup Plant",
      default_photo: {
        id: 7,
        url: "https://example.com/photo.jpg",
        attribution: "(c) someone",
        license_code: "cc-by",
      },
    };
    const savedDifferences = taxon => Taxon.savedDifferences(
      Taxon.mapApiToRealm( taxon ),
      global.realm,
    );
    const isSavedUnchanged = taxon => savedDifferences( taxon ).length === 0;

    beforeEach( ( ) => {
      safeRealmWrite( global.realm, ( ) => {
        global.realm.create(
          "Taxon",
          Taxon.forUpdate( Taxon.mapApiToRealm( apiTaxon ) ),
          "modified",
        );
      }, "saving taxon in savedDifferences test" );
    } );

    it( "is true for the same taxon again", ( ) => {
      expect( isSavedUnchanged( apiTaxon ) ).toBe( true );
    } );

    it( "is true when the API sent fewer fields", ( ) => {
      expect( isSavedUnchanged( { id: apiTaxon.id, name: apiTaxon.name } ) ).toBe( true );
    } );

    it( "is true whether or not the ancestors end with the taxon itself", ( ) => {
      const withItself = { ...apiTaxon, id: 9748, ancestor_ids: [1, 2, 3, 9748] };
      const without = { ...withItself, ancestor_ids: [1, 2, 3] };
      [[withItself, without], [without, withItself]].forEach( ( [first, second] ) => {
        safeRealmWrite( global.realm, ( ) => {
          global.realm.create( "Taxon", Taxon.forUpdate( first ), "modified" );
        }, "saving ancestors in savedDifferences test" );
        expect( isSavedUnchanged( second ) ).toBe( true );
      } );
      expect( savedDifferences( { ...withItself, ancestor_ids: [1, 4, 3, 9748] } ) )
        .toEqual( ["ancestor_ids"] );
    } );

    it( "is false for a taxon never saved", ( ) => {
      expect( isSavedUnchanged( { ...apiTaxon, id: 9746 } ) ).toBe( false );
    } );

    it.each( [
      ["name", { name: "Silphium" }],
      ["common name", { preferred_common_name: "Indian Cup" }],
      ["ancestors", { ancestor_ids: [1, 2, 4] }],
      ["photo", { default_photo: { ...apiTaxon.default_photo, id: 8 } }],
      ["photo license", { default_photo: { ...apiTaxon.default_photo, license_code: "cc0" } }],
      ["photo removed", { default_photo: null }],
    ] )( "is false when the %s changed", ( _field, change ) => {
      expect( isSavedUnchanged( { ...apiTaxon, ...change } ) ).toBe( false );
    } );

    describe( "with taxon photos", ( ) => {
      const photos = [1, 2].map( id => ( {
        photo: {
          id, url: `https://example.com/${id}.jpg`, attribution: "(c) someone", license_code: "cc-by",
        },
      } ) );
      const withPhotos = { ...apiTaxon, taxonPhotos: photos };
      const save = taxon => safeRealmWrite( global.realm, ( ) => {
        global.realm.create( "Taxon", Taxon.forUpdate( Taxon.mapApiToRealm( taxon ) ), "modified" );
      }, "saving taxon photos in savedDifferences test" );

      beforeEach( ( ) => save( withPhotos ) );

      it( "is true for the same photos again", ( ) => {
        expect( isSavedUnchanged( withPhotos ) ).toBe( true );
      } );

      it.each( [
        ["reordered", [photos[1], photos[0]]],
        ["fewer", [photos[0]]],
        ["different", [photos[0], { photo: { ...photos[1].photo, id: 3 } }]],
        ["relicensed", [photos[0], { photo: { ...photos[1].photo, license_code: "cc0" } }]],
      ] )( "is false for %s photos", ( _change, taxonPhotos ) => {
        expect( isSavedUnchanged( { ...apiTaxon, taxonPhotos } ) ).toBe( false );
      } );

      it( "asks for the photos' date to be renewed once a week", ( ) => {
        const savedDaysAgo = days => safeRealmWrite( global.realm, ( ) => {
          global.realm.objectForPrimaryKey( "Taxon", apiTaxon.id )._taxon_photos_synced_at
            = new Date( Date.now( ) - days * 24 * 60 * 60 * 1000 );
        }, "aging taxon photos in savedDifferences test" );
        savedDaysAgo( 6 );
        expect( savedDifferences( withPhotos ) ).toEqual( [] );
        savedDaysAgo( 8 );
        expect( savedDifferences( withPhotos ) ).toEqual( ["taxonPhotosAged"] );
        expect( savedDifferences( apiTaxon ) ).toEqual( [] );
      } );
    } );

    it( "is unchanged however long ago it was saved", ( ) => {
      safeRealmWrite( global.realm, ( ) => {
        global.realm.objectForPrimaryKey( "Taxon", apiTaxon.id )._synced_at = new Date( 0 );
      }, "aging taxon in savedDifferences test" );
      expect( isSavedUnchanged( apiTaxon ) ).toBe( true );
    } );

    it( "includes a missing searchable name, as an observation's taxon has", ( ) => {
      safeRealmWrite( global.realm, ( ) => {
        global.realm.create( "Taxon", Taxon.mapApiToRealm( { ...apiTaxon, id: 9747 } ) );
      }, "saving taxon without forUpdate in savedDifferences test" );
      expect( savedDifferences( { ...apiTaxon, id: 9747 } ) ).toEqual( ["_searchableName"] );
    } );

    describe( "saveChanged", ( ) => {
      const save = taxa => {
        const beginTransaction = jest.spyOn( global.realm, "beginTransaction" );
        const create = jest.spyOn( global.realm, "create" );
        Taxon.saveChanged( taxa, global.realm, "saving taxa in saveChanged test" );
        const result = {
          writes: beginTransaction.mock.calls.length,
          ids: create.mock.calls.map( ( [, { id }] ) => id ),
        };
        beginTransaction.mockRestore( );
        create.mockRestore( );
        return result;
      };
      const saved = id => global.realm.objectForPrimaryKey( "Taxon", id );

      it( "writes only the taxa that differ, in one transaction", ( ) => {
        const fresh = { ...apiTaxon, id: 9750, matched_term: "cup" };
        const other = { ...apiTaxon, id: 9751 };
        expect( save( [apiTaxon, fresh, other] ) ).toEqual( { writes: 1, ids: [9750, 9751] } );
        expect( saved( 9750 )._searchableName ).toContain( "CupPlant" );
        expect( save( [apiTaxon, { ...fresh, name: "New name" }, other] ) )
          .toEqual( { writes: 1, ids: [9750] } );
        expect( saved( 9750 ).name ).toBe( "New name" );
      } );

      it( "writes nothing when nothing differs, even with no common name", ( ) => {
        const { preferred_common_name: _none, ...unnamed } = { ...apiTaxon, id: 9752 };
        expect( save( [unnamed] ).writes ).toBe( 1 );
        expect( save( [apiTaxon, unnamed] ) ).toEqual( { writes: 0, ids: [] } );
      } );

      it( "counts what differed", ( ) => {
        takeTaxonRewriteStats( );
        save( [
          apiTaxon,
          { ...apiTaxon, id: 9753 },
          {
            ...apiTaxon,
            name: "Silphium",
            default_photo: { ...apiTaxon.default_photo, url: "https://example.com/other.jpg" },
          },
        ] );
        const { taxaChecked, taxonFields } = takeTaxonRewriteStats( );
        expect( taxaChecked ).toBe( 3 );
        expect( JSON.parse( taxonFields ) )
          .toEqual( { new: 1, name: 1, "default_photo.url": 1 } );
        expect( takeTaxonRewriteStats( ).taxaChecked ).toBe( 0 );
      } );
    } );
  } );

  describe( "mapRealmToPojo", ( ) => {
    it( "returns the value unchanged when given null or undefined", ( ) => {
      expect( Taxon.mapRealmToPojo( null ) ).toBeNull( );
      expect( Taxon.mapRealmToPojo( undefined ) ).toBeUndefined( );
    } );

    describe( "with an already-plain snake_case object", ( ) => {
      const apiTaxon = {
        id: 745,
        name: "Silphium perfoliatum",
        rank: "species",
        rank_level: 10,
        iconic_taxon_name: "Plantae",
        ancestor_ids: [1, 2, 3],
        preferred_common_name: "Cup Plant",
        default_photo: {
          id: 7,
          url: "https://example.com/photo.jpg",
          attribution: "(c) someone",
          license_code: "cc-by",
        },
      };

      it( "passes the snake_case fields through unchanged", ( ) => {
        const result = Taxon.mapRealmToPojo( apiTaxon );
        expect( result.id ).toBe( 745 );
        expect( result.name ).toBe( "Silphium perfoliatum" );
        expect( result.rank ).toBe( "species" );
        expect( result.rank_level ).toBe( 10 );
        expect( result.iconic_taxon_name ).toBe( "Plantae" );
        expect( result.preferred_common_name ).toBe( "Cup Plant" );
      } );

      it( "maps the default_photo fields", ( ) => {
        const result = Taxon.mapRealmToPojo( apiTaxon );
        expect( result.default_photo ).toEqual( {
          id: 7,
          url: "https://example.com/photo.jpg",
          attribution: "(c) someone",
          license_code: "cc-by",
        } );
      } );

      it( "returns a detached array copy of ancestor_ids", ( ) => {
        const result = Taxon.mapRealmToPojo( apiTaxon );
        expect( Array.isArray( result.ancestor_ids ) ).toBe( true );
        expect( result.ancestor_ids ).toEqual( [1, 2, 3] );
        // a copy, not the same reference we passed in
        expect( result.ancestor_ids ).not.toBe( apiTaxon.ancestor_ids );
      } );
    } );

    it( "leaves default_photo undefined when the photo has no url", ( ) => {
      const result = Taxon.mapRealmToPojo( {
        id: 1,
        name: "Life",
        default_photo: { id: 9, attribution: "(c) someone" },
      } );
      expect( result.default_photo ).toBeUndefined( );
    } );

    describe( "with a live Realm Taxon", ( ) => {
      let realmTaxon;

      beforeEach( ( ) => {
        safeRealmWrite( global.realm, ( ) => {
          realmTaxon = global.realm.create( "Taxon", {
            id: 123,
            name: "Danaus plexippus",
            rank: "species",
            rank_level: 10,
            iconic_taxon_name: "Insecta",
            ancestor_ids: [48460, 1, 47120],
            // exercise the camelCase mapTo accessors
            preferred_common_name: "Monarch",
            default_photo: {
              id: 555,
              url: "https://example.com/monarch.jpg",
              attribution: "(c) lepidopterist",
              license_code: "cc-by-nc",
            },
          } );
        }, "create Taxon for mapRealmToPojo test" );
      } );

      afterEach( ( ) => {
        safeRealmWrite( global.realm, ( ) => {
          global.realm.delete( realmTaxon );
        }, "delete Taxon for mapRealmToPojo test" );
      } );

      it( "returns a detached plain object, not a live Realm object", ( ) => {
        const result = Taxon.mapRealmToPojo( realmTaxon );
        // a plain object literal, not a live Realm.Object the database can invalidate
        expect( Object.getPrototypeOf( result ) ).toBe( Object.prototype );
        expect( result.id ).toBe( 123 );
        expect( result.name ).toBe( "Danaus plexippus" );
        expect( result.rank ).toBe( "species" );
        expect( result.rank_level ).toBe( 10 );
        expect( result.iconic_taxon_name ).toBe( "Insecta" );
      } );
    } );
  } );
} );
