// Tests ios/iNaturalistReactNative/LandCover.h: that each pixel of a tile
// comes from the right place in the right file, from only the blocks it needs,
// that elevation tiles are read as they are, each fetched once however many tiles
// ask at a time, and that what's saved is used, replaced if damaged, and trimmed.
// Run with ios/tests/run.sh.

#import <Foundation/Foundation.h>
#import "LandCover.h"

static int failures = 0;

#define CHECK( cond, ... ) do { \
  if ( !( cond ) ) { \
    failures++; \
    fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
    fprintf( stderr, __VA_ARGS__ ); \
    fprintf( stderr, "\n" ); \
  } \
} while ( 0 )

static const uint32_t kFirstBlock = 40000;
static const uint32_t kBlockSpacing = 100000;

static void put( NSMutableData *data, uint32_t value, int count )
{
  for ( int i = 0; i < count; i++ ) {
    uint8_t byte = value >> ( 8 * i );
    [data appendBytes:&byte length:1];
  }
}

static int blocksAcross( int level )
{
  return ( ( HABITAT_CELL_PIXELS >> level ) + HABITAT_BLOCK - 1 ) / HABITAT_BLOCK;
}

// Blocks are numbered through all the levels; block n is at kFirstBlock +
// n * kBlockSpacing, and is n + 1 bytes long as far as the header says
static NSData *header( void )
{
  NSMutableData *data = [NSMutableData new];
  [data appendBytes:"II*\0" length:4];
  put( data, 8, 4 );
  uint32_t number = 0;
  for ( int level = 0; level <= HABITAT_MAX_LEVEL; level++ ) {
    uint32_t count = blocksAcross( level ) * blocksAcross( level );
    uint32_t lists = (uint32_t)data.length + 2 + 4 * 12 + 4;
    put( data, 4, 2 );
    uint32_t tags[4][4] = {
      { 256, 3, 1, HABITAT_CELL_PIXELS >> level }, { 322, 3, 1, HABITAT_BLOCK },
      { 324, 4, count, lists }, { 325, 4, count, lists + count * 4 },
    };
    for ( int i = 0; i < 4; i++ ) {
      put( data, tags[i][0], 2 );
      put( data, tags[i][1], 2 );
      put( data, tags[i][2], 4 );
      put( data, tags[i][3], 4 );
    }
    put( data, level == HABITAT_MAX_LEVEL ? 0 : lists + count * 8, 4 );
    for ( uint32_t i = 0; i < count; i++ ) {
      put( data, kFirstBlock + ( number + i ) * kBlockSpacing, 4 );
    }
    for ( uint32_t i = 0; i < count; i++ ) put( data, number + i + 1, 4 );
    number += count;
  }
  return data;
}

static uint8_t valueAt( int x, int y, uint32_t block )
{
  return (uint8_t)( ( x / 7 + y / 5 * 3 + block * 11 ) % 251 );
}

static NSData *packedBlock( uint32_t number )
{
  NSMutableData *pixels = [NSMutableData dataWithLength:INatLandCoverBlockBytes];
  uint8_t *bytes = pixels.mutableBytes;
  for ( int y = 0; y < HABITAT_BLOCK; y++ ) {
    for ( int x = 0; x < HABITAT_BLOCK; x++ ) {
      bytes[y * HABITAT_BLOCK + x] = valueAt( x, y, number );
    }
  }
  NSMutableData *packed = [NSMutableData dataWithBytes:"\x78\x9c" length:2];
  [packed appendData:[pixels compressedDataUsingAlgorithm:NSDataCompressionAlgorithmZlib
                                                    error:nil]];
  // The checksum, which isn't looked at
  put( packed, 0, 4 );
  return packed;
}

static void putChunk( NSMutableData *png, const char *type, NSData *data )
{
  uint32_t length = (uint32_t)data.length;
  uint8_t size[4] = { length >> 24, ( length >> 16 ) & 255, ( length >> 8 ) & 255, length & 255 };
  [png appendBytes:size length:4];
  [png appendBytes:type length:4];
  [png appendData:data];
  // The checksum, which isn't looked at
  put( png, 0, 4 );
}

