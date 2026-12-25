import {
  addPendingUsbDeletes,
  clearPendingUsbDeletes,
  finishUsbImportedNames,
  forgetStaleUsbNames,
  getPendingUsbDeletes,
  markUsbImagesImported,
} from "sharedHelpers/usbStorage";

const mockListNewImages = jest.fn( );
jest.mock( "react-native", ( ) => {
  const actual = jest.requireActual( "react-native" );
  actual.NativeModules.UsbStorage = {
    listNewImages: ( ...args ) => mockListNewImages( ...args ),
  };
  return actual;
} );

// The MMKV store the helpers write to, in memory.
const mockStore = new Map( );

jest.mock( "react-native-mmkv", ( ) => ( {
  MMKV: class {
    // eslint-disable-next-line class-methods-use-this
    getString( key ) { return mockStore.get( key ); }

    // eslint-disable-next-line class-methods-use-this
    set( key, value ) { mockStore.set( key, value ); }

    // eslint-disable-next-line class-methods-use-this
    contains( key ) { return mockStore.has( key ); }

    // eslint-disable-next-line class-methods-use-this
    delete( key ) { mockStore.delete( key ); }
  },
} ) );

const DAY_MS = 24 * 60 * 60 * 1000;

describe( "pending USB deletions", ( ) => {
  beforeEach( ( ) => {
    mockStore.clear( );
    jest.useRealTimers( );
  } );

  // Each file is marked imported the moment it saves, but the card is only
  // emptied once the whole batch is saved. A run iOS suspends in between would
  // otherwise leave those photos on the card and invisible to every later scan.
  it( "remembers files saved but not yet deleted from the card", ( ) => {
    addPendingUsbDeletes( ["IMG_1.CR3", "IMG_2.CR3"] );

    expect( getPendingUsbDeletes( ) ).toEqual( ["IMG_1.CR3", "IMG_2.CR3"] );
  } );

  it( "forgets a path once the card has deleted it", ( ) => {
    addPendingUsbDeletes( ["IMG_1.CR3", "IMG_2.CR3"] );
    clearPendingUsbDeletes( ["IMG_1.CR3"] );

    expect( getPendingUsbDeletes( ) ).toEqual( ["IMG_2.CR3"] );
  } );

  // Nothing in a relative path says which card it came from, and a freshly
  // formatted card starts numbering at IMG_0001 again. An entry old enough to
  // have outlived the card that produced it must never be handed to a delete:
  // the file it names may be a photo on another card that was never imported.
  it( "will not delete a path older than the card that produced it", ( ) => {
    jest.useFakeTimers( ).setSystemTime( new Date( "2026-09-01T00:00:00Z" ) );
    addPendingUsbDeletes( ["IMG_1.CR3"] );

    jest.setSystemTime( new Date( "2026-09-01T00:00:00Z" ).getTime( ) + DAY_MS + 1000 );

    expect( getPendingUsbDeletes( ) ).toEqual( [] );
  } );

  it( "still deletes a path from the run that just saved it", ( ) => {
    jest.useFakeTimers( ).setSystemTime( new Date( "2026-09-01T00:00:00Z" ) );
    addPendingUsbDeletes( ["IMG_1.CR3"] );

    // The ordinary case: the next scan, ten seconds later.
    jest.setSystemTime( new Date( "2026-09-01T00:00:00Z" ).getTime( ) + 10_000 );

    expect( getPendingUsbDeletes( ) ).toEqual( ["IMG_1.CR3"] );
  } );
} );

describe( "names of imported USB files", ( ) => {
  const names = key => JSON.parse( mockStore.get( key ) ?? "[]" );

  beforeEach( ( ) => {
    mockStore.clear( );
    mockStore.set( "importedNames", JSON.stringify( ["OLD_1.CR3"] ) );
  } );

  it( "leaves the full list alone while a run saves files", ( ) => {
    const before = mockStore.get( "importedNames" );
    markUsbImagesImported( ["IMG_1.CR3"] );
    markUsbImagesImported( ["IMG_2.CR3"] );

    expect( mockStore.get( "importedNames" ) ).toBe( before );
    expect( names( "importedNamesThisRun" ) ).toEqual( ["IMG_1.CR3", "IMG_2.CR3"] );
  } );

  it( "adds the run's names to the full list when it ends", ( ) => {
    markUsbImagesImported( ["IMG_1.CR3"] );
    finishUsbImportedNames( );

    expect( names( "importedNames" ) ).toEqual( ["OLD_1.CR3", "IMG_1.CR3"] );
    expect( names( "importedNamesThisRun" ) ).toEqual( [] );
  } );

  it( "drops only the names the drive deleted", ( ) => {
    markUsbImagesImported( ["IMG_1.CR3", "IMG_2.CR3"] );
    finishUsbImportedNames( ["IMG_1.CR3"] );

    expect( names( "importedNames" ) ).toEqual( ["OLD_1.CR3", "IMG_2.CR3"] );
  } );

  describe( "of files no longer on the drive", ( ) => {
    beforeEach( ( ) => {
      mockListNewImages.mockReset( );
      mockStore.set( "importedNames", JSON.stringify( ["GONE.CR3", "KEPT.CR3"] ) );
    } );

    it( "are all forgotten when the scan found none", async ( ) => {
      await forgetStaleUsbNames( { available: true, alreadyImportedCount: 0 } );

      expect( names( "importedNames" ) ).toEqual( [] );
      expect( mockListNewImages ).not.toHaveBeenCalled( );
    } );

    it( "are forgotten without the ones still there", async ( ) => {
      mockListNewImages.mockResolvedValue( {
        available: true, images: [{ relativePath: "KEPT.CR3" }, { relativePath: "NEW.CR3" }],
      } );
      await forgetStaleUsbNames( { available: true, alreadyImportedCount: 1 } );

      expect( mockListNewImages ).toHaveBeenCalledWith( [], 0 );
      expect( names( "importedNames" ) ).toEqual( ["KEPT.CR3"] );
    } );

    it( "are kept while still to be deleted from an unplugged drive", async ( ) => {
      addPendingUsbDeletes( ["GONE.CR3"] );
      await forgetStaleUsbNames( { available: true, alreadyImportedCount: 0 } );

      expect( names( "importedNames" ) ).toEqual( ["GONE.CR3"] );
    } );

    it( "are kept when the drive can't be read", async ( ) => {
      await forgetStaleUsbNames( { available: false } );
      mockListNewImages.mockRejectedValue( new Error( "unplugged" ) );
      await forgetStaleUsbNames( { available: true, alreadyImportedCount: 1 } );

      expect( names( "importedNames" ) ).toEqual( ["GONE.CR3", "KEPT.CR3"] );
    } );

    it( "are only looked for once, as a later drive may be another card", async ( ) => {
      await forgetStaleUsbNames( { available: true, alreadyImportedCount: 0 } );
      markUsbImagesImported( ["OTHER_CARD.CR3"] );
      finishUsbImportedNames( );
      await forgetStaleUsbNames( { available: true, alreadyImportedCount: 0 } );

      expect( names( "importedNames" ) ).toEqual( ["OTHER_CARD.CR3"] );
    } );
  } );
} );
