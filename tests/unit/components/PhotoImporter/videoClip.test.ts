import {
  formatClipTime,
  moveClipEnd,
  moveClipStart,
  zoomedWindow,
} from "components/PhotoImporter/helpers/videoClip";

const clip = { start: 5, end: 10, fps: 5 };

describe( "videoClip", ( ) => {
  it( "moves one end and leaves the other", ( ) => {
    expect( moveClipStart( clip, 7, 60 ) ).toEqual( { start: 7, end: 10, fps: 5 } );
    expect( moveClipEnd( clip, 12, 60 ) ).toEqual( { start: 5, end: 12, fps: 5 } );
  } );

  it( "pushes the other end along to stay within ten seconds", ( ) => {
    expect( moveClipEnd( clip, 40, 60 ) ).toEqual( { start: 30, end: 40, fps: 5 } );
    expect( moveClipStart( { ...clip, start: 50, end: 60 }, 2, 60 ) )
      .toEqual( { start: 2, end: 12, fps: 5 } );
  } );

  it( "pushes the other end along to keep a second", ( ) => {
    expect( moveClipStart( clip, 20, 60 ) ).toEqual( { start: 20, end: 21, fps: 5 } );
    expect( moveClipEnd( clip, 3, 60 ) ).toEqual( { start: 2, end: 3, fps: 5 } );
  } );

  it( "stays within the video", ( ) => {
    expect( moveClipStart( clip, -1, 60 ).start ).toBe( 0 );
    expect( moveClipStart( clip, 99, 60 ) ).toEqual( { start: 59, end: 60, fps: 5 } );
    expect( moveClipEnd( clip, 99, 12 ).end ).toBe( 12 );
    expect( moveClipEnd( { start: 0, end: 0.4, fps: 2 }, 0, 0.4 ) )
      .toEqual( { start: 0, end: 0.4, fps: 2 } );
  } );

  it( "zooms in without moving the moment it's zoomed in on", ( ) => {
    [0, 12, 60].forEach( seconds => {
      const { start, end } = zoomedWindow( seconds, 60 )!;
      expect( end - start ).toBeCloseTo( 5 );
      expect( ( seconds - start ) / 5 ).toBeCloseTo( seconds / 60 );
      expect( start ).toBeGreaterThanOrEqual( 0 );
      expect( end ).toBeLessThanOrEqual( 60 );
    } );
    expect( zoomedWindow( 2, 6 ) ).toBeNull( );
  } );

  it( "formats times to a tenth of a second", ( ) => {
    expect( formatClipTime( 5.04 ) ).toBe( "0:05.0" );
    expect( formatClipTime( 59.96 ) ).toBe( "1:00.0" );
    expect( formatClipTime( 125.3 ) ).toBe( "2:05.3" );
  } );
} );
