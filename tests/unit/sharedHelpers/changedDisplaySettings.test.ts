import changedDisplaySettings from "sharedHelpers/changedDisplaySettings";
import { OBSERVATIONS_SORT } from "sharedHelpers/observationsSort";
import { DEFAULT_HOTSPOT_SETTINGS } from "stores/createLayoutSlice";
import useStore, { zustandStorage } from "stores/useStore";

const PERSISTED = "persisted-zustand";
const initialState = useStore.getState( );

describe( "changedDisplaySettings", ( ) => {
  beforeEach( ( ) => {
    useStore.setState( initialState, true );
    zustandStorage.removeItem( "myObservationsLayout" );
  } );

  it( "is none when nothing was changed", ( ) => {
    expect( changedDisplaySettings( ) ).toBe( "none" );
  } );

  it( "names each setting changed, wherever it's stored", ( ) => {
    const { layout } = useStore.getState( );
    layout.setHotspotSetting( "hotspotMode", "publicLands" );
    layout.setExploreGridOverlay( "iso", true );
    layout.setHotspotLinkView( { sortBy: OBSERVATIONS_SORT.MOST_FAVED } );
    zustandStorage.setItem( "myObservationsLayout", "list" );
    expect( changedDisplaySettings( ).split( "," ).sort( ) ).toEqual( [
      "exploreGrid.iso=true",
      "hotspotLink.sortBy=MOST_FAVED",
      "hotspots.hotspotMode=publicLands",
      "myObservationsLayout=list",
    ] );
  } );

  it( "lists only the hotspot link overlays that differ from Explore's", ( ) => {
    const { layout } = useStore.getState( );
    layout.setExploreGridOverlay( "iso", true );
    layout.setHotspotGridOverlay( "lens", true );
    expect( changedDisplaySettings( ).split( "," ).sort( ) ).toEqual( [
      "exploreGrid.iso=true",
      "hotspotLinkGrid.lens=true",
    ] );
  } );

  it( "counts gear nicknames without naming them", ( ) => {
    useStore.getState( ).layout.setGearNickname( "camera", "Canon EOS R5", "Workhorse" );
    expect( changedDisplaySettings( ) ).toBe( "gearNicknames=1" );
  } );

  // Loading writes the saved settings into the store's own initial state
  it( "still sees a setting loaded from storage as changed", ( ) => {
    jest.isolateModules( ( ) => {
      const store = jest.requireActual( "stores/useStore" );
      store.default.setState( ( state: ReturnType<typeof useStore.getState> ) => ( {
        layout: {
          ...state.layout,
          hotspotSettings: { ...state.layout.hotspotSettings, hotspotObsPerPage: 50 },
        },
      } ) );
      store.default.persist.rehydrate( );
      expect( jest.requireActual( "sharedHelpers/changedDisplaySettings" ).default( ) )
        .toBe( "hotspots.hotspotObsPerPage=50" );
      expect( jest.requireActual( "stores/createLayoutSlice" ).DEFAULT_HOTSPOT_SETTINGS )
        .toEqual( DEFAULT_HOTSPOT_SETTINGS );
    } );
    zustandStorage.removeItem( PERSISTED );
  } );
} );
