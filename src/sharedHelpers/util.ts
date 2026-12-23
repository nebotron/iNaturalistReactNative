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

export async function openExternalWebBrowser( url: string ) {
  // iOS hands inaturalist.org links to the official iNaturalist app when it's
  // installed. This scheme always opens Safari, but needs iOS 17.
  if ( Platform.OS === "ios" && url.startsWith( "https://www.inaturalist.org/" ) ) {
    try {
      await Linking.openURL( `x-safari-${url}` );
      return;
    } catch {
      // Older iOS; open it the usual way
    }
  }
  const supported = await Linking.canOpenURL( url );
  if ( supported ) {
    await Linking.openURL( url );
  } else {
    Alert.alert( t( "Sorry-we-dont-know-how-to-open-that-URL", { url } ) );
  }
}