// An elevation tile, its data split in two as some are
static NSData *elevationPng( uint8_t bits )
{
  NSMutableData *rows = [NSMutableData dataWithLength:HABITAT_GROUND * ( HABITAT_GROUND * 3 + 1 )];
  uint8_t *bytes = rows.mutableBytes;
  for ( NSUInteger i = 0; i < rows.length; i++ ) {
    bytes[i] = i % ( HABITAT_GROUND * 3 + 1 ) ? (uint8_t)( i % 253 ) : 0;
  }
  NSMutableData *packed = [NSMutableData dataWithBytes:"\x78\x9c" length:2];
  [packed appendData:[rows compressedDataUsingAlgorithm:NSDataCompressionAlgorithmZlib error:nil]];
  NSMutableData *png = [NSMutableData dataWithBytes:"\x89PNG\r\n\x1a\n" length:8];
  uint8_t header[13] = { 0, 0, 1, 0, 0, 0, 1, 0, bits, 2, 0, 0, 0 };
  putChunk( png, "IHDR", [NSData dataWithBytes:header length:13] );
  putChunk( png, "IDAT", [packed subdataWithRange:NSMakeRange( 0, 20 )] );
  putChunk( png, "IDAT", [packed subdataWithRange:NSMakeRange( 20, packed.length - 20 )] );
  putChunk( png, "IEND", [NSData data] );
  return png;
}

static NSData *elevationFor( INatLandCover *cover, int z, int x, int y, NSError **error )
{
  dispatch_semaphore_t finished = dispatch_semaphore_create( 0 );
  __block NSData *result = nil;
  __block NSError *failed = nil;
  [cover elevationForZoom:z x:x y:y done:^( NSData *pixels, NSError *pixelsError ) {
    result = pixels;
    failed = pixelsError;
    dispatch_semaphore_signal( finished );
  }];
  dispatch_semaphore_wait( finished, DISPATCH_TIME_FOREVER );
  if ( error ) *error = failed;
  return result;
}

static NSData *codesFor( INatLandCover *cover, const HabitatPlan *plan, NSError **error )
{
  dispatch_semaphore_t finished = dispatch_semaphore_create( 0 );
  __block NSData *result = nil;
  __block NSError *failed = nil;
  [cover codesForPlan:plan done:^( NSMutableData *codes, NSError *codesError ) {
    result = codes;
    failed = codesError;
    dispatch_semaphore_signal( finished );
  }];
  dispatch_semaphore_wait( finished, DISPATCH_TIME_FOREVER );
  if ( error ) *error = failed;
  return result;
}

static int wrongPixels( const HabitatPlan *plan, NSData *codes, NSString *sea )
{
  int perCell = HABITAT_CELL_PIXELS >> plan->level, wrong = 0;
  uint32_t before = 0;
  for ( int level = 0; level < plan->level; level++ ) {
    before += blocksAcross( level ) * blocksAcross( level );
  }
  const uint8_t *bytes = codes.bytes;
  for ( int y = 0; y < plan->size; y++ ) {
    for ( int x = 0; x < plan->size; x++ ) {
      int column = plan->column[x], row = plan->row[y];
      int inX = column % perCell, inY = row % perCell;
      uint32_t block = before + inY / HABITAT_BLOCK * blocksAcross( plan->level )
        + inX / HABITAT_BLOCK;
      BOOL isSea = sea && column / perCell == 19;
      uint8_t expected = isSea ? 0 : valueAt( inX % HABITAT_BLOCK, inY % HABITAT_BLOCK, block );
      if ( bytes[y * plan->size + x] != expected ) wrong++;
    }
  }
  return wrong;
}

static NSString *newDirectory( void )
{
  return [NSTemporaryDirectory( ) stringByAppendingPathComponent:[NSUUID UUID].UUIDString];
}

static NSArray<NSString *> *savedIn( NSString *directory )
{
  NSArray<NSString *> *names =
    [[NSFileManager defaultManager] contentsOfDirectoryAtPath:directory error:nil] ?: @[];
  // Not a file that's still being written, whose temporary name is the real one and
  // more (".sb-..."). A saved file's name ends in its range.
  return [names filteredArrayUsingPredicate:
    [NSPredicate predicateWithFormat:@"SELF MATCHES %@", @"_.*_[0-9]+-[0-9]+"]];
}

