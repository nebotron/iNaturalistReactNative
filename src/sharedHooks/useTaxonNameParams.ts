import i18n from "i18next";
import useCurrentUser from "sharedHooks/useCurrentUser";
import useUserMe from "sharedHooks/useUserMe";

// Params that get taxa named the way TaxonDetails names them: for a signed-in user's place
// (their language comes with the request), or in the app's language when nobody is signed in
const useTaxonNameParams = ( ): { locale?: string; place_id?: number } => {
  const currentUser = useCurrentUser( );
  const { remoteUser } = useUserMe( {} );
  if ( !currentUser ) return { locale: i18n?.language ?? "en" };
  return remoteUser?.place_id
    ? { place_id: remoteUser.place_id }
    : {};
};

export default useTaxonNameParams;
