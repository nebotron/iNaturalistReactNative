#import <ImageIO/ImageIO.h>
#import <React/RCTBridgeModule.h>
#import <UIKit/UIKit.h>

#import "LandCover.h"

// Room for about 1,000 of the files land cover and elevation are saved in
static const unsigned long long kSavedGroundBytes = 50 * 1024 * 1024;

// Draws where the land cover and terrain suit a species, one map tile at a time, for its
// predicted range once the map is zoomed in, and says how well a place suits many species, for
// Wildlife Hotspots (sharedHelpers/speciesHabitats.ts).
@interface HabitatMap : NSObject <RCTBridgeModule>
@end

typedef void ( ^HabitatGroundDone )( NSMutableData *codes, NSData *elevation, NSError *error );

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
      if ( range.length > 0 ) {
        [request setValue:[NSString stringWithFormat:@"bytes=%lu-%lu",
                           (unsigned long)range.location, (unsigned long)( NSMaxRange( range ) - 1 )]
       forHTTPHeaderField:@"Range"];
      }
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
        } else if ( status == ( range.length > 0 ? 206 : 200 ) ) {
          done( data, nil );
        } else {
          done( nil, INatLandCoverError(
            [NSString stringWithFormat:@"Land cover request failed: %ld", (long)status] ) );
        }
      }] resume];
    } directory:[NSSearchPathForDirectoriesInDomains( NSCachesDirectory, NSUserDomainMask, YES )
      .firstObject stringByAppendingPathComponent:@"inatLandCover"]];
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector( trimSavedGround )
      name:UIApplicationDidEnterBackgroundNotification object:nil];
  }
  return self;
}

