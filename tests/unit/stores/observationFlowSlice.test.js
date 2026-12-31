import { Realm } from "@realm/react";
import { selectAutomaticUpdatesAreUnsaved } from "stores/createObservationFlowSlice";
import useStore from "stores/useStore";
import factory from "tests/factory";

describe( "observation flow slice", ( ) => {
  beforeEach( ( ) => {
    useStore.getState( ).resetObservationFlowSlice( );
  } );

  describe( "addCameraRollUris", ( ) => {
    it( "keeps every photo of an observation, and none after a reset", ( ) => {
      const { addCameraRollUris, resetObservationFlowSlice } = useStore.getState( );
      addCameraRollUris( ["ph://1"] );
      addCameraRollUris( ["ph://2"] );
      expect( useStore.getState( ).cameraRollUris ).toEqual( ["ph://1", "ph://2"] );

      resetObservationFlowSlice( );
      expect( useStore.getState( ).cameraRollUris ).toEqual( [] );
    } );
  } );

  describe( "setObservations", ( ) => {
    it( "clamps currentObservationIndex when replacing with a shorter list", ( ) => {
      const obsAt = index => factory( "LocalObservation", {
        uuid: `obs-${index}`,
      } );
      const obs0 = obsAt( 0 );
      const obs1 = obsAt( 1 );
      const obs2 = obsAt( 2 );

      useStore.setState( {
        observations: [obs0, obs1, obs2],
        currentObservationIndex: 2,
        currentObservation: obs2,
      } );

      const single = factory( "LocalObservation", { uuid: "new-single" } );
      useStore.getState( ).setObservations( [single] );

      const state = useStore.getState( );
      expect( state.observations ).toHaveLength( 1 );
      expect( state.currentObservationIndex ).toBe( 0 );
      expect( state.currentObservation?.uuid ).toBe( single.uuid );
    } );
  } );

  describe( "updateObservations", ( ) => {
    it( "clamps currentObservationIndex when the observation list becomes shorter", ( ) => {
      const obsAt = index => factory( "LocalObservation", {
        uuid: `obs-${index}`,
      } );
      const obs0 = obsAt( 0 );
      const obs1 = obsAt( 1 );

      useStore.setState( {
        observations: [obs0, obs1],
        currentObservationIndex: 1,
        currentObservation: obs1,
      } );

      const only = factory( "LocalObservation", { uuid: "only" } );
      useStore.getState( ).updateObservations( [only] );

      const state = useStore.getState( );
      expect( state.observations ).toHaveLength( 1 );
      expect( state.currentObservationIndex ).toBe( 0 );
      expect( state.currentObservation?.uuid ).toBe( only.uuid );
    } );
  } );

  describe( "setCurrentObservationIndex", ( ) => {
    it( "clamps the index when navigating past the end of the list", ( ) => {
      const obsAt = index => factory( "LocalObservation", {
        uuid: `obs-${index}`,
      } );
      const obs0 = obsAt( 0 );
      const obs1 = obsAt( 1 );

      useStore.setState( {
        observations: [obs0, obs1],
        currentObservationIndex: 0,
        currentObservation: obs0,
      } );

      useStore.getState( ).setCurrentObservationIndex( 5 );

      const state = useStore.getState( );
      expect( state.currentObservationIndex ).toBe( 1 );
      expect( state.currentObservation?.uuid ).toBe( obs1.uuid );
    } );
  } );

  describe( "updateObservationKeys", ( ) => {
    // Picking a species in bulk ID passes the Realm taxon itself
    it( "converts a Realm value once and shares the result with currentObservation", ( ) => {
      const obs0 = factory( "LocalObservation", { uuid: "obs-0" } );
      const obs1 = factory( "LocalObservation", { uuid: "obs-1" } );
      useStore.setState( {
        observations: [obs0, obs1],
        currentObservationIndex: 1,
        currentObservation: obs1,
      } );
      const taxon = Object.create( Realm.Object.prototype );
      taxon.toJSON = jest.fn( ( ) => ( { id: 47126, name: "Plantae" } ) );

      useStore.getState( ).updateObservationKeys( { taxon } );

      const state = useStore.getState( );
      expect( taxon.toJSON ).toHaveBeenCalledTimes( 1 );
      expect( state.currentObservation ).toBe( state.observations[1] );
      expect( state.currentObservation ).toEqual( expect.objectContaining( {
        uuid: "obs-1",
        taxon: { id: 47126, name: "Plantae" },
      } ) );
      expect( state.observations[0] ).toBe( obs0 );
      expect( state.unsavedChanges ).toBe( true );
    } );

    describe( "unsavedChanges", ( ) => {
      const prepare = attrs => {
        const obs = factory( "LocalObservation", { _created_at: new Date( ), ...attrs } );
        useStore.getState( ).prepareObsEdit( obs );
      };
      const update = ( ...args ) => {
        useStore.getState( ).updateObservationKeys( ...args );
        return useStore.getState( ).unsavedChanges;
      };

      it.each( [
        ["the same notes", { description: "hi" }, { description: "hi" }],
        ["blank notes", { description: null }, { description: "" }],
        ["the default wild status", { captive_flag: null }, { captive_flag: false }],
        ["the default geoprivacy", { geoprivacy: null }, { geoprivacy: "open" }],
        [
          "the same taxon from another source",
          { taxon: { id: 1, name: "a" } },
          { taxon: { id: 1, name: "a", rank: "species" } },
        ],
        [
          "the private coordinates of an obscured observation",
          {
            latitude: 1, longitude: 2, privateLatitude: 1.5, privateLongitude: 2.5,
          },
          { latitude: 1.5, longitude: 2.5 },
        ],
      ] )( "stays false when confirming %s", ( _name, before, after ) => {
        prepare( before );
        expect( update( after ) ).toBe( false );
      } );

      it.each( [
        ["notes", { description: "hi" }, { description: "" }],
        ["wild status", { captive_flag: null }, { captive_flag: true }],
        ["geoprivacy", { geoprivacy: null }, { geoprivacy: "obscured" }],
        ["taxon", { taxon: { id: 1 } }, { taxon: undefined }],
        [
          "photo order",
          { observationPhotos: [{ uuid: "a" }, { uuid: "b" }] },
          { observationPhotos: [{ uuid: "b" }, { uuid: "a" }] },
        ],
      ] )( "becomes true when changing %s", ( _name, before, after ) => {
        prepare( before );
        expect( update( after ) ).toBe( true );
      } );

      it( "ignores automatic updates but keeps earlier edits", ( ) => {
        prepare( { place_guess: null, description: null } );
        expect( update( { place_guess: "Oakland" }, false ) ).toBe( false );
        expect( useStore.getState( ).currentObservation.place_guess ).toBe( "Oakland" );
        expect( update( { description: "edited" } ) ).toBe( true );
        expect( update( { place_guess: "Berkeley" }, false ) ).toBe( true );
      } );
    } );

    it( "counts automatic updates as unsaved only for a never-saved observation", ( ) => {
      const { prepareObsEdit, setRollbackSnapshot } = useStore.getState( );
      prepareObsEdit( factory( "LocalObservation", { _created_at: new Date( ) } ) );
      expect( selectAutomaticUpdatesAreUnsaved( useStore.getState( ) ) ).toBe( false );
      prepareObsEdit( factory( "LocalObservation", { _created_at: undefined } ) );
      expect( selectAutomaticUpdatesAreUnsaved( useStore.getState( ) ) ).toBe( true );
      // Opened from Match, which the user can go back to
      setRollbackSnapshot( );
      expect( selectAutomaticUpdatesAreUnsaved( useStore.getState( ) ) ).toBe( false );
    } );
  } );

  describe( "removeObservationFromMultiObsFlowAtIndex", ( ) => {
    it( "keeps the viewer on the next observation when removing an earlier upload", ( ) => {
      const obsAt = index => factory( "LocalObservation", {
        uuid: `obs-${index}`,
      } );
      const obs0 = obsAt( 0 );
      const obs1 = obsAt( 1 );
      const obs2 = obsAt( 2 );

      useStore.setState( {
        observations: [obs0, obs1, obs2],
        currentObservationIndex: 2,
        currentObservation: obs2,
      } );

      useStore.getState( ).removeObservationFromMultiObsFlowAtIndex( 0 );

      const state = useStore.getState( );
      expect( state.observations ).toHaveLength( 2 );
      expect( state.currentObservationIndex ).toBe( 1 );
      expect( state.currentObservation?.uuid ).toBe( obs2.uuid );
    } );

    it( "clamps the index when the viewer was past the end after removal", ( ) => {
      const obsAt = index => factory( "LocalObservation", {
        uuid: `obs-${index}`,
      } );
      const obs0 = obsAt( 0 );
      const obs1 = obsAt( 1 );

      useStore.setState( {
        observations: [obs0, obs1],
        currentObservationIndex: 1,
        currentObservation: obs1,
      } );

      useStore.getState( ).removeObservationFromMultiObsFlowAtIndex( 0 );

      const state = useStore.getState( );
      expect( state.observations ).toHaveLength( 1 );
      expect( state.currentObservationIndex ).toBe( 0 );
      expect( state.currentObservation?.uuid ).toBe( obs1.uuid );
    } );
  } );

  describe( "attachDeviceUrisToObservationPhotos", ( ) => {
    it( "persists the device library URI onto the matching observation photo", ( ) => {
      const localUri = "file:///documents/photo-1.jpg";
      const obs = factory( "LocalObservation", {
        uuid: "obs-camera",
        observationPhotos: [
          { uuid: "op-1", photo: {}, originalPhotoUri: localUri },
        ],
      } );

      useStore.setState( {
        observations: [obs],
        currentObservationIndex: 0,
        currentObservation: obs,
      } );

      useStore.getState( ).attachDeviceUrisToObservationPhotos( [
        { localUri, deviceUri: "ph://ABC123" },
      ] );

      const state = useStore.getState( );
      expect(
        state.observations[0].observationPhotos[0].originalDevicePhotoUri,
      ).toBe( "ph://ABC123" );
    } );

    it( "does not overwrite an existing originalDevicePhotoUri", ( ) => {
      const localUri = "file:///documents/photo-2.jpg";
      const obs = factory( "LocalObservation", {
        uuid: "obs-gallery",
        observationPhotos: [
          {
            uuid: "op-2",
            photo: {},
            originalPhotoUri: localUri,
            originalDevicePhotoUri: "ph://ORIGINAL",
          },
        ],
      } );

      useStore.setState( {
        observations: [obs],
        currentObservationIndex: 0,
        currentObservation: obs,
      } );

      useStore.getState( ).attachDeviceUrisToObservationPhotos( [
        { localUri, deviceUri: "ph://REPLACEMENT" },
      ] );

      const state = useStore.getState( );
      expect(
        state.observations[0].observationPhotos[0].originalDevicePhotoUri,
      ).toBe( "ph://ORIGINAL" );
    } );
  } );
} );
