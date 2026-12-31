import { DEFAULT_HOTSPOT_SETTINGS } from "stores/createLayoutSlice";
import { withKnownHotspotMode } from "stores/useStore";

const saved = hotspotMode => ( {
  layout: { mapType: "hybrid", hotspotSettings: { ...DEFAULT_HOTSPOT_SETTINGS, hotspotMode } },
} );

describe( "withKnownHotspotMode", ( ) => {
  it( "replaces the public lands mode with the one that predicts species", ( ) => {
    expect( withKnownHotspotMode( saved( "publicLands" ) ) ).toEqual( saved( "model" ) );
  } );

  it( "leaves anything else as it is", ( ) => {
    [undefined, {}, { layout: {} }, saved( "none" ), saved( "model" )].forEach( persisted => {
      expect( withKnownHotspotMode( persisted ) ).toBe( persisted );
    } );
  } );
} );
