import fs from "fs";
import os from "os";
import path from "path";

import { observationSavingFingerprint } from "../../../scripts/writeAppCommit";

describe( "observationSavingFingerprint", ( ) => {
  let src;
  const write = ( file, contents ) => fs.writeFileSync( path.join( src, file ), contents );

  beforeEach( ( ) => {
    src = fs.mkdtempSync( path.join( os.tmpdir( ), "fingerprint-" ) );
    fs.mkdirSync( path.join( src, "realmModels" ) );
    fs.mkdirSync( path.join( src, "sharedHelpers" ) );
    write( "realmModels/Observation.js", "a" );
    write( "realmModels/Photo.ts", "b" );
    write( "sharedHelpers/unchangedRemoteObservations.ts", "c" );
    write( "sharedHelpers/other.ts", "d" );
  } );

  afterEach( ( ) => fs.rmSync( src, { recursive: true } ) );

  it( "stays the same when other code changes", ( ) => {
    const before = observationSavingFingerprint( src );
    write( "sharedHelpers/other.ts", "changed" );
    expect( observationSavingFingerprint( src ) ).toBe( before );
  } );

  it.each( [
    "realmModels/Observation.js",
    "realmModels/Photo.ts",
    "realmModels/New.ts",
    "sharedHelpers/unchangedRemoteObservations.ts",
  ] )( "changes with %s", file => {
    const before = observationSavingFingerprint( src );
    write( file, "changed" );
    expect( observationSavingFingerprint( src ) ).not.toBe( before );
  } );
} );
