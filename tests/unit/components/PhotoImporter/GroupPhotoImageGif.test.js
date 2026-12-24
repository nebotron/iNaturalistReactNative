import { render, screen } from "@testing-library/react-native";
import GroupPhotoImage from "components/PhotoImporter/GroupPhotoImage";
import { FasterImageView } from "components/styledComponents";
import initI18next from "i18n/initI18next";
import React from "react";
import { Image } from "react-native";

const CELL_STYLE = { width: 100, height: 100 };

const renderCell = photo => render(
  <GroupPhotoImage
    item={{ photos: [photo] }}
    isSelected={false}
    style={CELL_STYLE}
    duplicateItem={jest.fn( )}
    removeItem={jest.fn( )}
    selectObservationPhotos={jest.fn( )}
    separateItem={jest.fn( )}
  />,
);

describe( "GroupPhotoImage", ( ) => {
  beforeAll( async ( ) => {
    await initI18next( );
  } );

  // FasterImageView only draws a GIF's first frame, so a video imported as a
  // GIF looked like a photo
  it( "draws a video's GIF with the image view that plays it", ( ) => {
    const uri = "file:///videoLibrary/clip.gif";
    renderCell( { image: { uri }, croppable: false } );

    expect( screen.UNSAFE_getByType( Image ).props.source ).toEqual( { uri } );
    expect( screen.UNSAFE_queryByType( FasterImageView ) ).toBeNull( );
  } );
} );
