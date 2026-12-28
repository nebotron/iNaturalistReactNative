import type Realm from "realm";
import type { RealmObservation, RealmTaxon } from "realmModels/types";
import { loadTaxonomyCache } from "sharedHelpers/offlineTaxonomy";
import { taxonLineageIds } from "sharedHelpers/taxonomicSort";
import type { ObservedTaxonNode } from "sharedHelpers/taxonTree";

// The same as fetchObservedTaxonomy, from the observations on this device: for when nobody is
// signed in, or offline. Ancestors come from the on-device model's taxonomy file, then Realm;
// one that neither has is left out, joining what's below it to what's above
const localSpeciesTree = async ( realm: Realm ): Promise<ObservedTaxonNode[]> => {
  const taxonomy = await loadTaxonomyCache( ).catch( ( ) => null );
  const observations = realm.objects<RealmObservation>( "Observation" ).filtered(
    "taxon != nil AND "
    + "(_deleted_at == nil OR _pending_deletion == false OR _pending_deletion == nil)",
  );
  const counts = new Map<number, number>( );
  const observedTaxa = new Map<number, RealmTaxon>( );
  observations.forEach( ( { taxon } ) => {
    if ( !taxon ) return;
    if ( !observedTaxa.has( taxon.id ) ) observedTaxa.set( taxon.id, taxon );
    counts.set( taxon.id, ( counts.get( taxon.id ) ?? 0 ) + 1 );
  } );

  const nodes = new Map<number, ObservedTaxonNode>( );
  observedTaxa.forEach( observedTaxon => {
    let parentId: number | null = null;
    taxonLineageIds( observedTaxon ).forEach( id => {
      const known = id === observedTaxon.id
        ? observedTaxon
        : taxonomy?.get( id ) ?? realm.objectForPrimaryKey<RealmTaxon>( "Taxon", id );
      if ( !known ) return;
      if ( !nodes.has( id ) ) {
        nodes.set( id, {
          id,
          name: known.name,
          rank: known.rank,
          rank_level: known.rank_level,
          parent_id: parentId,
          direct_obs_count: counts.get( id ) ?? 0,
        } );
      }
      parentId = id;
    } );
  } );
  return [...nodes.values( )];
};

export default localSpeciesTree;
