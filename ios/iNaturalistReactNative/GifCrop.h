// Crops an animated GIF, keeping every frame. Header-only and free of React
// Native, so ios/tests/GifCropTest.m can compile and run it on its own, on a
// Mac, without building the app (see .github/workflows/native-tests-ios.yml).

#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>

// How long a frame is shown, in seconds. A GIF that asks for no delay is played
// at 10 frames a second, as browsers do.
static inline double InatGifFrameDelay( CGImageSourceRef source, size_t index )
{
  NSDictionary *props = CFBridgingRelease( CGImageSourceCopyPropertiesAtIndex( source, index, NULL ) );
  NSDictionary *gif = props[(__bridge NSString *)kCGImagePropertyGIFDictionary];
  // DelayTime has ImageIO's own minimum applied to it
  double delay = [gif[(__bridge NSString *)kCGImagePropertyGIFUnclampedDelayTime] doubleValue];
  if ( delay <= 0 ) delay = [gif[(__bridge NSString *)kCGImagePropertyGIFDelayTime] doubleValue];
  return delay > 0 ? delay : 0.1;
}

// The part of the GIF inside cropRect (pixels from the top left), with every
// frame, its timing and the loop count kept, or nil. finishFrame, when given,
// takes each cropped frame and returns the image to write in its place, which
// is released here, or NULL if it failed.
static inline NSData *InatCroppedGifData(
  CGImageSourceRef source, CGRect cropRect,
  CGImageRef ( ^finishFrame )( CGImageRef frame ) )
{
  size_t count = source ? CGImageSourceGetCount( source ) : 0;
  if ( count == 0 ) return nil;
  NSMutableData *data = [NSMutableData data];
  CGImageDestinationRef destination = CGImageDestinationCreateWithData(
    (__bridge CFMutableDataRef)data, CFSTR( "com.compuserve.gif" ), count, NULL );
  if ( !destination ) return nil;

  NSString *gifKey = (__bridge NSString *)kCGImagePropertyGIFDictionary;
  NSString *loopKey = (__bridge NSString *)kCGImagePropertyGIFLoopCount;
  NSDictionary *fileProps = CFBridgingRelease( CGImageSourceCopyProperties( source, NULL ) );
  id loopCount = fileProps[gifKey][loopKey];
  if ( loopCount ) {
    CGImageDestinationSetProperties( destination,
      (__bridge CFDictionaryRef)@{ gifKey: @{ loopKey: loopCount } } );
  }

  // Not kept decoded: a long GIF's frames are hundreds of megabytes together
  NSDictionary *decode = @{ (__bridge NSString *)kCGImageSourceShouldCache: @NO };
  BOOL ok = YES;
  for ( size_t i = 0; ok && i < count; i++ ) {
    @autoreleasepool {
      // ImageIO draws each frame over the ones before it, so this is the whole
      // picture even where the file only stores what changed
      CGImageRef frame = CGImageSourceCreateImageAtIndex( source, i, (__bridge CFDictionaryRef)decode );
      CGImageRef cropped = frame ? CGImageCreateWithImageInRect( frame, cropRect ) : NULL;
      if ( frame ) CGImageRelease( frame );
      if ( cropped && finishFrame ) {
        CGImageRef finished = finishFrame( cropped );
        CGImageRelease( cropped );
        cropped = finished;
      }
      if ( cropped ) {
        NSDictionary *frameProps = @{ gifKey: @{
          (__bridge NSString *)kCGImagePropertyGIFDelayTime: @( InatGifFrameDelay( source, i ) ),
        } };
        CGImageDestinationAddImage( destination, cropped, (__bridge CFDictionaryRef)frameProps );
        CGImageRelease( cropped );
      } else {
        ok = NO;
      }
    }
  }
  if ( ok ) ok = CGImageDestinationFinalize( destination );
  CFRelease( destination );
  return ok ? data : nil;
}
