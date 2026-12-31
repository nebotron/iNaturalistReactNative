// Tests for ios/iNaturalistReactNative/GifCrop.h, which crops an animated GIF.
// Runs on a Mac without building the app: ios/tests/run.sh compiles it with
// clang and AddressSanitizer, and .github/workflows/native-tests-ios.yml runs
// it on every push that touches ios/.

#import <Foundation/Foundation.h>
#import "GifCrop.h"

static int failures = 0;

#define CHECK( cond, ... ) do { \
  if ( !( cond ) ) { \
    failures++; \
    fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
    fprintf( stderr, __VA_ARGS__ ); \
    fprintf( stderr, "\n" ); \
  } \
} while ( 0 )

enum { kWidth = 80, kHeight = 40, kFrames = 4 };
static const double kDelays[kFrames] = { 0.5, 0.1, 0.07, 0.25 };

// Left half black. The right half is red in even frames and blue in odd ones,
// over green in its bottom half.
static CGImageRef CF_RETURNS_RETAINED makeFrame( int index )
{
  CGColorSpaceRef space = CGColorSpaceCreateWithName( kCGColorSpaceSRGB );
  CGContextRef ctx = CGBitmapContextCreate( NULL, kWidth, kHeight, 8, 0, space,
    (CGBitmapInfo)kCGImageAlphaNoneSkipLast );
  CGContextSetRGBFillColor( ctx, 0, 0, 0, 1 );
  CGContextFillRect( ctx, CGRectMake( 0, 0, kWidth, kHeight ) );
  CGContextSetRGBFillColor( ctx, index % 2 == 0, 0, index % 2, 1 );
  // Contexts measure from the bottom left
  CGContextFillRect( ctx, CGRectMake( kWidth / 2, kHeight / 2, kWidth / 2, kHeight / 2 ) );
  CGContextSetRGBFillColor( ctx, 0, 1, 0, 1 );
  CGContextFillRect( ctx, CGRectMake( kWidth / 2, 0, kWidth / 2, kHeight / 2 ) );
  CGImageRef image = CGBitmapContextCreateImage( ctx );
  CGContextRelease( ctx );
  CGColorSpaceRelease( space );
  return image;
}

static CGImageSourceRef CF_RETURNS_RETAINED makeGif( void )
{
  NSString *gifKey = (__bridge NSString *)kCGImagePropertyGIFDictionary;
  NSMutableData *data = [NSMutableData data];
  CGImageDestinationRef destination = CGImageDestinationCreateWithData(
    (__bridge CFMutableDataRef)data, CFSTR( "com.compuserve.gif" ), kFrames, NULL );
  CGImageDestinationSetProperties( destination, (__bridge CFDictionaryRef)@{
    gifKey: @{ (__bridge NSString *)kCGImagePropertyGIFLoopCount: @0 },
  } );
  for ( int i = 0; i < kFrames; i++ ) {
    CGImageRef frame = makeFrame( i );
    CGImageDestinationAddImage( destination, frame, (__bridge CFDictionaryRef)@{
      gifKey: @{ (__bridge NSString *)kCGImagePropertyGIFDelayTime: @( kDelays[i] ) },
    } );
    CGImageRelease( frame );
  }
  CHECK( CGImageDestinationFinalize( destination ), "could not make the GIF to test with" );
  CFRelease( destination );
  return CGImageSourceCreateWithData( (__bridge CFDataRef)data, NULL );
}

// The colour at a point measured from the top left
static void readPixel( CGImageRef image, int x, int y, uint8_t rgba[4] )
{
  CGColorSpaceRef space = CGColorSpaceCreateWithName( kCGColorSpaceSRGB );
  memset( rgba, 0, 4 );
  CGContextRef ctx = CGBitmapContextCreate( rgba, 1, 1, 8, 4, space,
    (CGBitmapInfo)kCGImageAlphaPremultipliedLast );
  CGFloat height = CGImageGetHeight( image );
  CGContextDrawImage( ctx,
    CGRectMake( -x, y + 1 - height, CGImageGetWidth( image ), height ), image );
  CGContextRelease( ctx );
  CGColorSpaceRelease( space );
}

