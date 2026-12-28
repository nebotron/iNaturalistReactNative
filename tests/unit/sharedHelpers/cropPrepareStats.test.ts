import {
  noteCropPrepared,
  noteCropPrepareMoved,
  noteCropPrepareReleased,
  noteCropPreparesCleared,
  noteCropPrepareShown,
} from "sharedHelpers/cropPrepareStats";

const mockInfoWithExtra = jest.fn( );
jest.mock( "sharedHelpers/logger", ( ) => ( {
  log: {
    extend: ( ) => ( {
      infoWithExtra: ( ...args: unknown[] ) => mockInfoWithExtra( ...args ),
    } ),
  },
} ) );

describe( "cropPrepareStats", ( ) => {
  it( "says what became of each prepared photo", ( ) => {
    noteCropPrepared( "ph://1", "picker" );
    noteCropPrepared( "ph://2", "picker" );
    noteCropPrepared( "file://3", "queue" );
    noteCropPrepared( "file://4", "queue" );
    noteCropPrepareMoved( "ph://1", "file://1" );
    noteCropPrepareShown( "file://1" );
    // Released once cropped, which isn't dropping it unused
    noteCropPrepareReleased( "file://1" );
    noteCropPrepareShown( "file://3" );
    noteCropPrepareShown( "file://3" );
    noteCropPrepareReleased( "file://4" );
    noteCropPreparesCleared( );

    expect( mockInfoWithExtra ).toHaveBeenLastCalledWith( "crop_prepare_use", {
      preparedPicker: 2,
      preparedQueue: 2,
      repeated: 0,
      shownPicker: 1,
      shownQueue: 1,
      clearedPicker: 1,
      clearedQueue: 0,
      released: 1,
      stillWaiting: 0,
    } );

    noteCropPrepared( "ph://2", "picker" );
    noteCropPreparesCleared( );
    expect( mockInfoWithExtra ).toHaveBeenLastCalledWith(
      "crop_prepare_use",
      expect.objectContaining( { preparedPicker: 1, repeated: 1, clearedPicker: 1 } ),
    );

    noteCropPreparesCleared( );
    expect( mockInfoWithExtra ).toHaveBeenCalledTimes( 2 );
  } );
} );
