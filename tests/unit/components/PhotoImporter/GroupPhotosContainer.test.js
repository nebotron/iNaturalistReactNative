import { fireEvent, screen } from "@testing-library/react-native";
import GroupPhotosContainer from "components/PhotoImporter/GroupPhotosContainer";
import React from "react";
import useStore from "stores/useStore";
import { renderComponent } from "tests/helpers/render";

const initialStoreState = useStore.getState( );

const mockGroupedPhotos = [{
  photos: [{
    image: {
      uri: "url_1",
    },
  }],
}, {
  photos: [{
    image: {
      uri: "url_2",
    },
  }],
}, {
  photos: [{
    image: {
      uri: "url_3",
    },
  }],
},
];

describe( "GroupPhotosContainer", ( ) => {
  beforeAll( async ( ) => {
    useStore.setState( initialStoreState, true );
  } );

  afterEach( () => {
    jest.clearAllMocks( );
  } );

  it( "combines photos", async ( ) => {
    useStore.setState( { groupedPhotos: mockGroupedPhotos } );
    renderComponent( <GroupPhotosContainer /> );

    const firstPhotoPressable = screen.getByTestId(
      `GroupPhotos.${mockGroupedPhotos[0].photos[0].image.uri}`,
    );
    fireEvent.press( firstPhotoPressable );
    const secondPhotoPressable = screen.getByTestId(
      `GroupPhotos.${mockGroupedPhotos[1].photos[0].image.uri}`,
    );
    fireEvent.press( secondPhotoPressable );

    const combinePhotosButton = screen.getByLabelText( /Combine Photos/ );
    expect( combinePhotosButton ).toBeTruthy( );
    fireEvent.press( combinePhotosButton );

    const { groupedPhotos } = useStore.getState( );

    const firstPhotoCombinedPressable = screen.getByTestId(
      `GroupPhotos.${groupedPhotos[0].photos[0].image.uri}`,
    );

    expect( firstPhotoCombinedPressable ).toHaveTextContent( /2/ );
  } );

  it( "selects a photo as soon as it's tapped, and not when double-tapped", ( ) => {
    useStore.setState( { groupedPhotos: mockGroupedPhotos } );
    renderComponent( <GroupPhotosContainer /> );
    const cropButton = ( ) => screen.getByTestId( "GroupPhotos.crop" );
    expect( cropButton( ) ).toBeDisabled( );

    const photo = screen.getByTestId( "GroupPhotos.url_1" );
    fireEvent( photo, "pressIn" );
    fireEvent.press( photo );
    expect( cropButton( ) ).toBeEnabled( );

    fireEvent( photo, "pressIn" );
    fireEvent.press( photo );
    expect( cropButton( ) ).toBeDisabled( );
  } );

  it( "keeps a photo selected when a scroll starts on it right after the tap", ( ) => {
    useStore.setState( { groupedPhotos: mockGroupedPhotos } );
    renderComponent( <GroupPhotosContainer /> );

    const photo = screen.getByTestId( "GroupPhotos.url_1" );
    fireEvent( photo, "pressIn" );
    fireEvent.press( photo );
    // The list takes over the second touch, so it never becomes a press
    fireEvent( photo, "pressIn" );
    fireEvent( photo, "pressOut" );
    expect( screen.getByTestId( "GroupPhotos.crop" ) ).toBeEnabled( );
  } );

  it( "combines previously combined photos", async ( ) => {
    useStore.setState( { groupedPhotos: mockGroupedPhotos } );
    renderComponent( <GroupPhotosContainer /> );

    const firstPhotoPressable = screen.getByTestId(
      `GroupPhotos.${mockGroupedPhotos[0].photos[0].image.uri}`,
    );
    fireEvent.press( firstPhotoPressable );
    const secondPhotoPressable = screen.getByTestId(
      `GroupPhotos.${mockGroupedPhotos[1].photos[0].image.uri}`,
    );
    fireEvent.press( secondPhotoPressable );

    const combinePhotosButton = screen.getByLabelText( /Combine Photos/ );
    fireEvent.press( combinePhotosButton );

    const { groupedPhotos } = useStore.getState( );

    const firstPhotoCombinedPressable = screen.getByTestId(
      `GroupPhotos.${groupedPhotos[0].photos[0].image.uri}`,
    );
    const secondPhotoCombinedPressable = screen.getByTestId(
      `GroupPhotos.${groupedPhotos[1].photos[0].image.uri}`,
    );
    fireEvent.press( firstPhotoCombinedPressable );
    fireEvent.press( secondPhotoCombinedPressable );
    // The combine button only exists while multiple photos are selected, so it
    // unmounts after the first combine resets the selection and must be
    // re-queried once a new selection brings it back.
    fireEvent.press( screen.getByLabelText( /Combine Photos/ ) );

    expect( firstPhotoCombinedPressable ).toHaveTextContent( /3/ );
  } );

  it( "separates combined photos", async ( ) => {
    useStore.setState( { groupedPhotos: mockGroupedPhotos } );
    renderComponent( <GroupPhotosContainer /> );

    const firstPhotoPressable = screen.getByTestId(
      `GroupPhotos.${mockGroupedPhotos[0].photos[0].image.uri}`,
    );
    fireEvent.press( firstPhotoPressable );
    const secondPhotoPressable = screen.getByTestId(
      `GroupPhotos.${mockGroupedPhotos[1].photos[0].image.uri}`,
    );
    fireEvent.press( secondPhotoPressable );

    const combinePhotosButton = screen.getByLabelText( /Combine Photos/ );
    fireEvent.press( combinePhotosButton );

    const { groupedPhotos } = useStore.getState( );

    // The separate button lives on the combined photo itself
    const separatePhotosButton = screen.getByTestId(
      `GroupPhotos.separate.${groupedPhotos[0].photos[0].image.uri}`,
    );
    fireEvent.press( separatePhotosButton );

    const photoCount = screen.queryByTestId( "photo-count" );
    expect( photoCount ).toBeFalsy( );
  } );

  it( "duplicates the photo whose duplicate button was pressed", async ( ) => {
    useStore.setState( { groupedPhotos: mockGroupedPhotos } );
    renderComponent( <GroupPhotosContainer /> );

    const duplicatePhotosButton = screen.getByTestId(
      `GroupPhotos.duplicate.${mockGroupedPhotos[0].photos[0].image.uri}`,
    );
    fireEvent.press( duplicatePhotosButton );

    await screen.findByTestId(
      `GroupPhotos.${mockGroupedPhotos[0].photos[0].image.uri}`,
    );

    const { groupedPhotos } = useStore.getState( );
    expect( groupedPhotos ).toHaveLength( 4 );
    expect( groupedPhotos[1].photos[0].image.uri ).not.toEqual(
      mockGroupedPhotos[0].photos[0].image.uri,
    );
    expect( groupedPhotos[2].photos[0].image.uri ).toEqual(
      mockGroupedPhotos[1].photos[0].image.uri,
    );
    expect( groupedPhotos[3].photos[0].image.uri ).toEqual(
      mockGroupedPhotos[2].photos[0].image.uri,
    );
  } );
} );