static void testKeepsEveryFrameOfTheCroppedPart( void )
{
  CGImageSourceRef gif = makeGif( );
  // 30 x 24, all in the right half, two thirds of it above the green
  NSData *data = InatCroppedGifData( gif, CGRectMake( 45, 4, 30, 24 ), nil );
  if ( !data ) {
    CHECK( NO, "no data" );
    if ( gif ) CFRelease( gif );
    return;
  }
  CGImageSourceRef cropped = CGImageSourceCreateWithData( (__bridge CFDataRef)data, NULL );
  CHECK( CGImageSourceGetCount( cropped ) == kFrames,
         "%zu frames", CGImageSourceGetCount( cropped ) );
  NSDictionary *props = CFBridgingRelease( CGImageSourceCopyProperties( cropped, NULL ) );
  id loops = props[(__bridge NSString *)kCGImagePropertyGIFDictionary]
    [(__bridge NSString *)kCGImagePropertyGIFLoopCount];
  CHECK( loops && [loops intValue] == 0, "no longer loops for good" );
  for ( int i = 0; i < kFrames; i++ ) {
    double delay = InatGifFrameDelay( cropped, i );
    CHECK( fabs( delay - kDelays[i] ) < 0.006, "frame %d shown for %f s", i, delay );
    CGImageRef frame = CGImageSourceCreateImageAtIndex( cropped, i, NULL );
    CHECK( CGImageGetWidth( frame ) == 30 && CGImageGetHeight( frame ) == 24,
           "frame %d is %zu x %zu", i, CGImageGetWidth( frame ), CGImageGetHeight( frame ) );
    uint8_t top[4];
    uint8_t bottom[4];
    readPixel( frame, 10, 5, top );
    readPixel( frame, 10, 21, bottom );
    CHECK( i % 2 == 0 ? top[0] > 200 && top[2] < 60 : top[2] > 200 && top[0] < 60,
           "frame %d has the wrong picture (%d %d %d)", i, top[0], top[1], top[2] );
    CHECK( bottom[1] > 200 && bottom[0] < 60, "frame %d is cropped upside down", i );
    CGImageRelease( frame );
  }
  CFRelease( cropped );
  if ( gif ) CFRelease( gif );
}

static void testFinishesEachFrame( void )
{
  CGImageSourceRef gif = makeGif( );
  __block int calls = 0;
  NSData *data = InatCroppedGifData( gif, CGRectMake( 0, 0, 20, 20 ),
    ^CGImageRef( CGImageRef frame ) {
      calls++;
      return CGImageCreateWithImageInRect( frame, CGRectMake( 0, 0, 10, 10 ) );
    } );
  CHECK( calls == kFrames, "finished %d frames", calls );
  if ( !data ) {
    CHECK( NO, "no data" );
    if ( gif ) CFRelease( gif );
    return;
  }
  CGImageSourceRef cropped = CGImageSourceCreateWithData( (__bridge CFDataRef)data, NULL );
  CGImageRef frame = CGImageSourceCreateImageAtIndex( cropped, 0, NULL );
  CHECK( CGImageGetWidth( frame ) == 10, "didn't write the finished frame" );
  CGImageRelease( frame );
  CFRelease( cropped );
  CHECK( !InatCroppedGifData( gif, CGRectMake( 0, 0, 20, 20 ),
                             ^CGImageRef( CGImageRef unused ) { return NULL; } ),
         "wrote a GIF whose frames failed" );
  if ( gif ) CFRelease( gif );
}

static void testRefusesWhatItCannotCrop( void )
{
  CGImageSourceRef gif = makeGif( );
  CHECK( !InatCroppedGifData( gif, CGRectMake( 500, 500, 10, 10 ), nil ),
         "cropped outside the picture" );
  CHECK( !InatCroppedGifData( NULL, CGRectMake( 0, 0, 10, 10 ), nil ), "cropped no file" );
  if ( gif ) CFRelease( gif );
}

int main( void )
{
  @autoreleasepool {
    testKeepsEveryFrameOfTheCroppedPart( );
    testFinishesEachFrame( );
    testRefusesWhatItCannotCrop( );
  }
  if ( failures ) {
    fprintf( stderr, "GifCropTest: %d failure(s)\n", failures );
    return 1;
  }
  printf( "GifCropTest: ok\n" );
  return 0;
}
