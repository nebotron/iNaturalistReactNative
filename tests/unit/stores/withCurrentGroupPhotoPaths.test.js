import { groupCropResumeParams } from "components/SharedComponents/ImageCrop/groupCropResume";
import withCurrentContainerPaths from "sharedHelpers/currentContainerPaths";
import useStore, { withCurrentGroupPhotoPaths } from "stores/useStore";

const APPS = "/var/mobile/Containers/Data/Application";
const OLD = `${APPS}/C1226768-B488-48A9-A6CC-C7206099BA40`;
const NEW = `${APPS}/B7862A9C-67A6-49FC-8CEE-179CE8E3A3A1`;
const update = value => withCurrentContainerPaths( value, `${NEW}/Documents` );

describe( "withCurrentContainerPaths", ( ) => {
  it( "points every saved path at the current container", ( ) => {
    const saved = container => [{
      photos: [{
        image: {
          uri: `file://${container}/Documents/photoUploads/crop.jpg`,
          key: `file://${container}/Documents/galleryPhotos/1_a b.JPG`,
          crop: { x: 0, y: 0.5 },
        },
        videoUri: "ph://ABC/L0/001",
        croppable: false,
      }],
      soundUri: `${container}/Library/Caches/video_audio_1.m4a`,
    }];
    expect( update( saved( OLD ) ) ).toEqual( saved( NEW ) );
    expect( update( saved( NEW ) ) ).toEqual( saved( NEW ) );
  } );

  it( "handles a simulator's container", ( ) => {
    const sim = "/Users/a/CoreSimulator/Devices/D/data/Containers/Data/Application";
    const saved = `file://${sim}/OLD/Documents/a.jpg`;
    expect( withCurrentContainerPaths( saved, `${sim}/NEW/Documents` ) )
      .toBe( `file://${sim}/NEW/Documents/a.jpg` );
  } );

  it.each( [
    "ph://ABC/L0/001",
    "file:///private/var/mobile/Containers/Shared/AppGroup/G/a.jpg",
    "file:///data/user/0/org.inaturalist/files/galleryPhotos/a.jpg",
  ] )( "leaves %s alone", uri => {
    expect( update( uri ) ).toBe( uri );
  } );
} );

describe( "withCurrentGroupPhotoPaths", ( ) => {
  // The mocked DocumentDirectoryPath
  const CURRENT = "file://document/directory/path/Documents/galleryPhotos";
  const uri = name => `file://${OLD}/Documents/galleryPhotos/${name}`;
  const persisted = {
    groupedPhotos: [
      { photos: [{ image: { uri: uri( "a.jpg" ) } }] },
      { photos: [{ image: { uri: uri( "b.jpg" ) } }] },
    ],
    groupCropResume: {
      imageUri: uri( "b.jpg" ),
      pendingImageUris: [],
      cropImport: true,
      skipUris: [uri( "a.jpg" )],
    },
    pendingGroupPhotoDeletionUris: [uri( "c.jpg" )],
  };

  it( "keeps the crop resume matched to the import's photos", ( ) => {
    const state = withCurrentGroupPhotoPaths( persisted );
    expect( state.pendingGroupPhotoDeletionUris ).toEqual( [`${CURRENT}/c.jpg`] );
    expect( groupCropResumeParams( state.groupCropResume, state.groupedPhotos ).remainingUris )
      .toEqual( [`${CURRENT}/b.jpg`] );
  } );

  it( "is applied when the store reads back what was saved", ( ) => {
    const { merge } = useStore.persist.getOptions( );
    const merged = merge( persisted, { groupedPhotos: [] } );
    expect( merged.groupedPhotos[0].photos[0].image.uri ).toBe( `${CURRENT}/a.jpg` );
  } );

  it( "handles nothing stored", ( ) => {
    expect( withCurrentGroupPhotoPaths( undefined ) ).toBeUndefined( );
    expect( withCurrentGroupPhotoPaths( { groupCropResume: null } ) )
      .toEqual( { groupCropResume: null } );
  } );
} );
