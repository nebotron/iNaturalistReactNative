#import <ImageIO/ImageIO.h>
#import <React/RCTBridgeModule.h>

#import "LandCover.h"

// Draws where the land cover suits a species, one map tile at a time, for its
// predicted range once the map is zoomed in (sharedHelpers/speciesHabitats.ts).
@interface HabitatMap : NSObject <RCTBridgeModule>
@end

@implementation HabitatMap {
  INatLandCover *_landCover;
}

RCT_EXPORT_MODULE( );

+ (BOOL)requiresMainQueueSetup { return NO; }

- (instancetype)init
{
  if ( ( self = [super init] ) ) {
    _landCover = [[INatLandCover alloc] initWithFetch:^( NSURL *url, NSRange range,
                                                         INatLandCoverDone done ) {
      NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
      request.timeoutInterval = 20;
      [request setValue:[NSString stringWithFormat:@"bytes=%lu-%lu", (unsigned long)range.location,
                         (unsigned long)( NSMaxRange( range ) - 1 )]
     forHTTPHeaderField:@"Range"];
      [[[NSURLSession sharedSession] dataTaskWithRequest:request
        completionHandler:^( NSData *data, NSURLResponse *response, NSError *error ) {
        if ( error ) {
          done( nil, error );
          return;
        }
        // Counted by NetworkStats.h
        [[NSNotificationCenter defaultCenter] postNotificationName:@"INatNetworkTaskFinished"
          object:nil
          userInfo:@{ @"source": @"native", @"url": url, @"bytes": @( data.length ) }];
        NSInteger status = [response isKindOfClass:[NSHTTPURLResponse class]]
          ? ( (NSHTTPURLResponse *)response ).statusCode
          : 0;
        if ( status == 404 ) {
          done( nil, nil );
        } else if ( status == 206 ) {
          done( data, nil );
        } else {
          done( nil, INatLandCoverError(
            [NSString stringWithFormat:@"Land cover request failed: %ld", (long)status] ) );
        }
      }] resume];
    }];
  }
  return self;
}

// A PNG in one color, its opacity scaled by `alpha`
static NSData *habitatPng( const uint8_t *alpha, NSArray<NSNumber *> *color )
{
  size_t count = HABITAT_TILE * HABITAT_TILE;
  NSMutableData *pixels = [NSMutableData dataWithLength:count * 4];
  uint8_t *out = pixels.mutableBytes;
  float opacity = color[3].floatValue / 255;
  for ( size_t i = 0; i < count; i++ ) {
    float a = alpha[i] * opacity;
    for ( int c = 0; c < 3; c++ ) {
      out[i * 4 + c] = (uint8_t)lroundf( color[c].floatValue * a / 255 );
    }
    out[i * 4 + 3] = (uint8_t)lroundf( a );
  }
  CGColorSpaceRef space = CGColorSpaceCreateWithName( kCGColorSpaceSRGB );
  CGDataProviderRef provider = CGDataProviderCreateWithCFData( (__bridge CFDataRef)pixels );
  CGImageRef image = CGImageCreate(
    HABITAT_TILE, HABITAT_TILE, 8, 32, HABITAT_TILE * 4, space,
    (CGBitmapInfo)kCGImageAlphaPremultipliedLast, provider, NULL, false, kCGRenderingIntentDefault
  );
  NSMutableData *png = [NSMutableData new];
  BOOL ok = NO;
  if ( image ) {
    CGImageDestinationRef destination = CGImageDestinationCreateWithData(
      (__bridge CFMutableDataRef)png, CFSTR( "public.png" ), 1, NULL
    );
    if ( destination ) {
      CGImageDestinationAddImage( destination, image, NULL );
      ok = CGImageDestinationFinalize( destination );
      CFRelease( destination );
    }
    CGImageRelease( image );
  }
  CGDataProviderRelease( provider );
  CGColorSpaceRelease( space );
  return ok ? png : nil;
}

// Resolves with a data URI, or null where nothing in the tile suits the
// species. `range` is 16 numbers, 0 or 1: the 4 x 4 pixels of the predicted
// range around the tile, whose top left is at (u, v) in them and which is
// `span` of them wide. `color` is red, green, blue and alpha.
RCT_EXPORT_METHOD( drawTile:( NSArray<NSNumber *> * )weights
                   z:( nonnull NSNumber * )z
                   x:( nonnull NSNumber * )x
                   y:( nonnull NSNumber * )y
                   range:( NSArray<NSNumber *> * )range
                   u:( nonnull NSNumber * )u
                   v:( nonnull NSNumber * )v
                   span:( nonnull NSNumber * )span
                   color:( NSArray<NSNumber *> * )color
                   resolve:( RCTPromiseResolveBlock )resolve
                   reject:( RCTPromiseRejectBlock )reject )
{
  if ( weights.count != HABITAT_FEATURES || range.count != 16 || color.count != 4 ) {
    reject( @"habitat_tile", @"Unexpected arguments", nil );
    return;
  }
  HabitatPlan plan;
  if ( !habitatPlanTile( &plan, z.intValue, x.intValue, y.intValue ) ) {
    reject( @"habitat_tile", @"Out of memory", nil );
    return;
  }
  int pad = plan.pad;
  float metersPerPixel = plan.metersPerPixel;
  [_landCover codesForPlan:&plan done:^( NSMutableData *codes, NSError *error ) {
    if ( !codes ) {
      reject( @"habitat_tile", error.localizedDescription, error );
      return;
    }
    float w[HABITAT_FEATURES];
    for ( int i = 0; i < HABITAT_FEATURES; i++ ) w[i] = weights[i].floatValue;
    uint8_t cells[16];
    for ( int i = 0; i < 16; i++ ) cells[i] = range[i].intValue != 0;
    NSMutableData *alpha = [NSMutableData dataWithLength:HABITAT_TILE * HABITAT_TILE];
    int any = habitatDrawTile( pad, metersPerPixel, codes.mutableBytes, w, cells, u.floatValue,
                               v.floatValue, span.floatValue, alpha.mutableBytes );
    if ( any == 0 ) {
      resolve( [NSNull null] );
      return;
    }
    NSData *png = any > 0 ? habitatPng( alpha.bytes, color ) : nil;
    if ( !png ) {
      reject( @"habitat_tile", @"Couldn't draw the tile", nil );
      return;
    }
    resolve( [@"data:image/png;base64,"
      stringByAppendingString:[png base64EncodedStringWithOptions:0]] );
  }];
  habitatPlanFree( &plan );
}

@end
