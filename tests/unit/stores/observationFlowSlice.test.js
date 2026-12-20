import { Realm } from "@realm/react";
import useStore from "stores/useStore";
import factory from "tests/factory";

describe( "observation flow slice", ( ) => {
  beforeEach( ( ) => {
    useStore.getState( ).resetObservationFlowSlice( );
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
