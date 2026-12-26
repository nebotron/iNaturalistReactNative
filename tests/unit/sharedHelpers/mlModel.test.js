import ensureLocalImageForCrop from "sharedHelpers/ensureLocalImageForCrop";
import { predictImage } from "sharedHelpers/mlModel";
import { getPredictionsForImage } from "vision-camera-plugin-inatvision";

jest.mock( "sharedHelpers/ensureLocalImageForCrop", ( ) => ( {
  __esModule: true,
  default: jest.fn( async ( ) => "file:///downloaded.jpg" ),
} ) );

describe( "predictImage", ( ) => {
  beforeEach( ( ) => {
    getPredictionsForImage.mockClear( );
    ensureLocalImageForCrop.mockClear( );
  } );

  it( "downloads a remote photo, which the plugin can't open itself", async ( ) => {
    const remoteUri = "https://example.com/photos/1/medium.jpg";
    await predictImage( remoteUri );
    expect( ensureLocalImageForCrop ).toHaveBeenCalledWith( remoteUri );
    expect( getPredictionsForImage )
      .toHaveBeenCalledWith( expect.objectContaining( { uri: "file:///downloaded.jpg" } ) );
  } );

  it.each( [
    ["file:///photo.jpg", "file:///photo.jpg"],
    ["/photo.jpg", "file:///photo.jpg"],
    ["ph://ASSET-1", "ph://ASSET-1"],
  ] )( "passes %s to the plugin without a download", async ( uri, expected ) => {
    await predictImage( uri );
    expect( ensureLocalImageForCrop ).not.toHaveBeenCalled( );
    expect( getPredictionsForImage )
      .toHaveBeenCalledWith( expect.objectContaining( { uri: expected } ) );
  } );
} );
