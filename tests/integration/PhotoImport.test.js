import { copyFile } from "@dr.pogodin/react-native-fs";
import { faker } from "@faker-js/faker";
import { CameraRoll } from "@react-native-camera-roll/camera-roll";
import {
  fireEvent,
  screen,
  userEvent,
  waitFor,
} from "@testing-library/react-native";
import initI18next from "i18n/initI18next";
import { NativeModules } from "react-native";
import {
  forgetUploadedDevicePhotoUris,
  recordUploadedDevicePhotoUris,
} from "sharedHelpers/duplicateUploadedDevicePhotos";
import { isStagedPhotoScheduledForDeletion, startStagingClocks } from "sharedHelpers/usbStaging";
import {
  mockInteractionManagerRunAfterInteractions,
  navigateToPhotoImporterFromMyObs,
  pressPhotoGalleryDone,
  waitForMyObservationsScreen,
  waitForMyObsGridItems,
} from "tests/helpers/addObsBottomSheet";
import { renderApp } from "tests/helpers/render";
import setStoreStateLayout from "tests/helpers/setStoreStateLayout";
import setupUniqueRealm from "tests/helpers/uniqueRealm";

// We're explicitly testing navigation here so we want react-navigation
// working normally
jest.unmock( "@react-navigation/native" );

// Importing writes the original asset's bytes out through this native module,
// and there's no fallback: without it every copy fails and no import can
// produce anything.
NativeModules.ImageCropper = {
  ...NativeModules.ImageCropper,
  exportPHAsset: async ( phUri, destPath ) => ( { uri: destPath, attempts: 1 } ),
};

// Imported observations are saved in the background after the user has already
// been sent back to My Observations, so a test that wants to be the user
// starting another import mid-save needs that background work to still be
// running. Only the test that cares sets a delay.
global.mockSaveObservationsDelayMs = 0;
jest.mock( "sharedHelpers/applyTrackedLocationToPhotos", ( ) => {
  const actual = jest.requireActual( "sharedHelpers/applyTrackedLocationToPhotos" );
  return {
    ...actual,
    saveObservationsAndApplyTrackedLocation: async ( ...args ) => {
      if ( global.mockSaveObservationsDelayMs > 0 ) {
        await new Promise( resolve => {
          setTimeout( resolve, global.mockSaveObservationsDelayMs );
        } );
      }
      return actual.saveObservationsAndApplyTrackedLocation( ...args );
    },
  };
} );

// UNIQUE REALM SETUP
const mockRealmIdentifier = __filename;
const { mockRealmModelsIndex, uniqueRealmBeforeAll, uniqueRealmAfterAll } = setupUniqueRealm(
  mockRealmIdentifier,
);
jest.mock( "realmModels/index", ( ) => mockRealmModelsIndex );
jest.mock( "providers/contexts", ( ) => {
  const originalModule = jest.requireActual( "providers/contexts" );
  const { makeRealmHooks } = jest.requireActual( "tests/helpers/uniqueRealm" );
  return {
    __esModule: true,
    ...originalModule,
    RealmContext: {
      ...originalModule.RealmContext,
      ...makeRealmHooks( __filename ),
    },
  };
} );
beforeAll( uniqueRealmBeforeAll );
afterAll( uniqueRealmAfterAll );
// /UNIQUE REALM SETUP

const mockUser = require( "tests/factory" ).default( "LocalUser" );
// Mock useCurrentUser hook
jest.mock( "sharedHooks/useCurrentUser", () => ( {
  __esModule: true,
  default: jest.fn( () => mockUser ),
} ) );

jest.mock( "sharedHooks/useObservationCounts", () => {
  const { UNSYNCED_FILTER } = jest.requireActual( "realmModels/Observation" );
  return {
    __esModule: true,
    default: () => {
      const realm = global.mockRealms[__filename];
      if ( !realm ) {
        return {
          numUnuploadedObservations: 0,
          numObsMissingBasics: 0,
          numObsMissingLocationOrDate: 0,
          numUnuploadedObsNoTaxon: 0,
        };
      }
      const unsynced = realm.objects( "Observation" ).filtered( UNSYNCED_FILTER );
      return {
        numUnuploadedObservations: unsynced.length,
        numObsMissingBasics: unsynced
          .filter( obs => obs.missingBasics( ) ).length,
        numObsMissingLocationOrDate: unsynced
          .filter( obs => obs.missingLocationOrDate( ) ).length,
        numUnuploadedObsNoTaxon: unsynced
          .filter( obs => !obs.taxon ).length,
      };
    },
  };
} );

