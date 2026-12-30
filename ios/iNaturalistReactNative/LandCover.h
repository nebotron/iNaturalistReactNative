// Reads the land cover a map tile needs from ESA WorldCover 2021 (10 m, CC BY
// 4.0) in its public bucket: only the 1024-pixel blocks under the tile, each
// 1 to 160 KB, and the 32 KB header that says where they are.
//
// Header-only and free of React Native, so ios/tests/LandCoverTest.m can
// compile and run it on a Mac.

#import <Foundation/Foundation.h>
#import "HabitatTile.h"

NS_ASSUME_NONNULL_BEGIN

static const NSUInteger INatLandCoverHeaderBytes = 32768;
static const NSUInteger INatLandCoverBlockBytes = HABITAT_BLOCK * HABITAT_BLOCK;
// Uncompressed blocks kept, about two screens' worth
static const NSUInteger INatLandCoverCacheBytes = 24 * 1024 * 1024;

// `data` is nil with no error where there's no such file: open sea
typedef void ( ^INatLandCoverDone )( NSData *_Nullable data, NSError *_Nullable error );
typedef void ( ^INatLandCoverFetch )( NSURL *url, NSRange range, INatLandCoverDone done );

static NSError *INatLandCoverError( NSString *message )
{
  return [NSError errorWithDomain:@"LandCover" code:0
                         userInfo:@{ NSLocalizedDescriptionKey: message }];
}

static NSURL *INatLandCoverURL( int cellColumn, int cellRow )
{
  // Named after its southwest corner
  int south = 90 - ( cellRow + 1 ) * HABITAT_CELL_DEGREES;
  int west = cellColumn * HABITAT_CELL_DEGREES - 180;
  return [NSURL URLWithString:[NSString stringWithFormat:
    @"https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/"
    "ESA_WorldCover_10m_2021_v200_%c%02d%c%03d_Map.tif",
    south < 0 ? 'S' : 'N', abs( south ), west < 0 ? 'W' : 'E', abs( west )]];
}

static uint32_t INatLittleEndian( const uint8_t *bytes, int count )
{
  uint32_t value = 0;
  for ( int i = 0; i < count; i++ ) value |= (uint32_t)bytes[i] << ( 8 * i );
  return value;
}

// Where a block is in the file, from the TIFF header: false if the header isn't
// laid out as expected. A block that's all sea can have no bytes.
static BOOL INatLandCoverFind( NSData *header, int level, int block, NSRange *range )
{
  const uint8_t *bytes = header.bytes;
  NSUInteger length = header.length;
  if ( length < 8 || memcmp( bytes, "II*\0", 4 ) != 0 ) return NO;
  NSUInteger at = INatLittleEndian( bytes + 4, 4 );
  for ( int i = 0; ; i++ ) {
    if ( at == 0 || at + 2 > length ) return NO;
    NSUInteger tags = INatLittleEndian( bytes + at, 2 );
    NSUInteger end = at + 2 + tags * 12;
    if ( end + 4 > length ) return NO;
    if ( i < level ) {
      at = INatLittleEndian( bytes + end, 4 );
      continue;
    }
    uint32_t found[2] = { 0, 0 };
    BOOL has[2] = { NO, NO };
    for ( NSUInteger tag = at + 2; tag < end; tag += 12 ) {
      uint32_t name = INatLittleEndian( bytes + tag, 2 );
      uint32_t value = INatLittleEndian( bytes + tag + 8, 4 );
      if ( name == 256 && (int)( value & 0xffff ) != HABITAT_CELL_PIXELS >> level ) return NO;
      if ( name == 322 && ( value & 0xffff ) != HABITAT_BLOCK ) return NO;
      if ( name != 324 && name != 325 ) continue;
      // Offsets, then byte counts, each a list of 32-bit numbers
      uint32_t count = INatLittleEndian( bytes + tag + 4, 4 );
      NSUInteger entry = (NSUInteger)value + (NSUInteger)block * 4;
      if ( INatLittleEndian( bytes + tag + 2, 2 ) != 4 || block < 0 || (uint32_t)block >= count
        || entry + 4 > length ) return NO;
      found[name - 324] = INatLittleEndian( bytes + entry, 4 );
      has[name - 324] = YES;
    }
    if ( !has[0] || !has[1] ) return NO;
    *range = NSMakeRange( found[0], found[1] );
    return YES;
  }
}

