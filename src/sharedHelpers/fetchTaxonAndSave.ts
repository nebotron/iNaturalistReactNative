import { fetchTaxon } from "api/taxa";
import { getJWT } from "components/LoginSignUp/AuthenticationService";
import type Realm from "realm";
import Taxon from "realmModels/Taxon";

interface Options {
  api_token?: string | null;
}

async function fetchTaxonAndSave(
  id: number,
  realm: Realm,
  params: Record<string, unknown> = {},
  opts: Options = {},
) {
  const options = { ...opts };
  if ( !options.api_token ) {
    options.api_token = await getJWT( );
  }
  // Casting is necessary until fetchTaxon is typed to return Taxon.
  const remoteTaxon = await fetchTaxon( id, params, options ) as Taxon;
  Taxon.saveChanged( [remoteTaxon], realm, "saving remote taxon in ObsDetails" );
  return Taxon.mapApiToRealm( remoteTaxon, realm );
}

export default fetchTaxonAndSave;
