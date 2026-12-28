import { exists, readDir } from "@dr.pogodin/react-native-fs";
import { unlink } from "sharedHelpers/util";

const removeAllFilesFromDirectory = async (
  directoryPath: string,
  shouldRemove: ( name: string ) => boolean = ( ) => true,
) => {
  const directoryExists = await exists( directoryPath );
  if ( !directoryExists ) { return null; }
  const files = await readDir( directoryPath );
  return Promise.all( files
    .filter( file => shouldRemove( file.name ) )
    .map( file => unlink( file.path ) ) );
};

export default removeAllFilesFromDirectory;
