import { DocumentDirectoryPath } from "@dr.pogodin/react-native-fs";

// iOS moves the app's container on every app update, so an absolute path saved
// before one names a folder that is gone, though the file itself moved along.
const IOS_CONTAINER = /^(file:\/\/)?\/.*?\/Containers\/Data\/Application\/[^/]+(?=\/)/;

// A copy of a saved value with every path into the app's container, at any
// depth, pointing into the one the app has now. Any other string (ph:// URIs,
// App Group and Android paths) is left as it is.
const withCurrentContainerPaths = <T>(
  value: T,
  documentDirectory: string = DocumentDirectoryPath,
): T => {
  const container = documentDirectory.replace( /\/Documents\/?$/, "" );
  const update = ( item: unknown ): unknown => {
    if ( typeof item === "string" ) {
      return item.replace(
        IOS_CONTAINER,
        ( _match, scheme: string | undefined ) => `${scheme ?? ""}${container}`,
      );
    }
    if ( Array.isArray( item ) ) return item.map( update );
    if ( item && typeof item === "object" ) {
      return Object.fromEntries(
        Object.entries( item ).map( ( [key, nested] ) => [key, update( nested )] ),
      );
    }
    return item;
  };
  return update( value ) as T;
};

export default withCurrentContainerPaths;
