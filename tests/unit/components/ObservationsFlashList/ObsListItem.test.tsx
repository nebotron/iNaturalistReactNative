import { screen } from "@testing-library/react-native";
import ObsListItem from "components/ObservationsFlashList/ObsListItem";
import initI18next from "i18n/initI18next";
import type { ComponentProps } from "react";
import React from "react";
import { StyleSheet } from "react-native";
import { renderComponent } from "tests/helpers/render";

type Observation = ComponentProps<typeof ObsListItem>["observation"];

const measureRow = ( observation: Observation ) => {
  renderComponent(
    <ObsListItem
      currentUser={null}
      explore={false}
      observation={observation}
      onUploadButtonPress={jest.fn( )}
      queued={false}
      unsynced={false}
    />,
  );
  const row = screen.getByTestId( `MyObservations.obsListItem.${observation.uuid}` );
  const photo = screen.getByTestId( `ObsListItem.photo.${observation.uuid}` );
  return {
    row: StyleSheet.flatten( row.props.style ),
    photo: StyleSheet.flatten( photo.props.style ),
  };
};

describe( "ObsListItem", ( ) => {
  beforeAll( async ( ) => {
    await initI18next( );
  } );

  it( "fills the row's height with a square photo of the same size in every row", ( ) => {
    const shortRow = measureRow( { uuid: "short" } );
    expect( shortRow.photo.height ).toBe( shortRow.row.height );
    expect( shortRow.photo.width ).toBe( shortRow.photo.height );

    const longRow = measureRow( {
      uuid: "long",
      place_guess: "A very long place name that goes on and on, ".repeat( 5 ),
      observationPhotos: [
        { photo: { url: "https://example.org/photos/1/square.jpg" } },
        { photo: { url: "https://example.org/photos/2/square.jpg" } },
      ],
    } as Observation );
    expect( longRow.row.height ).toBe( shortRow.row.height );
    expect( longRow.photo.width ).toBe( shortRow.photo.width );
    expect( longRow.photo.height ).toBe( shortRow.photo.height );
  } );
} );
