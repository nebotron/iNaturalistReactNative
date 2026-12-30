import { screen } from "@testing-library/react-native";
import HotspotListItem from "components/WildlifeHotspots/HotspotListItem";
import initI18next from "i18n/initI18next";
import React from "react";
import { renderComponent } from "tests/helpers/render";

const hotspot = {
  id: "a",
  centerLatitude: 40,
  centerLongitude: -117,
  area: { lat: 40, lng: -117, radiusKm: 1 },
  observationCount: 12,
  detourMinutes: 5,
  speciesCount: 3,
  topSpecies: [],
  observations: [],
};
const renderCard = ( extra: object ) => renderComponent(
  <HotspotListItem
    hotspot={{ ...hotspot, ...extra }}
    detourMinutes={5}
    label="1"
    selected={false}
    onPress={jest.fn( )}
  />,
);

describe( "HotspotListItem", ( ) => {
  beforeAll( async ( ) => {
    await initI18next( );
  } );

  it( "shows how many more species are predicted", ( ) => {
    renderCard( { expectedSpecies: 17.6 } );
    expect( screen.getByText( "About 18 more species predicted" ) ).toBeVisible( );
  } );

  it( "names public land and who manages it, without a species count", ( ) => {
    renderCard( {
      speciesCount: 0,
      publicLand: { name: "Quiet Hills", manager: "Bureau of Land Management" },
    } );
    expect( screen.getByText( "Quiet Hills" ) ).toBeVisible( );
    expect( screen.getByText( "Bureau of Land Management" ) ).toBeVisible( );
    expect( screen.queryByText( /species/ ) ).toBeNull( );
  } );
} );
