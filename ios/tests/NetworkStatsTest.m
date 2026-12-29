// Tests for ios/iNaturalistReactNative/NetworkStats.h, which adds up requests
// for the perf_net log line. Run with ios/tests/run.sh.

#import <Foundation/Foundation.h>
#import "NetworkStats.h"

static int failures = 0;

#define CHECK( cond, ... ) do { \
  if ( !( cond ) ) { \
    failures++; \
    fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
    fprintf( stderr, __VA_ARGS__ ); \
    fprintf( stderr, "\n" ); \
  } \
} while ( 0 )

static void checkKind( NSString *url, NSString *expected )
{
  NSString *kind = INatNetworkKind( @"images", [NSURL URLWithString:url] );
  CHECK( [kind isEqualToString:expected], "%s is \"%s\"", url.UTF8String, kind.UTF8String );
}

int main( void )
{
  @autoreleasepool {
    checkKind( @"https://inaturalist-open-data.s3.amazonaws.com/photos/1/large.jpg?1",
               @"images inaturalist-open-data.s3.amazonaws.com large" );
    checkKind( @"https://api.inaturalist.org/v2/observations/123?q=secret",
               @"images api.inaturalist.org observations" );
    checkKind( @"https://www.inaturalist.org/people/someone", @"images www.inaturalist.org" );
    checkKind( @"https://example.com/large.jpg", @"images example.com" );
    CHECK( [INatNetworkKind( @"native", nil ) isEqualToString:@"native unknown"], "no url" );

    INatNetworkStats *stats = [INatNetworkStats new];
    NSURL *photo = [NSURL URLWithString:@"https://static.inaturalist.org/photos/1/small.jpg"];
    [stats addSource:@"images" url:photo received:2048 sent:1024 cached:NO];
    [stats addSource:@"images" url:photo received:4096 sent:0 cached:NO];
    [stats addSource:@"images" url:photo received:9999 sent:0 cached:YES];
    NSDictionary *total = [stats totals][@"images static.inaturalist.org small"];
    CHECK( [total[@"requests"] intValue] == 2, "wrong requests" );
    CHECK( [total[@"cached"] intValue] == 1, "wrong cached" );
    CHECK( [total[@"receivedKB"] intValue] == 6, "a cached response was counted as downloaded" );
    CHECK( [total[@"sentKB"] intValue] == 1, "wrong sent" );

    for ( int i = 0; i < 200; i++ ) {
      NSURL *url = [NSURL URLWithString:[NSString stringWithFormat:@"https://host%d.com/a", i]];
      [stats addSource:@"images" url:url received:1 sent:0 cached:NO];
    }
    CHECK( [stats totals].count == INatNetworkMaxKinds + 1, "kept %lu kinds",
           (unsigned long)[stats totals].count );
    CHECK( [[stats totals][@"other"][@"requests"] intValue] == 101, "the rest aren't in other" );

    // Requests finish on many queues at once
    INatNetworkStats *shared = [INatNetworkStats shared];
    dispatch_apply( 1000, dispatch_get_global_queue( QOS_CLASS_DEFAULT, 0 ), ^( size_t i ) {
      [[NSNotificationCenter defaultCenter] postNotificationName:INatNetworkTaskFinished
        object:nil
        userInfo:@{ @"source": @"mapTiles", @"url": photo, @"bytes": @1024 }];
      if ( i % 100 == 0 ) [shared totals];
    } );
    NSDictionary *tiles = [shared totals][@"mapTiles static.inaturalist.org small"];
    CHECK( [tiles[@"requests"] intValue] == 1000, "lost requests" );
    CHECK( [tiles[@"receivedKB"] intValue] == 1000, "lost bytes" );

    // One nobody described properly mustn't crash
    [[NSNotificationCenter defaultCenter] postNotificationName:INatNetworkTaskFinished
                                                        object:nil userInfo:nil];
    CHECK( [[shared totals][@"other unknown"][@"requests"] intValue] == 1, "not counted" );
  }
  if ( failures == 0 ) printf( "NetworkStats: all passed\n" );
  return failures ? 1 : 0;
}