beforeAll( async () => {
  await initI18next();
  mockInteractionManagerRunAfterInteractions( );
} );

const galleryPath = "file://document/directory/path/galleryPhotos";

// The photo picker hides device photos it has already imported, and that
// history lives in this file's realm for the whole run, so every test needs
// its own photos or it inherits the previous test's imports as hidden.
const makeMockNode = ( name, timestamp ) => ( {
  id: `MOCK-ID-${name}`,
  type: "image",
  group_name: "Camera Roll",
  image: {
    filename: `${name}.jpg`,
    filepath: `/path/to/${name}.jpg`,
    extension: "jpg",
    uri: `ph://MOCK-ID-${name}`,
    height: 1920,
    width: 1080,
    fileSize: 123456,
    playableDuration: NaN,
    orientation: 1,
  },
  timestamp,
  location: null,
} );

const makeGetPhotosResult = nodes => ( {
  page_info: { end_cursor: undefined, has_next_page: false },
  edges: nodes.map( node => ( { node } ) ),
} );

describe( "Photo Import", ( ) => {
  global.withAnimatedTimeTravelEnabled( { skipFakeTimers: true } );

  const actor = userEvent.setup( );

  beforeEach( async () => {
    setStoreStateLayout( {
      isDefaultMode: false,
      isAllAddObsOptionsMode: true,
    } );
  } );

  async function selectPhotosInGallery( nodes ) {
    await waitFor( ( ) => {
      expect( screen.getByTestId( `PhotoGallery.${nodes[0].image.uri}` ) ).toBeTruthy( );
    }, { timeout: 10_000 } );
    for ( const node of nodes ) {
      fireEvent.press( screen.getByTestId( `PhotoGallery.${node.image.uri}` ) );
    }
    await pressPhotoGalleryDone( );
  }

  async function groupPhotosIntoObservation( firstNode, secondNode ) {
    await waitFor( ( ) => {
      expect( screen.getByTestId( "GroupPhotos.list" ) ).toBeVisible( );
    }, { timeout: 10_000 } );
    const firstUri = `${galleryPath}/${firstNode.image.filename}`;
    const secondUri = `${galleryPath}/${secondNode.image.filename}`;
    const firstPhoto = await screen.findByTestId( `GroupPhotos.${firstUri}` );
    await actor.press( firstPhoto );
    const secondPhoto = await screen.findByTestId( `GroupPhotos.${secondUri}` );
    await actor.press( secondPhoto );
    const combineButton = await screen.findByLabelText( /Combine Photos/ );
    await actor.press( combineButton );
    const importButton = await screen.findByLabelText( /IMPORT 1 OBSERVATION/ );
    await actor.press( importButton );
  }

  it( "should create and save an observation with an imported photo", async ( ) => {
    const node = makeMockNode( "single_import", 1234567890 );
    jest.spyOn( CameraRoll, "getPhotos" ).mockResolvedValue(
      makeGetPhotosResult( [node] ),
    );
    renderApp( );
    await navigateToPhotoImporterFromMyObs();
    await selectPhotosInGallery( [node] );

    await waitFor( ( ) => {
      expect( screen.getByTestId( "GroupPhotos.list" ) ).toBeVisible( );
    }, { timeout: 10_000 } );
    const importButton = await screen.findByLabelText( /IMPORT 1 OBSERVATION/ );
    await actor.press( importButton );

    const obsGridItems = await waitForMyObsGridItems();
    expect( obsGridItems[0] ).toBeVisible();
    // It has no location, so it needs editing first and isn't offered for upload
    expect( await screen.findByTestId( /^UploadIcon\.needsEdit\./ ) ).toBeVisible( );
    expect( screen.queryByText( /Upload \d observation/ ) ).toBeNull( );
  } );

  it( "should create and save an observation with multiple imported photos", async ( ) => {
    const firstNode = makeMockNode( "multi_import_first", 1234567890 );
    const secondNode = makeMockNode( "multi_import_second", 1234567891 );
    jest.spyOn( CameraRoll, "getPhotos" ).mockResolvedValue(
      makeGetPhotosResult( [firstNode, secondNode] ),
    );
    renderApp( );
    await navigateToPhotoImporterFromMyObs();
    await selectPhotosInGallery( [firstNode, secondNode] );
    await groupPhotosIntoObservation( firstNode, secondNode );

    const obsGridItems = await waitForMyObsGridItems();
    expect( obsGridItems[0] ).toBeVisible();
  } );

  it( "should import a photo off a USB drive from where it was staged", async ( ) => {
    const node = makeMockNode( "usb_import", 1234567890 );
    node.image.uri = "file://document/directory/path/usbStaging/1_usb_import.jpg";
    jest.spyOn( CameraRoll, "getPhotos" ).mockResolvedValue(
      makeGetPhotosResult( [node] ),
    );
    renderApp( );
    await navigateToPhotoImporterFromMyObs();
    copyFile.mockClear( );
    await selectPhotosInGallery( [node] );

    expect( await screen.findByTestId( `GroupPhotos.${node.image.uri}` ) ).toBeVisible( );
    expect( await screen.findByLabelText( /IMPORT 1 OBSERVATION/ ) ).toBeVisible( );
    expect( copyFile ).not.toHaveBeenCalled( );
  } );

  it( "should not offer the photos of an import that is still saving", async ( ) => {
    const importedNode = makeMockNode( "still_saving_import", 1234567890 );
    const otherNode = makeMockNode( "still_saving_other", 1234567891 );
    jest.spyOn( CameraRoll, "getPhotos" ).mockResolvedValue(
      makeGetPhotosResult( [importedNode, otherNode] ),
    );
    global.mockSaveObservationsDelayMs = 3000;
    try {
      renderApp( );
      await navigateToPhotoImporterFromMyObs();
      await selectPhotosInGallery( [importedNode] );

      await waitFor( ( ) => {
        expect( screen.getByTestId( "GroupPhotos.list" ) ).toBeVisible( );
      }, { timeout: 10_000 } );
      const importButton = await screen.findByLabelText( /IMPORT 1 OBSERVATION/ );
      await actor.press( importButton );

      // The import sends the user back to My Obs and keeps saving in the
      // background, so this is a second import started while the first is
      // still going.
      await waitForMyObservationsScreen( );
      await navigateToPhotoImporterFromMyObs();
      await waitFor( ( ) => {
        expect( screen.getByTestId( `PhotoGallery.${otherNode.image.uri}` ) ).toBeTruthy( );
      }, { timeout: 10_000 } );
      expect( screen.queryByTestId( `PhotoGallery.${importedNode.image.uri}` ) ).toBeNull( );
    } finally {
      global.mockSaveObservationsDelayMs = 0;
    }
  } );

  it( "should not import photos deleted from the last batch along with the next one", async ( ) => {
    const deletedNodes = [1, 2].map( n => makeMockNode( `deleted_batch_${n}`, 1234567890 + n ) );
    const nextNode = makeMockNode( "after_deleted_batch", 1234567890 );
    jest.spyOn( CameraRoll, "getPhotos" ).mockResolvedValue(
      makeGetPhotosResult( [...deletedNodes, nextNode] ),
    );
    renderApp( );
    await navigateToPhotoImporterFromMyObs();
    await selectPhotosInGallery( deletedNodes );
    for ( const node of deletedNodes ) {
      const uri = `${galleryPath}/${node.image.filename}`;
      // eslint-disable-next-line no-await-in-loop
      const removeButton = await screen.findByTestId( `GroupPhotos.remove.${uri}` );
      fireEvent.press( removeButton );
    }

    // Deleting the last one goes back to the picker
    await waitFor( ( ) => {
      expect( screen.getByTestId( "PhotoGallery.done" ) ).toBeDisabled( );
    }, { timeout: 10_000 } );
    await selectPhotosInGallery( [nextNode] );

    expect( await screen.findByLabelText( /IMPORT 1 OBSERVATION/ ) ).toBeVisible( );
  } );

  it( "should keep the selection when going back to the picker to add more", async ( ) => {
    const deletedNode = makeMockNode( "add_more_deleted", 1234567892 );
    const keptNode = makeMockNode( "add_more_kept", 1234567891 );
    const addedNode = makeMockNode( "add_more_added", 1234567890 );
    jest.spyOn( CameraRoll, "getPhotos" ).mockResolvedValue(
      makeGetPhotosResult( [deletedNode, keptNode, addedNode] ),
    );
    renderApp( );
    await navigateToPhotoImporterFromMyObs();
    await selectPhotosInGallery( [deletedNode, keptNode] );
    const deletedUri = `${galleryPath}/${deletedNode.image.filename}`;
    fireEvent.press( await screen.findByTestId( `GroupPhotos.remove.${deletedUri}` ) );
    await screen.findByLabelText( /IMPORT 1 OBSERVATION/ );

    // What the native stack reports after an iOS back swipe
    fireEvent(
      screen.getByTestId( "GroupPhotos.list" ),
      "dismissed",
      { nativeEvent: { dismissCount: 1 } },
    );
    await waitFor( ( ) => {
      expect( screen.queryByTestId( "GroupPhotos.list" ) ).toBeNull( );
    } );
    await selectPhotosInGallery( [addedNode] );

    expect( await screen.findByLabelText( /IMPORT 2 OBSERVATIONS/ ) ).toBeVisible( );
  } );

  it( "should hide a photo that gets saved while the picker is open", async ( ) => {
    const savedNode = makeMockNode( "saved_while_open", 1234567890 );
    const keptNode = makeMockNode( "not_saved_while_open", 1234567891 );
    jest.spyOn( CameraRoll, "getPhotos" ).mockResolvedValue(
      makeGetPhotosResult( [savedNode, keptNode] ),
    );
    renderApp( );
    await navigateToPhotoImporterFromMyObs();
    await waitFor( ( ) => {
      expect( screen.getByTestId( `PhotoGallery.${savedNode.image.uri}` ) ).toBeTruthy( );
    }, { timeout: 10_000 } );

    // As an import saving in the background or an upload finishing would.
    const realm = global.mockRealms[__filename];
    recordUploadedDevicePhotoUris( realm, [`ph://${savedNode.id}`] );

    await waitFor( ( ) => {
      expect( screen.queryByTestId( `PhotoGallery.${savedNode.image.uri}` ) ).toBeNull( );
    }, { timeout: 10_000 } );
    expect( screen.getByTestId( `PhotoGallery.${keptNode.image.uri}` ) ).toBeTruthy( );
  } );

  it( "should hide photos marked as saved without importing them", async ( ) => {
    const savedNode = makeMockNode( "marked_as_saved", 1234567890 );
    const keptNode = makeMockNode( "not_marked_as_saved", 1234567891 );
    jest.spyOn( CameraRoll, "getPhotos" ).mockResolvedValue(
      makeGetPhotosResult( [savedNode, keptNode] ),
    );
    renderApp( );
    await navigateToPhotoImporterFromMyObs();
    await waitFor( ( ) => {
      expect( screen.getByTestId( `PhotoGallery.${savedNode.image.uri}` ) ).toBeTruthy( );
    }, { timeout: 10_000 } );
    fireEvent.press( screen.getByTestId( `PhotoGallery.${savedNode.image.uri}` ) );
    fireEvent.press( screen.getByTestId( "PhotoGallery.markAsSaved" ) );

    await waitFor( ( ) => {
      expect( screen.queryByTestId( `PhotoGallery.${savedNode.image.uri}` ) ).toBeNull( );
    } );
    expect( screen.getByTestId( `PhotoGallery.${keptNode.image.uri}` ) ).toBeTruthy( );
  } );

  it( "should hide USB photos on an observation or scheduled for deletion", async ( ) => {
    const cutShortNode = makeMockNode( "usb_import_cut_short", 1234567890 );
    const onObservationNode = makeMockNode( "usb_on_observation", 1234567892 );
    const savedWhileOpenNode = makeMockNode( "usb_saved_while_open", 1234567893 );
    const scheduledNode = makeMockNode( "usb_scheduled", 1234567891 );
    const nodes = [savedWhileOpenNode, onObservationNode, scheduledNode, cutShortNode];
    nodes.forEach( node => {
      node.image.uri = "file://document/directory/path/usbStaging/"
        + `1_${node.image.filename}`;
    } );
    const realm = global.mockRealms[__filename];
    const saveObservationWith = originalDevicePhotoUri => realm.write( ( ) => {
      realm.create( "Observation", {
        uuid: faker.string.uuid( ),
        observationPhotos: [{ uuid: faker.string.uuid( ), originalDevicePhotoUri }],
      } );
    } );
    recordUploadedDevicePhotoUris( realm, [cutShortNode, savedWhileOpenNode]
      .map( node => node.image.uri ) );
    // Imported before an app update moved the app's folder
    saveObservationWith( `file://old/container/usbStaging/1_${onObservationNode.image.filename}` );
    startStagingClocks( [scheduledNode.image.uri] );
    jest.spyOn( CameraRoll, "getPhotos" ).mockResolvedValue(
      makeGetPhotosResult( nodes ),
    );
    renderApp( );
    await navigateToPhotoImporterFromMyObs();
    expect( await screen.findByTestId(
      `PhotoGallery.${cutShortNode.image.uri}`,
      {},
      { timeout: 10_000 },
    ) ).toBeVisible( );
    expect( screen.getByTestId( `PhotoGallery.${savedWhileOpenNode.image.uri}` ) ).toBeVisible( );
    expect( screen.queryByTestId( `PhotoGallery.${onObservationNode.image.uri}` ) ).toBeNull( );
    expect( screen.queryByTestId( `PhotoGallery.${scheduledNode.image.uri}` ) ).toBeNull( );

    saveObservationWith( savedWhileOpenNode.image.uri );
    await waitFor( ( ) => {
      expect( screen.queryByTestId( `PhotoGallery.${savedWhileOpenNode.image.uri}` ) ).toBeNull( );
    }, { timeout: 10_000 } );
  } );

  it( "should do nothing to USB photos marked as saved", async ( ) => {
    const usbNode = makeMockNode( "usb_marked_as_saved", 1234567890 );
    usbNode.image.uri = "file://document/directory/path/usbStaging/1_usb_marked.jpg";
    const libraryNode = makeMockNode( "library_marked_as_saved", 1234567891 );
    jest.spyOn( CameraRoll, "getPhotos" ).mockResolvedValue(
      makeGetPhotosResult( [libraryNode, usbNode] ),
    );
    renderApp( );
    await navigateToPhotoImporterFromMyObs();
    await screen.findByTestId( `PhotoGallery.${usbNode.image.uri}`, {}, { timeout: 10_000 } );
    fireEvent.press( screen.getByTestId( `PhotoGallery.${usbNode.image.uri}` ) );
    fireEvent.press( screen.getByTestId( `PhotoGallery.${libraryNode.image.uri}` ) );
    fireEvent.press( screen.getByTestId( "PhotoGallery.markAsSaved" ) );

    await waitFor( ( ) => {
      expect( screen.queryByTestId( `PhotoGallery.${libraryNode.image.uri}` ) ).toBeNull( );
    } );
    expect( screen.getByTestId( `PhotoGallery.${usbNode.image.uri}` ) ).toBeVisible( );
    expect( isStagedPhotoScheduledForDeletion( usbNode.image.uri ) ).toBe( false );
    expect( global.mockRealms[__filename]
      .objectForPrimaryKey( "UploadedDevicePhotoUri", usbNode.image.uri ) ).toBeNull( );
  } );

  it( "should ask for larger pages while every loaded photo is hidden", async ( ) => {
    const hiddenNodes = [1, 2, 3].map( n => makeMockNode( `hidden_page_${n}`, 1234567890 - n ) );
    const shownNode = makeMockNode( "shown_after_hidden_pages", 1234567800 );
    const realm = global.mockRealms[__filename];
    recordUploadedDevicePhotoUris( realm, hiddenNodes.map( node => `ph://${node.id}` ) );
    const pages = {
      start: { nodes: [hiddenNodes[0]], next: "page2" },
      page2: { nodes: [hiddenNodes[1]], next: "page3" },
      page3: { nodes: [hiddenNodes[2]], next: "page4" },
      page4: { nodes: [shownNode], next: undefined },
    };
    const getPhotos = jest.spyOn( CameraRoll, "getPhotos" ).mockImplementation(
      async ( { after } ) => {
        const page = pages[after ?? "start"];
        return {
          page_info: { end_cursor: page.next, has_next_page: !!page.next },
          edges: page.nodes.map( node => ( { node } ) ),
        };
      },
    );
    // The spy is shared with earlier tests
    getPhotos.mockClear( );
    renderApp( );
    await navigateToPhotoImporterFromMyObs();
    await waitFor( ( ) => {
      expect( screen.getByTestId( `PhotoGallery.${shownNode.image.uri}` ) ).toBeVisible( );
    }, { timeout: 10_000 } );
    const pickerPageSizes = getPhotos.mock.calls
      .filter( ( [params] ) => params.assetType === "All" )
      .map( ( [params] ) => params.first );
    expect( pickerPageSizes ).toEqual( [60, 120, 240, 480] );
  } );

  describe( "when reopened", ( ) => {
    const hiddenNodes = [1, 2, 3].map( n => makeMockNode( `resume_hidden_${n}`, 1334567890 - n ) );
    const shownNode = makeMockNode( "resume_shown", 1334567800 );
    const addedNode = makeMockNode( "added_from_sd_card", 1334567850 );
    // What the change history lists since the last open's token
    let changedAssets = [];
    let historyReason;
    let assetNodes;
    let getPhotos;

    beforeAll( ( ) => {
      NativeModules.PhotoLibraryChanges = {
        currentToken: async ( ) => "token",
        // Filtered by date the way the native module does
        changedAssetsSince: async ( _token, after ) => ( historyReason
          ? { assets: null, reason: historyReason }
          : { assets: changedAssets.filter( asset => asset.timestamp > after ) } ),
        assetNodes: async uris => assetNodes( uris ),
      };
    } );

    afterAll( ( ) => {
      delete NativeModules.PhotoLibraryChanges;
    } );

    beforeEach( ( ) => {
      changedAssets = [];
      historyReason = undefined;
      assetNodes = jest.fn( async uris => [addedNode].filter(
        node => uris.includes( node.image.uri ),
      ) );
      const realm = global.mockRealms[__filename];
      recordUploadedDevicePhotoUris( realm, hiddenNodes.map( node => `ph://${node.id}` ) );
      // The whole library, newest first, filtered the way CameraRoll does
      const library = [...hiddenNodes, shownNode];
      getPhotos = jest.spyOn( CameraRoll, "getPhotos" ).mockImplementation(
        async ( { fromTime, toTime } ) => {
          const nodes = library.filter( node => (
            ( !fromTime || node.timestamp > Math.floor( fromTime / 1000 ) )
            && ( !toTime || node.timestamp <= Math.floor( toTime / 1000 ) )
          ) );
          return {
            page_info: { end_cursor: undefined, has_next_page: false },
            edges: nodes.map( node => ( { node } ) ),
          };
        },
      );
    } );

    const openPicker = async ( ) => {
      getPhotos.mockClear( );
      await navigateToPhotoImporterFromMyObs( );
      await waitFor( ( ) => {
        expect( screen.getByTestId( `PhotoGallery.${shownNode.image.uri}` ) ).toBeVisible( );
      }, { timeout: 10_000 } );
      return getPhotos.mock.calls
        .filter( ( [params] ) => params.assetType === "All" )
        .map( ( [params] ) => params );
    };

    const closePicker = async ( ) => {
      await actor.press( screen.getByLabelText( "Cancel" ) );
      await waitForMyObservationsScreen( );
    };

    const readsFromTop = reads => reads.some( params => !params.fromTime && !params.toTime );

    it( "should start at the newest photo it showed last time", async ( ) => {
      renderApp( );
      await openPicker( );
      await closePicker( );
      const reads = await openPicker( );
      expect( readsFromTop( reads ) ).toBe( false );
      expect( reads ).toEqual( [expect.objectContaining( { toTime: 1334567801000 } )] );
    } );

    it( "should show an unsaved photo added among the saved ones above it", async ( ) => {
      renderApp( );
      await openPicker( );
      await closePicker( );
      changedAssets = [{ uri: addedNode.image.uri, timestamp: addedNode.timestamp }];
      const reads = await openPicker( );
      expect( readsFromTop( reads ) ).toBe( false );
      expect( screen.getByTestId( `PhotoGallery.${addedNode.image.uri}` ) ).toBeVisible( );
    } );

    it( "should leave out a saved photo added above it", async ( ) => {
      renderApp( );
      await openPicker( );
      await closePicker( );
      // A faved USB photo saved to Photos with the date it was taken
      const faved = "ph://MOCK-ID-faved_usb_photo";
      recordUploadedDevicePhotoUris( global.mockRealms[__filename], [faved] );
      changedAssets = [{ uri: faved, timestamp: 1334567850 }];
      const reads = await openPicker( );
      expect( readsFromTop( reads ) ).toBe( false );
      expect( assetNodes ).not.toHaveBeenCalled( );
    } );

    it( "should read from the top after a saved photo is unhidden", async ( ) => {
      renderApp( );
      await openPicker( );
      await closePicker( );
      forgetUploadedDevicePhotoUris(
        global.mockRealms[__filename],
        [`ph://${hiddenNodes[0].id}`],
      );
      const reads = await openPicker( );
      expect( readsFromTop( reads ) ).toBe( true );
    } );

    it( "should read from the top when the change history can't be read", async ( ) => {
      renderApp( );
      await openPicker( );
      await closePicker( );
      historyReason = "history_1";
      const reads = await openPicker( );
      expect( readsFromTop( reads ) ).toBe( true );
    } );
  } );
} );
