import { Linking } from "react-native";
import { openExternalWebBrowser } from "sharedHelpers/util";

describe( "openExternalWebBrowser", ( ) => {
  beforeEach( ( ) => {
    jest.spyOn( Linking, "canOpenURL" ).mockResolvedValue( true );
    jest.spyOn( Linking, "openURL" ).mockReset( ).mockResolvedValue( true );
  } );

  it( "opens observations in Safari, so the official app can't claim them", async ( ) => {
    await openExternalWebBrowser( "https://www.inaturalist.org/observations/1" );
    expect( Linking.openURL.mock.calls )
      .toEqual( [["x-safari-https://www.inaturalist.org/observations/1"]] );
  } );

  it( "opens observations the usual way if iOS refuses Safari's scheme", async ( ) => {
    Linking.openURL.mockRejectedValueOnce( new Error( "Unable to open URL" ) );
    await openExternalWebBrowser( "https://www.inaturalist.org/observations/1" );
    expect( Linking.openURL ).toHaveBeenLastCalledWith(
      "https://www.inaturalist.org/observations/1",
    );
  } );

  it( "leaves other URLs alone", async ( ) => {
    await openExternalWebBrowser( "https://www.inaturalist.org/taxa/1" );
    expect( Linking.openURL.mock.calls ).toEqual( [["https://www.inaturalist.org/taxa/1"]] );
  } );
} );
