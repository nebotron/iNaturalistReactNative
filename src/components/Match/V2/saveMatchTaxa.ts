import type { ApiTaxonPersistable } from "api/types";
import type Realm from "realm";
import Taxon from "realmModels/Taxon";
import { log } from "sharedHelpers/logger";

const logger = log.extend( "saveMatchTaxa" );

// Saves taxa Match V2 fetched with at least TAXON_PERSISTABLE_FIELDS: the
// look-alikes in Often mistaken for, and the taxon the screen is about. We
// already have this taxon info, so store it now instead of waiting for
// useTaxon to fetch it on the next screen. It's only a cache, so a failure
// here shouldn't throw away what the screen shows
const saveMatchTaxa = ( realm: Realm, taxa: ApiTaxonPersistable[] ) => {
  try {
    Taxon.saveChanged( taxa, realm, "saving remote taxa from Match V2" );
  } catch ( saveError ) {
    logger.error( "Failed to save Match V2 taxa", saveError );
  }
};

export default saveMatchTaxa;
