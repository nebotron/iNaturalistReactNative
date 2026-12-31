import { Realm } from "@realm/react";
import { recordTaxonCheck } from "sharedHelpers/taxonRewriteStats";

import Photo from "./Photo";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

class Taxon extends Realm.Object {
  static STATEOFMATTER_LEVEL = 100;

  static KINGDOM_LEVEL = 70;

  static PHYLUM_LEVEL = 60;

  static SUBPHYLUM_LEVEL = 57;

  static SUPERCLASS_LEVEL = 53;

  static CLASS_LEVEL = 50;

  static SUBCLASS_LEVEL = 47;

  static INFRACLASS_LEVEL = 45;

  static SUBTERCLASS_LEVEL = 44;

  static SUPERORDER_LEVEL = 43;

  static ORDER_LEVEL = 40;

  static SUBORDER_LEVEL = 37;

  static INFRAORDER_LEVEL = 35;

  static PARVORDER_LEVEL = 34.5;

  static ZOOSECTION_LEVEL = 34;

  static ZOOSUBSECTION_LEVEL = 33.5;

  static SUPERFAMILY_LEVEL = 33;

  static EPIFAMILY_LEVEL = 32;

  static FAMILY_LEVEL = 30;

  static SUBFAMILY_LEVEL = 27;

  static SUPERTRIBE_LEVEL = 26;

  static TRIBE_LEVEL = 25;

  static SUBTRIBE_LEVEL = 24;

  static GENUS_LEVEL = 20;

  static GENUSHYBRID_LEVEL = 20;

  static SUBGENUS_LEVEL = 15;

  static SECTION_LEVEL = 13;

  static SUBSECTION_LEVEL = 12;

  static COMPLEX_LEVEL = 11;

  static SPECIES_LEVEL = 10;

  static HYBRID_LEVEL = 10;

  static SUBSPECIES_LEVEL = 5;

  static VARIETY_LEVEL = 5;

  static FORM_LEVEL = 5;

  static INFRAHYBRID_LEVEL = 5;

  // Strips whitespace and hyphens (and any other non-alphanumeric
  // characters) so search is agnostic to them: "Ring-billed Gull" is stored
  // as "RingbilledGull", matching a query of "ring-billed", "ring billed",
  // or "ringbilled" cleaned the same way in validateRealmSearch.
  static compileSearchableName( taxon ) {
    const names = [
      taxon.name,
      taxon.preferred_common_name,
      taxon.preferredCommonName,
      ...Array.from( taxon.birdCodes || [] ),
    ];
    return [...new Set( names )]
      .filter( Boolean )
      .join( ";" )
      .replace( /[^a-zA-Z0-9;]/g, "" );
  }

  static forUpdate( taxon, extra = {} ) {
    const taxonForUpdate = {
      ...taxon,
      ...extra,
      _searchableName: Taxon.compileSearchableName( taxon ),
      _synced_at: new Date( ),
    };
    // Most saves come from requests without taxon photos, and Realm keeps the
    // old list for those, so the list needs its own sync time
    if ( Array.isArray( taxon.taxonPhotos ) ) {
      taxonForUpdate._taxon_photos_synced_at = new Date( );
    }
    // This doesn't seem like the best place to do validation, but IDK where
    // else. If we assign `undefined` to ancestor_ids, Realm seems to insert
    // an empty array for no reason.
    if (
      taxonForUpdate.rank_level < Taxon.STATEOFMATTER_LEVEL
      && ( !taxonForUpdate.ancestor_ids || taxonForUpdate.ancestor_ids.length === 0 )
    ) {
      throw new Error( "Tried to save taxon w/o ancestor_ids" );
    }
    return taxonForUpdate;
  }

  /**
   * @param {object} taxon
   * @param {Realm} _realm
   * @returns {object}
   */
  static mapApiToRealm( taxon, _realm = null ) {
    const mappedTaxon = {
      ...taxon,
      id: Number( taxon?.id ),
    };
    // we should only map default_photo when the API actually sends one; many requests
    // omit this field, and writing an empty Photo wipes the one already stored in Realm
    if ( taxon?.default_photo ) {
      mappedTaxon.default_photo = Photo.mapApiToRealm( taxon.default_photo );
    }
    return mappedTaxon;
  }

  // Whether writing this mapApiToRealm result would only move _synced_at, by
  // less than a day. Suggestions return the same nearby species over and over,
  // and each rewrite is a commit.
  static isSavedUnchanged( mappedTaxon, realm ) {
    const differences = Taxon.savedDifferences( mappedTaxon, realm );
    recordTaxonCheck( differences );
    return differences.length === 0;
  }

