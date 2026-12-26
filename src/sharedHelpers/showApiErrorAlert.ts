import type { TFunction } from "i18next";
import { Alert } from "react-native";

interface ApiErrorLike {
  json?: {
    error?: unknown;
    errors?: { message?: unknown }[];
  };
  message?: string;
  status?: number;
}

// handleError JSON-parses API error messages, so a message can be a string, an
// array, or a nested object like { error: "..." } or { errors: { base: [...] } }.
// Collect the strings so the alert never shows "[object Object]".
const apiErrorText = ( value: unknown ): string => {
  if ( value === null || value === undefined ) return "";
  if ( typeof value === "string" ) return value;
  if ( typeof value === "number" || typeof value === "boolean" ) return String( value );
  const parts = Array.isArray( value )
    ? value.map( apiErrorText )
    : Object.values( value ).map( apiErrorText );
  return parts.filter( Boolean ).join( "; " );
};

// Tells the user why the server turned down something they did
const showApiErrorAlert = ( error: ApiErrorLike | null | undefined, t: TFunction ) => {
  let msg = apiErrorText( error?.json?.errors?.map( err => err?.message ) )
    || apiErrorText( error?.json?.error );
  if ( error?.status === 401 ) {
    msg = t( "You-need-log-in-to-do-that" );
  } else if ( error?.status === 429 ) {
    msg = t( "Connection-problem-Please-try-again-later" );
  } else if ( !msg ) {
    msg = error?.message?.match( /Network request failed/ )
      ? t( "Connection-problem-Please-try-again-later" )
      : t( "Something-went-wrong" );
  }
  Alert.alert(
    t( "Error-title" ),
    msg,
    [{ text: t( "OK" ) }],
    { cancelable: true },
  );
};

export default showApiErrorAlert;
