import { searchTaxa } from "api/taxa";
import type { ApiOpts, ApiTaxon } from "api/types";
import { RealmContext } from "providers/contexts";
import { useEffect, useState } from "react";
import Taxon from "realmModels/Taxon";
import { useAuthenticatedQuery } from "sharedHooks";

const { useRealm, useQuery } = RealmContext;

const useIconicTaxa = ( options: { reload: boolean } = { reload: false } ) => {
  const { reload } = options;
  const realm = useRealm( );
  const [isUpdatingRealm, setIsUpdatingRealm] = useState<boolean>( );
  const enabled = !!( reload );

  const queryKey = ["useIconicTaxa", reload];
  const { data: iconicTaxa } = useAuthenticatedQuery(
    queryKey,
    ( optsWithAuth: ApiOpts ) => searchTaxa( { iconic: true }, optsWithAuth ),
    { enabled },
  );

  useEffect( ( ) => {
    if ( iconicTaxa?.length > 0 && !isUpdatingRealm ) {
      setIsUpdatingRealm( true );
      Taxon.saveChanged(
        iconicTaxa.map( ( taxon: ApiTaxon ) => ( { ...taxon, isIconic: true } ) ),
        realm,
        "modifying iconic taxa in useIconicTaxa",
      );
    }
  }, [iconicTaxa, realm, isUpdatingRealm] );

  return useQuery(
    {
      type: Taxon,
      query: taxa => taxa.filtered( "isIconic = true" ),
    },
    [],
  );
};

export default useIconicTaxa;
