import { exists, unlink as rNFSUnlink } from "@dr.pogodin/react-native-fs";
import { t } from "i18next";
import { Alert, Linking, Platform } from "react-native";

export const sleep = ( ms: number ) => new Promise( resolve => {
  setTimeout( resolve, ms );
} );

// Unlink file at path. Tries to catch some common exceptions when we try to
// unlink something that was already unlinked
export const unlink = async ( path: string | null ) => {
  if ( !path ) return;
  const pathExists = await exists( path );
  if ( !pathExists ) return;
  try {
    await rNFSUnlink( path );
  } catch ( e ) {
    const unlinkError = e as Error;
    if (
      !unlinkError.message.match( /no such file/ )
      && !unlinkError.message.match( /does not exist/ )
    ) throw unlinkError;
    // If we catch the no such file error, that's fine. We just want it gone.
  }
};

// Links the official iNaturalist app claims, directly or by a redirect
const OBSERVATION_LINK = /^https?:\/\/(www\.)?inaturalist\.org\/observations\/+(?=\d)/;

export async function openExternalWebBrowser( url: string ) {
  // With the official iNaturalist app installed, iOS opens observation links
  // there instead of in the browser, and variants of the address (the bare
  // domain, a doubled slash) end up there too. Safari's own scheme names the
  // browser, so no app can claim the link. Apple doesn't document the scheme, so
  // if iOS refuses it, open the link the usual way.
  if ( Platform.OS === "ios" && OBSERVATION_LINK.test( url ) ) {
    try {
      await Linking.openURL(
        url.replace( OBSERVATION_LINK, "x-safari-https://www.inaturalist.org/observations/" ),
      );
      return;
    } catch {
      // Fall through to the usual way
    }
  }
  const supported = await Linking.canOpenURL( url );
  if ( supported ) {
    await Linking.openURL( url );
  } else {
    Alert.alert( t( "Sorry-we-dont-know-how-to-open-that-URL", { url } ) );
  }
}
