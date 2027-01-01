import { fireEvent, screen } from "@testing-library/react-native";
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
const wren = { id: 7, name: "Troglodytes pacificus", preferred_common_name: "Pacific Wren" };
const robin = { id: 8, name: "Turdus migratorius", preferred_common_name: "American Robin" };
const onSpeciesPress = jest.fn( );
const renderCard = ( extra: object ) => renderComponent(
  <HotspotListItem
    hotspot={{ ...hotspot, ...extra }}
    detourMinutes={5}
    label="1"
    selected={false}
    onPress={jest.fn( )}
    onSpeciesPress={onSpeciesPress}
  />,
);

describe( "HotspotListItem", ( ) => {
  beforeAll( async ( ) => {
    await initI18next( );
  } );

  beforeEach( ( ) => onSpeciesPress.mockReset( ) );

  it( "doesn't mention predictions that didn't matter", ( ) => {
    renderCard( { topSpecies: [{ ...robin, count: 4 }] } );
    expect( screen.getByText( /American Robin/ ) ).toBeVisible( );
    expect( screen.queryByText( /predicted/i ) ).toBeNull( );
  } );

  it( "says which predicted species ranked it higher, linked to their pages", ( ) => {
    renderCard( {
      topSpecies: [{ ...robin, count: 4 }],
      predictedSpecies: [{ ...wren, count: 0 }],
    } );
    expect( screen.getByText( /Ranked higher for predicted species: Pacific Wren/ ) )
      .toBeVisible( );
    fireEvent.press( screen.getByRole( "link", { name: "Pacific Wren" } ) );
    expect( onSpeciesPress ).toHaveBeenCalledWith( { ...wren, count: 0 } );
  } );

  it( "lists recorded and predicted species together", ( ) => {
    renderCard( {
      topSpecies: [{ ...robin, count: 4 }, { ...wren, count: 0 }],
      predictedSpecies: [{ ...wren, count: 0 }],
    } );
    expect( screen.getByText( /American Robin · 4/ ) ).toBeVisible( );
    expect( screen.getByText( /Pacific Wren · predicted/ ) ).toBeVisible( );
  } );

  it( "says when nobody has recorded anything there", ( ) => {
    renderCard( {
      observationCount: 0, speciesCount: 0, isUnrecorded: true, predictedSpecies: [wren],
    } );
    expect( screen.getByText( "Nothing recorded here yet" ) ).toBeVisible( );
  } );

  it( "says when a place has nothing recorded", ( ) => {
    renderCard( {
      observationCount: 0,
      speciesCount: 0,
      topSpecies: [{ ...wren, count: 0 }],
      predictedSpecies: [{ ...wren, count: 0 }],
    } );
    expect( screen.getByText( "No recent observations" ) ).toBeVisible( );
    expect( screen.getByText( "Suggested for predicted species:" ) ).toBeVisible( );
    expect( screen.getAllByRole( "link", { name: "Pacific Wren" } ) ).toHaveLength( 1 );
  } );
} );

describe( "HotspotListItem redraws", ( ) => {
  // Called each time the card is drawn, which reads its species
  const drawn = jest.fn( );
  const topSpecies = [{ ...robin, count: 4 }];
  const card = {
    ...hotspot,
    get topSpecies( ) {
      drawn( );
      return topSpecies;
    },
  };
  const handlers = {
    onPress: jest.fn( ),
    onAddToRoute: jest.fn( ),
    onSpeciesPress: jest.fn( ),
    onSpeciesCountPress: jest.fn( ),
    onObservationCountPress: jest.fn( ),
  };
  const element = ( extra = {} ) => (
    <HotspotListItem
      hotspot={card}
      detourMinutes={5}
      label="1"
      selected={false}
      {...handlers}
      {...extra}
    />
  );

  beforeAll( async ( ) => {
    await initI18next( );
  } );
  beforeEach( ( ) => jest.clearAllMocks( ) );

  it( "doesn't draw a card again when nothing it shows changed", ( ) => {
    renderComponent( element( ) );
    expect( drawn ).toHaveBeenCalled( );
    drawn.mockClear( );
    renderComponent( element( ), screen.rerender );
    expect( drawn ).not.toHaveBeenCalled( );
  } );

  it( "draws a card again when anything it shows changes", ( ) => {
    renderComponent( element( ) );
    renderComponent( element( { label: "B" } ), screen.rerender );
    expect( screen.getByText( "B" ) ).toBeVisible( );
    renderComponent( element( { detourMinutes: 17 } ), screen.rerender );
    expect( screen.getByText( /17/ ) ).toBeVisible( );
    renderComponent( element( { onAddToRoute: undefined } ), screen.rerender );
    expect( screen.queryByTestId( "HotspotListItem.addToRoute" ) ).toBeNull( );
    renderComponent( element( { hotspot: { ...card, observationCount: 99 } } ), screen.rerender );
    expect( screen.getByText( /99/ ) ).toBeVisible( );
    drawn.mockClear( );
    renderComponent( element( { hotspot: card, selected: true } ), screen.rerender );
    expect( drawn ).toHaveBeenCalled( );
  } );

  it( "gives each press the card's hotspot", ( ) => {
    renderComponent( element( ) );
    fireEvent.press( screen.getByTestId( "HotspotListItem.addToRoute" ) );
    expect( handlers.onAddToRoute ).toHaveBeenCalledWith( card );
    fireEvent.press( screen.getAllByLabelText( /12 observations in Explore/i )[0] );
    expect( handlers.onObservationCountPress ).toHaveBeenCalledWith( card );
    fireEvent.press( screen.getByText( "4" ) );
    expect( handlers.onSpeciesCountPress ).toHaveBeenCalledWith( card, card.topSpecies[0] );
  } );
} );
