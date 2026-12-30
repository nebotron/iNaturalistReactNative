// Tests ios/iNaturalistReactNative/LandCover.h: that each pixel of a tile
// comes from the right place in the right file, from only the blocks it needs,
// each fetched once however many tiles ask at a time. Run with ios/tests/run.sh.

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

    NSMutableDictionary<NSString *, NSNumber *> *fetched = [NSMutableDictionary new];
    __block BOOL offline = NO;
    __block NSString *sea = nil;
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
          } else if ( sea && [url.lastPathComponent containsString:sea] ) {
            done( nil, nil );
          } else if ( bytes.location == 0 ) {
            done( header( ), nil );
          } else {
            done( packedBlock( (uint32_t)( bytes.location - kFirstBlock ) / kBlockSpacing ), nil );
          }
        } );
      }];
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

    // A failure is reported, and not remembered
    cover = make( );
    HabitatPlan plan;
    if ( !habitatPlanTile( &plan, 12, 656, 1430 ) ) abort( );
    NSError *error = nil;
    offline = YES;
    CHECK( !codesFor( cover, &plan, &error ) && error, "no error offline" );
    offline = NO;
    CHECK( codesFor( cover, &plan, &error ) && !error, "still failing online" );
    habitatPlanFree( &plan );
  }
  if ( failures == 0 ) printf( "LandCover: all passed\n" );
  return failures ? 1 : 0;
}
