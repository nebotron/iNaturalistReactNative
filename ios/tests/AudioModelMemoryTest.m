// Tests for ios/iNaturalistReactNative/AudioModelMemory.h, which measures what
// Audio ID's model adds to the app's memory. Run by ios/tests/run.sh.

#import <Foundation/Foundation.h>
#import "AudioModelMemory.h"

static int failures = 0;

#define CHECK( cond, ... ) do { \
  if ( !( cond ) ) { \
    failures++; \
    fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
    fprintf( stderr, __VA_ARGS__ ); \
    fprintf( stderr, "\n" ); \
  } \
} while ( 0 )

static void testReadsFootprint( void )
{
  size_t size = 64 << 20;
  ABMemory before = ABMemoryNow( );
  char *block = malloc( size );
  if ( !block ) return;
  // Written to, since untouched pages aren't in the footprint
  for ( size_t i = 0; i < size; i += 4096 ) ( (volatile char *)block )[i] = 1;
  ABMemory after = ABMemoryNow( );
  free( block );
  CHECK( before.footprintMB > 0, "no footprint" );
  CHECK( after.footprintMB - before.footprintMB > 48, "footprint grew %.1f MB for 64",
         after.footprintMB - before.footprintMB );
}

static void testLine( void )
{
  char line[160];
  ABMemoryLine( line, sizeof( line ), "loaded", (ABMemory){ 400.4, 100 }, (ABMemory){ 900.6, 550 } );
  CHECK( strcmp( line, "perf_audio_mem loaded: footprint 400 to 901 MB, malloc 100 to 550 MB" ) == 0,
         "got: %s", line );
}

static void testLineFitsItsBuffer( void )
{
  char line[16];
  ABMemoryLine( line, sizeof( line ), "loaded", (ABMemory){ 1, 1 }, (ABMemory){ 1, 1 } );
  CHECK( strlen( line ) == 15, "length %zu", strlen( line ) );
}

int main( void )
{
  @autoreleasepool {
    testReadsFootprint( );
    testLine( );
    testLineFitsItsBuffer( );
  }
  if ( failures == 0 ) printf( "All AudioModelMemory tests passed\n" );
  return failures == 0 ? 0 : 1;
}
