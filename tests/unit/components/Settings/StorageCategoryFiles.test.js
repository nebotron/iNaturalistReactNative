import { screen, userEvent } from "@testing-library/react-native";
import StorageCategoryFiles from "components/Settings/StorageCategoryFiles";
import React from "react";
import { renderComponent } from "tests/helpers/render";

const mockFile = ( name, bytes, lastUsedAt, kind = "image" ) => ( {
  bytes,
  createdAt: Date.UTC( 2026, 0, 1 ),
  kind,
  lastUsedAt,
  modifiedAt: lastUsedAt,
  name,
  path: `/documents/${name}`,
} );

jest.mock( "sharedHelpers/storageFiles", ( ) => ( {
  ...jest.requireActual( "sharedHelpers/storageFiles" ),
  getStorageFiles: jest.fn( ( ) => Promise.resolve( [
    mockFile( "old.jpg", 3 * 1048576, Date.UTC( 2026, 1, 1, 12 ) ),
    mockFile( "new.jpg", 1048576, Date.UTC( 2026, 5, 1, 12 ) ),
  ] ) ),
} ) );

jest.mock( "sharedHelpers/imageFileSize", ( ) => ( {
  __esModule: true,
  default: jest.fn( ( ) => Promise.resolve( { w: 2048, h: 1365 } ) ),
} ) );

jest.mock( "@react-navigation/native", ( ) => ( {
  ...jest.requireActual( "@react-navigation/native" ),
  useRoute: ( ) => ( { params: { category: "photos" } } ),
} ) );

const actor = userEvent.setup( );
const rowNames = ( ) => screen
  .getAllByRole( "button", { name: /\.jpg/ } )
  .map( row => row.props.accessibilityLabel.split( "," )[0] );

describe( "StorageCategoryFiles", ( ) => {
  it( "shows each image with its size and when it was last used", async ( ) => {
    renderComponent( <StorageCategoryFiles /> );
    expect( await screen.findByText( "2 files, 4.0 MB" ) ).toBeVisible( );
    expect( screen.getByTestId( "StorageFileThumbnail.image./documents/old.jpg" ) ).toBeVisible( );
    expect( screen.getByText( "3.0 MB" ) ).toBeVisible( );
    expect( screen.getByText( /Last used .*2026-02-01/ ) ).toBeVisible( );
  } );

  it( "sorts by size, then by last use", async ( ) => {
    renderComponent( <StorageCategoryFiles /> );
    await screen.findByText( "2 files, 4.0 MB" );
    expect( rowNames( ) ).toEqual( ["old.jpg", "new.jpg"] );
    await actor.press( screen.getByRole( "tab", { name: "RECENT" } ) );
    expect( rowNames( ) ).toEqual( ["new.jpg", "old.jpg"] );
  } );

  it( "opens an image with its details", async ( ) => {
    renderComponent( <StorageCategoryFiles /> );
    await actor.press( await screen.findByRole( "button", { name: /old\.jpg/ } ) );
    expect( await screen.findByText( "3.0 MB · 2048 × 1365" ) ).toBeVisible( );
    expect( screen.getByTestId( "CustomImageZoom.file:///documents/old.jpg" ) ).toBeVisible( );
  } );
} );
