import { NativeModules } from "react-native";

const setScreen = jest.fn( );

describe( "powerProfile", ( ) => {
  let powerProfile;

  beforeEach( ( ) => {
    setScreen.mockClear( );
    NativeModules.PowerProfile = { setScreen };
    jest.isolateModules( ( ) => {
      powerProfile = jest.requireActual( "sharedHelpers/powerProfile" );
    } );
  } );

  afterEach( ( ) => { delete NativeModules.PowerProfile; } );

  it( "reports the view when navigation reports its screen afterwards", ( ) => {
    powerProfile.default( "Menu" );
    powerProfile.setPowerProfileView( "ExploreResults", "Explore.identify" );
    expect( setScreen ).toHaveBeenLastCalledWith( "Menu" );
    powerProfile.default( "ExploreResults" );
    expect( setScreen ).toHaveBeenLastCalledWith( "Explore.identify" );
  } );

  it( "reports a change of view, then other screens by their own name", ( ) => {
    powerProfile.default( "ExploreResults" );
    powerProfile.setPowerProfileView( "ExploreResults", "Explore.species" );
    expect( setScreen ).toHaveBeenLastCalledWith( "Explore.species" );
    powerProfile.default( "ObsDetails" );
    expect( setScreen ).toHaveBeenLastCalledWith( "ObsDetails" );
    powerProfile.default( "ExploreResults" );
    expect( setScreen ).toHaveBeenLastCalledWith( "Explore.species" );
  } );
} );
