import { Linking } from "react-native";
import { openExternalWebBrowser } from "sharedHelpers/util";

describe( "openExternalWebBrowser", ( ) => {
  beforeEach( ( ) => {
    jest.spyOn( Linking, "canOpenURL" ).mockResolvedValue( true );
    jest.spyOn( Linking, "openURL" ).mockReset( ).mockResolvedValue( true );
  } );

  it( "opens observations at a URL the official app doesn't claim", async ( ) => {
    await openExternalWebBrowser( "https://www.inaturalist.org/observations/1" );
    expect( Linking.openURL.mock.calls )
      .toEqual( [["https://www.inaturalist.org/observations//1"]] );
  } );

  it( "leaves other URLs alone", async ( ) => {
    await openExternalWebBrowser( "https://www.inaturalist.org/taxa/1" );
    expect( Linking.openURL.mock.calls ).toEqual( [["https://www.inaturalist.org/taxa/1"]] );
  } );
} );