static int sum( NSDictionary<NSString *, NSNumber *> *counts )
{
  int total = 0;
  for ( NSString *key in counts ) total += counts[key].intValue;
  return total;
}

// Saving and trimming go on after an answer is given. Waits for `count` files.
static BOOL waitForFiles( NSString *directory, NSUInteger count )
{
  for ( int i = 0; i < 500; i++ ) {
    if ( savedIn( directory ).count == count ) return YES;
    [NSThread sleepForTimeInterval:0.01];
  }
  fprintf( stderr, "%lu files saved\n", (unsigned long)savedIn( directory ).count );
  return NO;
}

int main( void )
{
  @autoreleasepool {
    CHECK( [INatLandCoverURL( 19, 14 ).lastPathComponent
             isEqualToString:@"ESA_WorldCover_10m_2021_v200_N45W123_Map.tif"], "Seattle's cell" );
    CHECK( [INatLandCoverURL( 110, 41 ).lastPathComponent
             isEqualToString:@"ESA_WorldCover_10m_2021_v200_S36E150_Map.tif"], "Sydney's cell" );

    NSRange range = NSMakeRange( 0, 0 );
    CHECK( INatLandCoverFind( header( ), 1, 5, &range ), "found" );
    CHECK( range.location == kFirstBlock + ( 1296 + 5 ) * kBlockSpacing && range.length == 1302,
           "at %lu", (unsigned long)range.location );
    CHECK( !INatLandCoverFind( header( ), 1, 324, &range ), "past the last block" );
    CHECK( !INatLandCoverFind( header( ), 4, 0, &range ), "past the last level" );
    CHECK( !INatLandCoverFind( [header( ) subdataWithRange:NSMakeRange( 0, 5000 )], 1, 0, &range ),
           "cut short" );
    CHECK( !INatLandCoverFind( [NSData data], 0, 0, &range ), "empty" );
    CHECK( INatLandCoverIsHeader( header( ) ), "a whole header" );
    NSData *most = [header( ) subdataWithRange:NSMakeRange( 0, header( ).length - 4 )];
    CHECK( !INatLandCoverIsHeader( most ), "took part of a header" );

    NSMutableDictionary<NSString *, NSNumber *> *fetched = [NSMutableDictionary new];
    __block BOOL offline = NO;
    __block NSString *sea = nil;
    __block NSString *directory = nil;
    INatLandCover *( ^make )( void ) = ^{
      return [[INatLandCover alloc] initWithFetch:^( NSURL *url, NSRange bytes,
                                                     INatLandCoverDone done ) {
        dispatch_async( dispatch_get_global_queue( QOS_CLASS_DEFAULT, 0 ), ^{
          NSString *key = [NSString stringWithFormat:@"%@ %lu", url.lastPathComponent,
                           (unsigned long)bytes.location];
          @synchronized( fetched ) {
            fetched[key] = @( fetched[key].intValue + 1 );
          }
          if ( offline ) {
            done( nil, INatLandCoverError( @"offline" ) );
          } else if ( [url.pathExtension isEqualToString:@"png"] ) {
            done( bytes.length == 0 ? elevationPng( 8 ) : nil, nil );
          } else if ( sea && [url.lastPathComponent containsString:sea] ) {
            done( nil, nil );
          } else if ( bytes.location == 0 ) {
            done( header( ), nil );
          } else {
            done( packedBlock( (uint32_t)( bytes.location - kFirstBlock ) / kBlockSpacing ), nil );
          }
        } );
      } directory:directory];
    };

    // Every level, and a tile across two cells (120 W is where they meet)
    int tiles[5][3] = {
      { 10, 164, 357 }, { 11, 328, 715 }, { 12, 656, 1430 }, { 13, 1312, 2860 }, { 10, 170, 357 },
    };
    for ( int i = 0; i < 5; i++ ) {
      HabitatPlan plan;
      if ( !habitatPlanTile( &plan, tiles[i][0], tiles[i][1], tiles[i][2] ) ) abort( );
      NSData *codes = codesFor( make( ), &plan, NULL );
      CHECK( codes.length == (NSUInteger)plan.size * plan.size, "tile %d has no codes", i );
      if ( codes ) CHECK( wrongPixels( &plan, codes, nil ) == 0, "tile %d is wrong", i );
      if ( i == 4 ) {
        // With no file for the cell on the west
        sea = @"W123";
        codes = codesFor( make( ), &plan, NULL );
        CHECK( codes && wrongPixels( &plan, codes, sea ) == 0, "sea is wrong" );
        sea = nil;
      }
      habitatPlanFree( &plan );
    }

    // Many at once, as the app asks for a screenful
    [fetched removeAllObjects];
    INatLandCover *cover = make( );
    dispatch_apply( 24, dispatch_get_global_queue( QOS_CLASS_DEFAULT, 0 ), ^( size_t i ) {
      HabitatPlan plan;
      if ( !habitatPlanTile( &plan, 12, 654 + (int)i % 4, 1428 + (int)i / 4 ) ) abort( );
      NSData *codes = codesFor( cover, &plan, NULL );
      int wrong = codes ? wrongPixels( &plan, codes, nil ) : -1;
      @synchronized( fetched ) {
        CHECK( wrong == 0, "concurrent tile %zu: %d wrong", i, wrong );
      }
      habitatPlanFree( &plan );
    } );
    CHECK( fetched[@"ESA_WorldCover_10m_2021_v200_N45W123_Map.tif 0"].intValue == 1,
           "header fetched more than once" );

    // The four tiles across one elevation tile share it
    NSData *pixels = INatElevationPixels( elevationPng( 8 ) );
    const uint8_t *rgb = pixels.bytes;
    // The second row starts after its filter type, 769 bytes in
    CHECK( pixels.length == 196608 && rgb && rgb[0] == 1 && rgb[768] == 770 % 253, "elevation" );
    CHECK( !INatElevationPixels( elevationPng( 16 ) ), "took a 16-bit PNG" );
    CHECK( !INatElevationPixels( [elevationPng( 8 ) subdataWithRange:NSMakeRange( 0, 400 )] ),
           "took part of a PNG" );
    CHECK( !INatElevationPixels( [NSData data] ), "took an empty PNG" );
    dispatch_apply( 16, dispatch_get_global_queue( QOS_CLASS_DEFAULT, 0 ), ^( size_t i ) {
      NSData *found = elevationFor( cover, 12, 656 + (int)i % 4, 1428 + (int)i / 4, NULL );
      @synchronized( fetched ) {
        CHECK( [found isEqualToData:pixels], "concurrent elevation %zu", i );
      }
    } );
    CHECK( fetched[@"357.png 0"].intValue == 1, "elevation fetched %d times",
           fetched[@"357.png 0"].intValue );

    // A failure is reported, and not remembered
    cover = make( );
    HabitatPlan plan;
    if ( !habitatPlanTile( &plan, 12, 656, 1430 ) ) abort( );
    NSError *error = nil;
    offline = YES;
    CHECK( !codesFor( cover, &plan, &error ) && error, "no error offline" );
    CHECK( !elevationFor( cover, 12, 656, 1430, &error ) && error, "no elevation error offline" );
    offline = NO;
    CHECK( codesFor( cover, &plan, &error ) && !error, "still failing online" );
    CHECK( elevationFor( cover, 12, 656, 1430, &error ) && !error, "no elevation online" );

    // The next launch uses what this one saved, a screenful asked for at once
    NSFileManager *files = [NSFileManager defaultManager];
    directory = newDirectory( );
    cover = make( );
    [fetched removeAllObjects];
    void ( ^askForScreenful )( INatLandCover * ) = ^( INatLandCover *asked ) {
      dispatch_apply( 24, dispatch_get_global_queue( QOS_CLASS_DEFAULT, 0 ), ^( size_t i ) {
        HabitatPlan tile;
        int x = 654 + (int)i % 4, y = 1428 + (int)i / 4;
        if ( !habitatPlanTile( &tile, 12, x, y ) ) abort( );
        NSData *codes = codesFor( asked, &tile, NULL );
        int wrong = codes ? wrongPixels( &tile, codes, nil ) : -1;
        NSData *ground = elevationFor( asked, 12, x, y, NULL );
        @synchronized( fetched ) {
          CHECK( wrong == 0, "saved tile %zu: %d wrong", i, wrong );
          CHECK( [ground isEqualToData:pixels], "saved elevation %zu", i );
        }
        habitatPlanFree( &tile );
      } );
    };
    askForScreenful( cover );
    NSUInteger count = (NSUInteger)sum( fetched );
    CHECK( count > 3 && waitForFiles( directory, count ), "not all %lu saved",
           (unsigned long)count );
    offline = YES;
    askForScreenful( make( ) );
    offline = NO;

    // Damaged files are fetched again, and replaced
    for ( NSString *name in savedIn( directory ) ) {
      [[@"damaged" dataUsingEncoding:NSUTF8StringEncoding]
        writeToFile:[directory stringByAppendingPathComponent:name] atomically:YES];
    }
    [fetched removeAllObjects];
    cover = make( );
    askForScreenful( cover );
    CHECK( sum( fetched ) == (int)count, "%d of %lu damaged files fetched again",
           sum( fetched ), (unsigned long)count );
    BOOL damaged = YES;
    for ( int i = 0; damaged && i < 500; i++ ) {
      [NSThread sleepForTimeInterval:0.01];
      damaged = NO;
      for ( NSString *name in savedIn( directory ) ) {
        NSString *path = [directory stringByAppendingPathComponent:name];
        if ( [files attributesOfItemAtPath:path error:nil].fileSize < 10 ) damaged = YES;
      }
    }
    CHECK( !damaged, "a damaged file wasn't replaced" );
    offline = YES;
    askForScreenful( make( ) );
    offline = NO;

    // No file, no answer and a file that can't be read aren't saved
    directory = newDirectory( );
    sea = @"W123";
    HabitatPlan west;
    if ( !habitatPlanTile( &west, 12, 654, 1428 ) ) abort( );
    CHECK( codesFor( make( ), &west, NULL ), "no codes at sea" );
    offline = YES;
    CHECK( !codesFor( make( ), &west, NULL ), "sea remembered" );
    offline = NO;
    sea = nil;
    habitatPlanFree( &west );
    [NSThread sleepForTimeInterval:0.1];
    CHECK( savedIn( directory ).count == 0, "saved something for the sea" );

    // Trimming takes the files used longest ago, and only as many as it has to
    directory = newDirectory( );
    cover = make( );
    for ( int i = 0; i < 4; i++ ) elevationFor( cover, 10, i, 0, NULL );
    CHECK( waitForFiles( directory, 4 ), "four tiles" );
    NSMutableArray<NSString *> *names = [NSMutableArray new];
    for ( int i = 0; i < 4; i++ ) {
      NSString *suffix = [NSString stringWithFormat:@"_10_%d_0.png_0-0", i];
      for ( NSString *name in savedIn( directory ) ) {
        if ( [name hasSuffix:suffix] ) [names addObject:name];
      }
    }
    CHECK( names.count == 4, "unexpected names" );
    if ( names.count == 4 ) {
      for ( int i = 0; i < 4; i++ ) {
        NSDate *used = [NSDate dateWithTimeIntervalSinceNow:-86400.0 * ( 10 - i )];
        [files setAttributes:@{ NSFileModificationDate: used }
                ofItemAtPath:[directory stringByAppendingPathComponent:names[i]] error:nil];
      }
      // A new launch uses the oldest, which makes it the newest
      cover = make( );
      elevationFor( cover, 10, 0, 0, NULL );
      unsigned long long each = elevationPng( 8 ).length;
      [cover trimTo:each * 2];
      CHECK( waitForFiles( directory, 2 ), "not trimmed to two" );
      NSSet *left = [NSSet setWithArray:savedIn( directory )];
      NSSet *newest = [NSSet setWithObjects:names[0], names[3], nil];
      CHECK( [left isEqualToSet:newest], "kept %s",
             left.description.UTF8String );
    }
    habitatPlanFree( &plan );
  }
  if ( failures == 0 ) printf( "LandCover: all passed\n" );
  return failures ? 1 : 0;
}
