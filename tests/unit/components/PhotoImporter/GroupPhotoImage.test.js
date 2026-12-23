import { render, screen } from "@testing-library/react-native";
import GroupPhotoImage from "components/PhotoImporter/GroupPhotoImage";
import React from "react";
import { Image } from "react-native";

const CELL_STYLE = { width: 100, height: 100 };

const renderCell = photo => render(
  <GroupPhotoImage
    duplicateItem={jest.fn( )}
    isSelected={false}
    item={{ photos: [photo] }}
    removeItem={jest.fn( )}
    selectObservationPhotos={jest.fn( )}
    separateItem={jest.fn( )}
    style={CELL_STYLE}
  />,
);

// Neither image view carries a role or label: which one draws is the assertion
const plainImages = uri => screen.UNSAFE_queryAllByType( Image )
  .filter( image => image.props.source?.uri === uri );
const fasterImages = uri => screen.root.findAll( node => (
  typeof node.type === "string" && node.props.source?.url === uri
) );

describe( "GroupPhotoImage", ( ) => {
  // FasterImageView draws only a GIF's first frame; <Image> plays it
  it( "draws a GIF made from a video with the image view that animates", ( ) => {
    const uri = "file:///videoLibrary/clip.gif";
    renderCell( { image: { uri }, croppable: false } );

    expect( plainImages( uri ) ).toHaveLength( 1 );
    expect( fasterImages( uri ) ).toHaveLength( 0 );
  } );

  it( "keeps drawing photos with the pinchable full-resolution view", ( ) => {
    const uri = "file:///galleryPhotos/photo.jpg";
    renderCell( { image: { uri } } );

    expect( fasterImages( uri ).length ).toBeGreaterThan( 0 );
  } );
} );
