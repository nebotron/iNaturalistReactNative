import { render, screen } from "@testing-library/react-native";
import SharedZoomableImage from "components/MediaViewer/SharedZoomableImage";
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
    separateItem={jest.fn( )}
    toggleSelected={jest.fn( )}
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
    renderCell( { image: { uri } } );

    expect( screen.UNSAFE_getByType( Image ).props.source ).toEqual( { uri } );
    expect( screen.UNSAFE_queryByType( FasterImageView ) ).toBeNull( );
  } );

  it( "plays a GIF picked from the library", ( ) => {
    const uri = "file:///galleryPhotos/IMG_1.GIF";
    renderCell( { image: { uri } } );

    expect( screen.UNSAFE_getByType( Image ).props.source ).toEqual( { uri } );
    expect( screen.UNSAFE_queryByType( FasterImageView ) ).toBeNull( );
  } );

  // The sharper copy a cropped photo gets on top would freeze the animation
  it( "can be pinched, and plays while cropped", ( ) => {
    const original = "file:///videoLibrary/clip.gif";
    renderCell( {
      image: {
        uri: "file:///photoUploads/cropped.gif",
        cropOriginalUri: original,
        crop: {
          x: 0.2, y: 0.2, w: 0.3, h: 0.3,
        },
      },
    } );

    expect( screen.UNSAFE_getByType( SharedZoomableImage ) ).toBeTruthy( );
    expect( screen.UNSAFE_getByType( Image ).props.source ).toEqual( { uri: original } );
    expect( screen.UNSAFE_queryByType( FasterImageView ) ).toBeNull( );
  } );
} );