  // Whether these are the saved taxon's photos, in the same order, and were
  // saved less than a day ago: other saves leave the photos' own sync time alone
  static areTaxonPhotosSaved( taxonPhotos, saved ) {
    const syncedAt = saved._taxon_photos_synced_at;
    return !!syncedAt
      && Date.now( ) - syncedAt < ONE_DAY_MS
      && taxonPhotos.length === saved.taxonPhotos.length
      && taxonPhotos.every( ( { photo }, index ) => {
        const savedPhoto = saved.taxonPhotos[index].photo;
        if ( !photo || !savedPhoto ) return !photo && !savedPhoto;
        return ["id", "url", "attribution", "hidden", "license_code"]
          .every( key => photo[key] === undefined || photo[key] === savedPhoto[key] );
      } );
  }

  // What would change if this mapApiToRealm result were written, by name
  static savedDifferences( mappedTaxon, realm ) {
    const saved = realm.objectForPrimaryKey( "Taxon", mappedTaxon.id );
    if ( !saved ) return ["new"];
    if ( !saved._synced_at || Date.now( ) - saved._synced_at >= ONE_DAY_MS ) return ["aged"];
    const differences = [
      "name", "rank", "rank_level", "iconic_taxon_name", "isIconic", "preferred_common_name",
    ].filter( key => mappedTaxon[key] !== undefined && mappedTaxon[key] !== saved[key] );
    if ( Array.isArray( mappedTaxon.taxonPhotos )
      && !Taxon.areTaxonPhotosSaved( mappedTaxon.taxonPhotos, saved ) ) {
      differences.push( "taxonPhotos" );
    }
    if ( mappedTaxon.ancestor_ids
      && mappedTaxon.ancestor_ids.join( ) !== Array.from( saved.ancestor_ids ).join( ) ) {
      differences.push( "ancestor_ids" );
    }
    const photo = mappedTaxon.default_photo;
    const savedPhoto = saved.default_photo;
    if ( photo === undefined ) return differences;
    if ( !photo || !savedPhoto ) {
      if ( photo || savedPhoto ) differences.push( "default_photo" );
      return differences;
    }
    return differences.concat(
      ["id", "url", "attribution", "license_code"]
        .filter( key => photo[key] !== undefined && photo[key] !== savedPhoto[key] )
        .map( key => `default_photo.${key}` ),
    );
  }

  /**
   * Inverse of mapApiToRealm: maps a live Realm Taxon into the plain,
   * snake_case ApiTaxon shape the API and most display/search code expect.
   *
   * @param {object} taxon - a live Realm Taxon (or an already-plain object)
   * @returns {object} plain ApiTaxon-shaped object
   */
  static mapRealmToPojo( taxon ) {
    if ( !taxon ) return taxon;
    const photo = taxon.defaultPhoto || taxon.default_photo;
    return {
      id: taxon.id,
      name: taxon.name,
      rank: taxon.rank,
      rank_level: taxon.rank_level,
      iconic_taxon_name: taxon.iconic_taxon_name,
      ancestor_ids: taxon.ancestor_ids
        ? Array.from( taxon.ancestor_ids )
        : undefined,
      preferred_common_name: taxon.preferredCommonName ?? taxon.preferred_common_name,
      default_photo: photo?.url
        ? {
          id: photo.id,
          url: photo.url,
          attribution: photo.attribution,
          license_code: photo.license_code ?? photo.licenseCode,
        }
        : undefined,
    };
  }

  static uri = item => ( item && item.default_photo ) && { uri: item.default_photo.url };

  static schema = {
    name: "Taxon",
    primaryKey: "id",
    properties: {
      id: "int",
      _searchableName: {
        type: "string",
        optional: true,
      },
      _synced_at: "date?",
      _taxon_photos_synced_at: "date?",
      ancestor_ids: "int[]",
      // Official 4-letter bird codes, e.g. "CANG", loaded by loadBirdCodes
      birdCodes: "string[]",
      default_photo: {
        type: "object",
        objectType: "Photo",
        mapTo: "defaultPhoto",
        optional: true,
      },
      iconic_taxon_name: "string?",
      isIconic: "bool?",
      name: {
        type: "string",
        // indexed: "full-text",
        optional: true,
      },
      preferred_common_name: {
        type: "string",
        // indexed: "full-text",
        mapTo: "preferredCommonName",
        optional: true,
      },
      rank: "string?",
      rank_level: "float?",
      taxonPhotos: "TaxonPhoto[]",
    },
  };
}

export default Taxon;