@interface INatLandCover : NSObject
- (instancetype)initWithFetch:(INatLandCoverFetch)fetch;
// The plan's pixels in WorldCover's codes, 0 at sea. Called on any queue.
- (void)codesForPlan:(const HabitatPlan *)plan
                done:(void ( ^ )( NSMutableData *_Nullable codes, NSError *_Nullable error ))done;
@end

@implementation INatLandCover {
  INatLandCoverFetch _fetch;
  // Guards everything below
  dispatch_queue_t _queue;
  // Headers and uncompressed blocks by key, NSNull at sea
  NSMutableDictionary<NSString *, id> *_headers;
  NSCache<NSString *, id> *_blocks;
  // What's waiting for each header or block being fetched, so tiles that share
  // one fetch it once
  NSMutableDictionary<NSString *, NSMutableArray<INatLandCoverDone> *> *_waiting;
}

- (instancetype)initWithFetch:(INatLandCoverFetch)fetch
{
  if ( ( self = [super init] ) ) {
    _fetch = [fetch copy];
    _queue = dispatch_queue_create( "org.inaturalist.landcover", DISPATCH_QUEUE_SERIAL );
    _headers = [NSMutableDictionary new];
    _blocks = [NSCache new];
    _blocks.totalCostLimit = INatLandCoverCacheBytes;
    _waiting = [NSMutableDictionary new];
  }
  return self;
}

// On _queue. Whether the caller is the first to ask for the key, so has to get it.
- (BOOL)wait:(NSString *)key done:(INatLandCoverDone)done
{
  NSMutableArray *others = _waiting[key];
  if ( others ) {
    [others addObject:[done copy]];
    return NO;
  }
  _waiting[key] = [NSMutableArray arrayWithObject:[done copy]];
  return YES;
}

// On _queue
- (void)finish:(NSString *)key data:(nullable NSData *)data error:(nullable NSError *)error
{
  NSArray<INatLandCoverDone> *waiting = _waiting[key];
  [_waiting removeObjectForKey:key];
  for ( INatLandCoverDone done in waiting ) done( data, error );
}

// On _queue, as is done
- (void)headerOf:(NSURL *)url done:(INatLandCoverDone)done
{
  NSString *key = url.absoluteString;
  id known = _headers[key];
  if ( known ) {
    done( known == [NSNull null] ? nil : known, nil );
    return;
  }
  if ( ![self wait:key done:done] ) return;
  _fetch( url, NSMakeRange( 0, INatLandCoverHeaderBytes ), ^( NSData *data, NSError *error ) {
    dispatch_async( self->_queue, ^{
      if ( !error ) self->_headers[key] = data ?: (id)[NSNull null];
      [self finish:key data:data error:error];
    } );
  } );
}