- (void)trimSavedGround
{
  [_landCover trimTo:kSavedGroundBytes];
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

// The land cover under the plan, which is freed, and the elevation of its tile z/x/y
- (void)groundForPlan:(HabitatPlan *)plan z:(int)z x:(int)x y:(int)y done:(HabitatGroundDone)done
{
  dispatch_group_t group = dispatch_group_create( );
  __block NSMutableData *codes = nil;
  __block NSData *elevation = nil;
  __block NSError *codesError = nil, *elevationError = nil;
  dispatch_group_enter( group );
  [_landCover codesForPlan:plan done:^( NSMutableData *data, NSError *error ) {
    codes = data;
    codesError = error;
    dispatch_group_leave( group );
  }];
  habitatPlanFree( plan );
  dispatch_group_enter( group );
  [_landCover elevationForZoom:z x:x y:y done:^( NSData *data, NSError *error ) {
    elevation = data;
    elevationError = error;
    dispatch_group_leave( group );
  }];
  dispatch_group_notify( group, dispatch_get_global_queue( QOS_CLASS_UTILITY, 0 ), ^{
    if ( codes && elevation ) done( codes, elevation, nil );
    else done( nil, nil, codesError ?: elevationError );
  } );
}

// Resolves with a data URI, or null where nothing in the tile suits the
// species. `weights` are followed by the species' usual temperature, and
// `seaLevel` is the temperature at sea level at the tile's corners: NW, NE, SW,
// SE. `range` is 16 numbers, 0 or 1: the 4 x 4 pixels of the predicted
// range around the tile, whose top left is at (u, v) in them and which is
// `span` of them wide. `color` is red, green, blue and alpha.
RCT_EXPORT_METHOD( drawTile:( NSArray<NSNumber *> * )weights
                   z:( nonnull NSNumber * )z
                   x:( nonnull NSNumber * )x
                   y:( nonnull NSNumber * )y
                   seaLevel:( NSArray<NSNumber *> * )seaLevel
                   range:( NSArray<NSNumber *> * )range
                   u:( nonnull NSNumber * )u
                   v:( nonnull NSNumber * )v
                   span:( nonnull NSNumber * )span
                   color:( NSArray<NSNumber *> * )color
                   resolve:( RCTPromiseResolveBlock )resolve
                   reject:( RCTPromiseRejectBlock )reject )
{
  if ( weights.count != HABITAT_FEATURES + 1 || seaLevel.count != 4 || range.count != 16 || color.count != 4 ) {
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
  HabitatRequest request;
  for ( int i = 0; i < HABITAT_FEATURES; i++ ) request.weights[i] = weights[i].floatValue;
  request.usual = weights[HABITAT_FEATURES].floatValue;
  for ( int i = 0; i < 4; i++ ) request.seaLevel[i] = seaLevel[i].floatValue;
  for ( int i = 0; i < 16; i++ ) request.range[i] = range[i].intValue != 0;
  request.u = u.floatValue;
  request.v = v.floatValue;
  request.span = span.floatValue;
  [self groundForPlan:&plan z:z.intValue x:x.intValue y:y.intValue
                 done:^( NSMutableData *codes, NSData *elevation, NSError *error ) {
    if ( !codes ) {
      reject( @"habitat_tile", error.localizedDescription, error );
      return;
    }
    NSMutableData *alpha = [NSMutableData dataWithLength:HABITAT_TILE * HABITAT_TILE];
    int any = habitatDrawTile( &request, z.intValue, x.intValue, y.intValue, pad, metersPerPixel,
                               codes.mutableBytes, elevation.bytes, alpha.mutableBytes );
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
}

// Resolves with how much of a circle in tile z/x/y suits each species, 0 to 1.
// `weights` are as for drawTile, one species after another. The circle's middle
// is (across, down) from the tile's top left, as shares of its width.
RCT_EXPORT_METHOD( suitedShares:( NSArray<NSNumber *> * )weights
                   z:( nonnull NSNumber * )z
                   x:( nonnull NSNumber * )x
                   y:( nonnull NSNumber * )y
                   seaLevel:( NSArray<NSNumber *> * )seaLevel
                   across:( nonnull NSNumber * )across
                   down:( nonnull NSNumber * )down
                   radiusMeters:( nonnull NSNumber * )radiusMeters
                   resolve:( RCTPromiseResolveBlock )resolve
                   reject:( RCTPromiseRejectBlock )reject )
{
  NSUInteger species = weights.count / ( HABITAT_FEATURES + 1 );
  if ( species == 0 || weights.count % ( HABITAT_FEATURES + 1 ) != 0 || seaLevel.count != 4 ) {
    reject( @"habitat_shares", @"Unexpected arguments", nil );
    return;
  }
  HabitatPlan plan;
  if ( !habitatPlanTile( &plan, z.intValue, x.intValue, y.intValue ) ) {
    reject( @"habitat_shares", @"Out of memory", nil );
    return;
  }
  int pad = plan.pad;
  float metersPerPixel = plan.metersPerPixel;
  [self groundForPlan:&plan z:z.intValue x:x.intValue y:y.intValue
                 done:^( NSMutableData *codes, NSData *elevation, NSError *error ) {
    if ( !codes ) {
      reject( @"habitat_shares", error.localizedDescription, error );
      return;
    }
    NSMutableData *numbers = [NSMutableData dataWithLength:weights.count * sizeof( float )];
    float *each = numbers.mutableBytes;
    for ( NSUInteger i = 0; i < weights.count; i++ ) each[i] = weights[i].floatValue;
    float corners[4];
    for ( int i = 0; i < 4; i++ ) corners[i] = seaLevel[i].floatValue;
    NSMutableData *shares = [NSMutableData dataWithLength:species * sizeof( float )];
    if ( !habitatSuitedShares( each, (int)species, z.intValue, x.intValue, y.intValue, corners,
                               across.floatValue, down.floatValue, radiusMeters.floatValue, pad,
                               metersPerPixel, codes.mutableBytes, elevation.bytes,
                               shares.mutableBytes ) ) {
      reject( @"habitat_shares", @"Out of memory", nil );
      return;
    }
    const float *found = shares.bytes;
    NSMutableArray<NSNumber *> *result = [NSMutableArray arrayWithCapacity:species];
    for ( NSUInteger i = 0; i < species; i++ ) [result addObject:@( found[i] )];
    resolve( result );
  }];
}

@end
