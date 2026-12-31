import { useRoute } from "@react-navigation/native";
import { screen, userEvent } from "@testing-library/react-native";
import SpeciesGame from "components/SpeciesGame/SpeciesGame";
import initI18next from "i18n/initI18next";
import React from "react";
import fetchCoarseUserLocation from "sharedHelpers/fetchCoarseUserLocation";
import { fetchRangePixels } from "sharedHelpers/speciesRanges";
import { zustandStorage } from "stores/useStore";
import { renderComponent } from "tests/helpers/render";

jest.mock( "sharedHelpers/fetchCoarseUserLocation" );
jest.mock( "sharedHelpers/speciesRanges", ( ) => ( {
  ...jest.requireActual( "sharedHelpers/speciesRanges" ),
  fetchRangePixels: jest.fn( ),
} ) );
jest.mock( "sharedHelpers/useSubjectDetectionForUri", ( ) => ( {
  __esModule: true,
  default: jest.fn( ( ) => null ),
  preloadSubjectDetectionForUri: jest.fn( ),
  resolveSubjectDetectionForUri: jest.fn( async ( ) => null ),
} ) );
jest.mock( "components/MediaViewer/IdentifyPhoto", ( ) => ( {
  IdentifyPhoto: ( ) => null,
  ZoomBrightnessSliders: ( ) => null,
} ) );

const NAMES = {
  1: "Target",
  2: "Neighbor",
  3: "Overseas",
  4: "Unmapped",
  5: "Faraway",
  6: "Unphotographed",
};
// 8 pixels wide: 1, 2, 5 and 6 share a place, 3 is elsewhere, 4 has no range
const range = byte => ( {
  lines: Uint8Array.from( [0, byte] ),
  box: {
    left: 0, top: 0, width: 8, height: 1,
  },
} );
const RANGES = {
  1: range( 0b11000000 ),
  2: range( 0b01100000 ),
  3: range( 0b00000011 ),
  5: range( 0b01000000 ),
  6: range( 0b10000000 ),
};

const respond = body => ( { ok: true, json: async ( ) => body } );
let misidentifiedAs;

const mockFetch = async input => {
  const url = new URL( input );
  const taxa = url.pathname.match( /\/taxa\/(.+)/ );
  if ( taxa ) {
    return respond( {
      results: taxa[1].split( "," ).map( id => ( {
        id: Number( id ), name: NAMES[id], ancestor_ids: [Number( id )],
      } ) ),
    } );
  }
  const taxonId = Number( url.searchParams.get( "taxon_id" ) );
  if ( url.searchParams.get( "per_page" ) === "0" ) {
    return respond( {
      total_results: taxonId === 5
        ? 0
        : 9,
    } );
  }
  if ( url.searchParams.get( "order_by" ) === "random" ) {
    return respond( {
      results: misidentifiedAs.map( id => ( {
        uuid: `obs-${id}`,
        identifications: [{ taxon: { id, rank_level: 10, ancestor_ids: [id] } }],
      } ) ),
    } );
  }
  return respond( {
    results: taxonId === 6
      ? []
      : [{
        uuid: `photo-${taxonId}`,
        observation_photos: [{ photo: { url: `https://example.com/${taxonId}/square.jpg` } }],
      }],
  } );
};

const NOT_OVERLAPPING = "Not used: range does not overlap with Target";

describe( "SpeciesGame", ( ) => {
  const originalFetch = global.fetch;
  const actor = userEvent.setup( { delay: null } );

  beforeAll( async ( ) => {
    await initI18next( );
  } );

  beforeEach( ( ) => {
    zustandStorage.removeItem( "speciesGameLookalikes_photo_1" );
    global.fetch = jest.fn( mockFetch );
    useRoute.mockImplementation( ( ) => ( { params: { taxonId: 1 } } ) );
    fetchCoarseUserLocation.mockResolvedValue( { latitude: 1, longitude: 2 } );
    fetchRangePixels.mockImplementation( async id => RANGES[id] ?? null );
  } );

  afterEach( ( ) => {
    global.fetch = originalFetch;
  } );

  it( "lists rejected lookalikes with why they aren't in the game", async ( ) => {
    misidentifiedAs = [2, 3, 4, 5, 6];
    renderComponent( <SpeciesGame /> );
    await screen.findByText( "YES" );
    await actor.press( screen.getByLabelText( "Why these species?" ) );

    expect( await screen.findByText( "Neighbor" ) ).toBeVisible( );
    expect( screen.getByText( "Unmapped" ) ).toBeVisible( );
    expect( screen.getByText( "Overseas" ) ).toBeVisible( );
    expect( screen.getByText( NOT_OVERLAPPING ) ).toBeVisible( );
    expect( screen.getByText( "Faraway" ) ).toBeVisible( );
    expect( screen.getByText( /no photos of it within 500 km/ ) ).toBeVisible( );
    expect( screen.getByText( "Unphotographed" ) ).toBeVisible( );
    expect( await screen.findByText( "Not used: no suitable photos found" ) ).toBeVisible( );
    expect( screen.getAllByText( /^Not used/ ) ).toHaveLength( 3 );

    // No photos were fetched for the one whose range is elsewhere
    const photoRequests = global.fetch.mock.calls
      .map( ( [url] ) => String( url ) )
      .filter( url => url.includes( "quality_grade=research" ) );
    expect( photoRequests.some( url => url.includes( "taxon_id=2&" ) ) ).toBe( true );
    expect( photoRequests.some( url => url.includes( "taxon_id=3&" ) ) ).toBe( false );
  } );

  it( "still offers the list when every lookalike is rejected", async ( ) => {
    misidentifiedAs = [3];
    renderComponent( <SpeciesGame /> );
    expect(
      await screen.findByText( "No similar species found to compare against." ),
    ).toBeVisible( );
    await actor.press( await screen.findByLabelText( "Why these species?" ) );
    expect( await screen.findByText( "Overseas" ) ).toBeVisible( );
    expect( screen.getByText( NOT_OVERLAPPING ) ).toBeVisible( );
  } );
} );