// On _queue, as is done
- (void)blockOf:(NSURL *)url level:(int)level index:(int)index done:(INatLandCoverDone)done
{
  NSString *key = [NSString stringWithFormat:@"%@#%d/%d", url.absoluteString, level, index];
  id known = [_blocks objectForKey:key];
  if ( known ) {
    done( known == [NSNull null] ? nil : known, nil );
    return;
  }
  if ( ![self wait:key done:done] ) return;
  [self headerOf:url done:^( NSData *header, NSError *headerError ) {
    if ( !header ) {
      [self finish:key data:nil error:headerError];
      return;
    }
    NSRange range;
    if ( !INatLandCoverFind( header, level, index, &range ) ) {
      [self finish:key data:nil error:INatLandCoverError( @"Unexpected file layout" )];
      return;
    }
    if ( range.length == 0 ) {
      [self->_blocks setObject:[NSNull null] forKey:key cost:0];
      [self finish:key data:nil error:nil];
      return;
    }
    self->_fetch( url, range, ^( NSData *data, NSError *error ) {
      NSData *pixels = nil;
      if ( data.length > 2 ) {
        // Apple's "zlib" is the bare deflate stream, without the 2-byte header
        pixels = [[data subdataWithRange:NSMakeRange( 2, data.length - 2 )]
          decompressedDataUsingAlgorithm:NSDataCompressionAlgorithmZlib error:&error];
      }
      if ( pixels.length != INatLandCoverBlockBytes ) {
        pixels = nil;
        error = error ?: INatLandCoverError( @"Couldn't read a block" );
      }
      dispatch_async( self->_queue, ^{
        if ( pixels ) [self->_blocks setObject:pixels forKey:key cost:pixels.length];
        [self finish:key data:pixels error:error];
      } );
    } );
  }];
}

- (void)codesForPlan:(const HabitatPlan *)plan
                done:(void ( ^ )( NSMutableData *_Nullable, NSError *_Nullable ))done
{
  int size = plan->size, level = plan->level;
  int perCell = HABITAT_CELL_PIXELS >> level;
  int blocksAcross = ( perCell + HABITAT_BLOCK - 1 ) / HABITAT_BLOCK;
  // Copied, since the plan may be gone by the time the blocks arrive
  NSData *columns = [NSData dataWithBytes:plan->column length:sizeof( int ) * size];
  NSData *rows = [NSData dataWithBytes:plan->row length:sizeof( int ) * size];
  NSMutableData *codes = [NSMutableData dataWithLength:(NSUInteger)size * size];
  dispatch_group_t group = dispatch_group_create( );
  __block NSError *failed = nil;
  // Runs of pixels in the same block, down and across
  int ( ^blockAt )( int ) = ^( int pixel ) {
    return pixel / perCell * blocksAcross + pixel % perCell / HABITAT_BLOCK;
  };
  int ( ^runEnd )( const int *, int ) = ^( const int *pixels, int from ) {
    int to = from + 1;
    while ( to < size && blockAt( pixels[to] ) == blockAt( pixels[from] ) ) to++;
    return to;
  };
  dispatch_async( _queue, ^{
    const int *column = columns.bytes, *row = rows.bytes;
    for ( int top = 0, bottom; top < size; top = bottom ) {
      bottom = runEnd( row, top );
      for ( int left = 0, right; left < size; left = right ) {
        right = runEnd( column, left );
        NSURL *url = INatLandCoverURL( column[left] / perCell, row[top] / perCell );
        int index = row[top] % perCell / HABITAT_BLOCK * blocksAcross
          + column[left] % perCell / HABITAT_BLOCK;
        int fromX = left, toX = right, fromY = top, toY = bottom;
        dispatch_group_enter( group );
        [self blockOf:url level:level index:index done:^( NSData *block, NSError *error ) {
          if ( error ) failed = error;
          if ( block ) {
            const uint8_t *from = block.bytes;
            uint8_t *to = codes.mutableBytes;
            const int *cs = columns.bytes, *rs = rows.bytes;
            for ( int y = fromY; y < toY; y++ ) {
              const uint8_t *line = from + rs[y] % perCell % HABITAT_BLOCK * HABITAT_BLOCK;
              for ( int x = fromX; x < toX; x++ ) {
                to[(size_t)y * size + x] = line[cs[x] % perCell % HABITAT_BLOCK];
              }
            }
          }
          dispatch_group_leave( group );
        }];
      }
    }
    dispatch_group_notify( group, dispatch_get_global_queue( QOS_CLASS_UTILITY, 0 ), ^{
      done( failed ? nil : codes, failed );
    } );
  } );
}

@end

NS_ASSUME_NONNULL_END
