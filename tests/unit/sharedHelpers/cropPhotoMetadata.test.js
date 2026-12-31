import { copyFile } from "@dr.pogodin/react-native-fs";
import { photoLibraryPhotosPath, usbStagingPath } from "appConstants/paths";
import {
  cropOriginalPathFromUri,
  cropOriginalUriFromPath,
  normalizedCropToStorage,
  preserveCropOriginalPath,
  savedNormalizedCrop,
} from "sharedHelpers/cropPhotoMetadata";

describe( "cropPhotoMetadata", ( ) => {
  describe( "savedNormalizedCrop", ( ) => {
    it( "returns null when crop metadata is incomplete", ( ) => {
      expect( savedNormalizedCrop( { cropX: 0.1 } ) ).toBeNull( );
    } );

    it( "returns a normalized crop when all fields are present", ( ) => {
      expect( savedNormalizedCrop( {
        cropX: 0.1,
        cropY: 0.2,
        cropW: 0.3,
        cropH: 0.3,
      } ) ).toEqual( {
        x: 0.1,
        y: 0.2,
        w: 0.3,
        h: 0.3,
      } );
    } );
  } );

  describe( "normalizedCropToStorage", ( ) => {
    it( "maps a normalized crop to storage fields", ( ) => {
      expect( normalizedCropToStorage( {
        x: 0.4,
        y: 0.5,
        w: 0.2,
        h: 0.2,
      } ) ).toEqual( {
        cropX: 0.4,
        cropY: 0.5,
        cropW: 0.2,
        cropH: 0.2,
      } );
    } );
  } );

  describe( "cropOriginalUriFromPath", ( ) => {
    it( "builds a file uri from a photoUploads path", ( ) => {
      const uri = cropOriginalUriFromPath( "photoUploads/original.jpg" );
      expect( uri ).toMatch( /^file:\/\// );
      expect( uri ).toContain( "original.jpg" );
    } );

    it( "finds an imported original after an app update moved the container", ( ) => {
      const stored = cropOriginalPathFromUri( "file:///old/Documents/usbStaging/1_IMG.JPG" );
      expect( stored ).toBe( "usbStaging/1_IMG.JPG" );
      expect( cropOriginalUriFromPath( stored ) ).toBe( `file://${usbStagingPath}/1_IMG.JPG` );
    } );
  } );

  describe( "preserveCropOriginalPath", ( ) => {
    beforeEach( ( ) => copyFile.mockClear( ) );

    it( "uses an imported file where it is", async ( ) => {
      expect( await preserveCropOriginalPath( `file://${usbStagingPath}/1_IMG.JPG` ) )
        .toBe( "usbStaging/1_IMG.JPG" );
      expect( await preserveCropOriginalPath( `file://${photoLibraryPhotosPath}/a.jpg` ) )
        .toBe( "galleryPhotos/a.jpg" );
      expect( copyFile ).not.toHaveBeenCalled( );
    } );

    it( "copies any other file, which may not last", async ( ) => {
      expect( await preserveCropOriginalPath( "file:///caches/inatCropSources/a.jpg" ) )
        .toMatch( /^photoUploads\/.*-crop-original\.jpg$/ );
      expect( copyFile ).toHaveBeenCalledTimes( 1 );
    } );

    it( "keeps a GIF a GIF, so it still plays", async ( ) => {
      expect( await preserveCropOriginalPath( "file:///caches/inatCropSources/a.gif" ) )
        .toMatch( /^photoUploads\/.*-crop-original\.gif$/ );
    } );
  } );
} );
