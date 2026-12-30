// FileWriteStats.h: counts files written on several queues at once.
#import "FileWriteStats.h"

static int failures = 0;
#define CHECK( condition, ... ) \
  if ( !( condition ) ) { failures++; NSLog( @"FAILED: " __VA_ARGS__ ); }

int main( void )
{
  @autoreleasepool {
    CHECK( INatFileWriteTotals( ).count == 0, @"starts with something" );
    dispatch_apply( 2000, dispatch_get_global_queue( QOS_CLASS_DEFAULT, 0 ), ^( size_t i ) {
      INatNoteFileWrite( i % 2 ? @"crop" : @"thumbnail", 3000000 );
      if ( i % 50 == 0 ) (void)INatFileWriteTotals( );
    } );
    NSDictionary *totals = INatFileWriteTotals( );
    CHECK( [totals[@"crop"] unsignedLongLongValue] == 3000000000ULL, @"%@", totals );
    CHECK( [totals[@"thumbnail"] unsignedLongLongValue] == 3000000000ULL, @"%@", totals );
    INatNoteFileWrite( @"crop", 1 );
    CHECK( [totals[@"crop"] unsignedLongLongValue] == 3000000000ULL, @"not a copy" );
  }
  if ( failures == 0 ) NSLog( @"FileWriteStats: passed" );
  return failures == 0 ? 0 : 1;
}
