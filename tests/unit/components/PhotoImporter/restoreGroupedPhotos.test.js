import restoreGroupedPhotos from "components/PhotoImporter/helpers/groupPhotosUndo";
import { resolvePlaceholderInGroups } from "stores/createObservationFlowSlice";

const photo = uri => ( { image: { uri } } );

describe( "restoreGroupedPhotos", ( ) => {
  it( "puts combined photos back in their own groups", ( ) => {
    const a = photo( "a" );
    const b = photo( "b" );
    const c = photo( "c" );
    const before = [{ photos: [a] }, { photos: [b] }, { photos: [c] }];
    const after = [{ photos: [a, b] }, before[2]];
    const restored = restoreGroupedPhotos( before, after );
    expect( restored ).toEqual( before );
    // Untouched groups stay the same object
    expect( restored[2] ).toBe( before[2] );
  } );

  it( "keeps a crop made after the edit", ( ) => {
    const a = photo( "a" );
    const croppedA = {
      image: {
        uri: "a-cropped",
        key: "a",
        crop: {
          x: 0, y: 0, w: 0.5, h: 0.5,
        },
      },
    };
    const b = photo( "b" );
    const restored = restoreGroupedPhotos(
      [{ photos: [a] }, { photos: [b] }],
      [{ photos: [croppedA, b] }],
    );
    expect( restored ).toEqual( [{ photos: [croppedA] }, { photos: [b] }] );
  } );

  it( "brings back only what the undone edit removed", ( ) => {
    const a = photo( "a" );
    const b = photo( "b" );
    const c = photo( "c" );
    const restored = restoreGroupedPhotos(
      [{ photos: [a] }, { photos: [b] }, { photos: [c] }, { soundUri: "s" }],
      // b removed by this edit; c and the sound deleted elsewhere since
      [{ photos: [a] }],
      ["b"],
    );
    expect( restored ).toEqual( [{ photos: [a] }, { photos: [b] }] );
  } );

  it( "brings back a removed sound", ( ) => {
    const a = photo( "a" );
    const restored = restoreGroupedPhotos(
      [{ photos: [a] }, { soundUri: "s", timestamp: 1 }],
      [{ photos: [a] }],
      ["s"],
    );
    expect( restored ).toEqual( [{ photos: [a] }, { soundUri: "s", timestamp: 1 }] );
  } );

  it( "drops duplicates added by the edit", ( ) => {
    const a = photo( "a" );
    const before = [{ photos: [a] }];
    const restored = restoreGroupedPhotos( before, [before[0], { photos: [photo( "a-copy" )] }] );
    expect( restored ).toEqual( before );
    expect( restored[0] ).toBe( before[0] );
  } );
} );

describe( "resolvePlaceholderInGroups", ( ) => {
  it( "swaps a placeholder for the photo it stood in for", ( ) => {
    const pending = { image: { uri: "ph://1" }, pending: true };
    const landed = photo( "file:///1.jpg" );
    const groups = [{ photos: [pending] }, { photos: [photo( "b" )] }];
    expect( resolvePlaceholderInGroups( groups, "ph://1", { photos: [landed] } ) )
      .toEqual( [{ photos: [landed] }, groups[1]] );
  } );

  it( "drops a placeholder with nothing to show", ( ) => {
    const pending = { image: { uri: "ph://1" }, pending: true };
    const groups = [{ photos: [pending] }, { photos: [photo( "b" )] }];
    expect( resolvePlaceholderInGroups( groups, "ph://1", null ) ).toEqual( [groups[1]] );
  } );

  it( "returns the same groups when the placeholder isn't there", ( ) => {
    const groups = [{ photos: [photo( "b" )] }];
    expect( resolvePlaceholderInGroups( groups, "ph://1", null ) ).toBe( groups );
  } );
} );
