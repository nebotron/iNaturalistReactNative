import { Linking, Platform } from "react-native";
import { openExternalWebBrowser } from "sharedHelpers/util";

const INAT_URL = "https://www.inaturalist.org/observations/1";

describe( "openExternalWebBrowser", ( ) => {
  const originalOS = Platform.OS;

  beforeEach( ( ) => {
    Platform.OS = "ios";
    jest.spyOn( Linking, "canOpenURL" ).mockResolvedValue( true );
    jest.spyOn( Linking, "openURL" ).mockReset( ).mockResolvedValue( true );
  } );

  afterEach( ( ) => {
    Platform.OS = originalOS;
  } );

  it( "opens iNaturalist pages in Safari on iOS", async ( ) => {
    await openExternalWebBrowser( INAT_URL );
    expect( Linking.openURL.mock.calls ).toEqual( [[`x-safari-${INAT_URL}`]] );
  } );

  it( "falls back to the plain URL when iOS can't open the Safari scheme", async ( ) => {
    Linking.openURL.mockRejectedValueOnce( new Error( "Unable to open URL" ) );
    await openExternalWebBrowser( INAT_URL );
    expect( Linking.openURL ).toHaveBeenLastCalledWith( INAT_URL );
  } );

  it( "leaves other sites to the default browser", async ( ) => {
    await openExternalWebBrowser( "https://en.wikipedia.org/wiki/Bird" );
    expect( Linking.openURL.mock.calls ).toEqual( [["https://en.wikipedia.org/wiki/Bird"]] );
  } );

  it( "opens the plain URL on Android", async ( ) => {
    Platform.OS = "android";
    await openExternalWebBrowser( INAT_URL );
    expect( Linking.openURL.mock.calls ).toEqual( [[INAT_URL]] );
  } );
} );
