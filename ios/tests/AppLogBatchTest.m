// Tests for ios/iNaturalistReactNative/AppLogBatch.h, which sends native app
// log lines in batches. Runs on a Mac without building the app: ios/tests/run.sh
// compiles it with clang and AddressSanitizer, and
// .github/workflows/native-tests-ios.yml runs it on every push that touches
// ios/.
//
// Lines arrive from MetricKit's, the CPU watchdog's and the heap profiler's
// own threads, so one test adds them concurrently and checks none is lost or
// sent twice.

#import <Foundation/Foundation.h>
#import "AppLogBatch.h"

static int failures = 0;

#define CHECK( cond, ... ) do { \
  if ( !( cond ) ) { \
    failures++; \
    fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
    fprintf( stderr, __VA_ARGS__ ); \
    fprintf( stderr, "\n" ); \
  } \
} while ( 0 )

static const NSTimeInterval NEVER = 3600;

// Records each batch and answers it, or doesn't
@interface FakeServer : NSObject
@property (atomic) BOOL answers;
@property (nonatomic, readonly) NSMutableArray<NSDictionary *> *batches;
- (INatLogSender)sender;
- (NSUInteger)batchCount;
- (NSArray<NSDictionary *> *)lines;
@end

@implementation FakeServer
- (instancetype)init
{
  if ( ( self = [super init] ) ) {
    _answers = YES;
    _batches = [NSMutableArray new];
  }
  return self;
}

- (INatLogSender)sender
{
  return ^( NSData *body, void ( ^done )( BOOL ) ) {
    NSDictionary *batch = [NSJSONSerialization JSONObjectWithData:body options:0 error:nil];
    @synchronized ( self ) {
      [self.batches addObject:batch];
    }
    BOOL answered = self.answers;
    dispatch_async( dispatch_get_global_queue( QOS_CLASS_DEFAULT, 0 ), ^{ done( answered ); } );
  };
}

- (NSUInteger)batchCount
{
  @synchronized ( self ) {
    return self.batches.count;
  }
}

- (NSArray<NSDictionary *> *)lines
{
  NSMutableArray *lines = [NSMutableArray new];
  @synchronized ( self ) {
    for ( NSDictionary *batch in self.batches ) [lines addObjectsFromArray:batch.allValues];
  }
  return lines;
}
@end

static NSString *newDirectory( void )
{
  return [NSTemporaryDirectory() stringByAppendingPathComponent:
    [@"applogbatch-" stringByAppendingString:[NSUUID UUID].UUIDString]];
}

static NSUInteger filesIn( NSString *directory )
{
  return [[NSFileManager defaultManager] contentsOfDirectoryAtPath:directory error:nil].count;
}

static BOOL waitFor( BOOL ( ^condition )( void ) )
{
  for ( int i = 0; i < 500; i++ ) {
    if ( condition() ) return YES;
    [NSThread sleepForTimeInterval:0.01];
  }
  return NO;
}

static void testWaitsThenSendsTogether( void )
{
  NSString *directory = newDirectory();
  FakeServer *server = [FakeServer new];
  INatAppLogBatch *batch = [[INatAppLogBatch alloc] initWithDirectory:directory
                                                                delay:0.2
                                                               sender:[server sender]];
  for ( int i = 0; i < 10; i++ ) [batch add:@{ @"message": @( i ).stringValue } urgent:NO];
  CHECK( waitFor( ^{ return (BOOL) ( filesIn( directory ) == 10 ); } ), "not kept on disk" );
  CHECK( server.batchCount == 0, "sent without waiting" );
  CHECK( waitFor( ^{ return (BOOL) ( filesIn( directory ) == 0 ); } ), "files left once sent" );
  CHECK( server.batchCount == 1, "%lu batches, not 1", (unsigned long) server.batchCount );
  CHECK( server.lines.count == 10, "%lu lines, not 10", (unsigned long) server.lines.count );
}

static void testUrgentGoesAtOnceWithTheRest( void )
{
  FakeServer *server = [FakeServer new];
  INatAppLogBatch *batch = [[INatAppLogBatch alloc] initWithDirectory:newDirectory()
                                                                delay:NEVER
                                                               sender:[server sender]];
  [batch add:@{ @"message": @"profile" } urgent:NO];
  [batch add:@{ @"message": @"crash" } urgent:YES];
  CHECK( waitFor( ^{ return (BOOL) ( server.lines.count == 2 ); } ), "urgent line not sent" );
  CHECK( server.batchCount == 1, "sent apart" );
}

static void testUnsentLinesGoWithTheNextLaunch( void )
{
  NSString *directory = newDirectory();
  FakeServer *server = [FakeServer new];
  server.answers = NO;
  INatAppLogBatch *first = [[INatAppLogBatch alloc] initWithDirectory:directory
                                                                delay:NEVER
                                                               sender:[server sender]];
  [first add:@{ @"message": @"offline" } urgent:YES];
  CHECK( waitFor( ^{ return (BOOL) ( server.batchCount == 1 ); } ), "not tried" );
  [NSThread sleepForTimeInterval:0.05];
  CHECK( filesIn( directory ) == 1, "dropped though the server never answered" );

  FakeServer *online = [FakeServer new];
  INatAppLogBatch *second = [[INatAppLogBatch alloc] initWithDirectory:directory
                                                                 delay:0.01
                                                                sender:[online sender]];
  CHECK( waitFor( ^{ return (BOOL) ( online.lines.count == 1 ); } ), "not sent by the next launch" );
  CHECK( [online.batches.firstObject.allKeys isEqual:server.batches.firstObject.allKeys],
         "sent under another key, so the log would have it twice" );
  CHECK( waitFor( ^{ return (BOOL) ( filesIn( directory ) == 0 ); } ), "files left once sent" );
  [second flush];
}

static void testKeepsOnlySoManyWhileOffline( void )
{
  NSString *directory = newDirectory();
  FakeServer *server = [FakeServer new];
  server.answers = NO;
  INatAppLogBatch *batch = [[INatAppLogBatch alloc] initWithDirectory:directory
                                                                delay:NEVER
                                                               sender:[server sender]];
  for ( int i = 0; i < 230; i++ ) [batch add:@{ @"n": @( i ) } urgent:NO];
  [NSThread sleepForTimeInterval:0.5];
  CHECK( waitFor( ^{ return (BOOL) ( filesIn( directory ) == INatLogMaxKept ); } ),
         "%lu files kept", (unsigned long) filesIn( directory ) );
}

static void testAddingFromManyThreads( void )
{
  NSString *directory = newDirectory();
  FakeServer *server = [FakeServer new];
  INatAppLogBatch *batch = [[INatAppLogBatch alloc] initWithDirectory:directory
                                                                delay:0.05
                                                               sender:[server sender]];
  // Fewer than are kept, however slowly they're sent
  dispatch_apply( 180, dispatch_get_global_queue( QOS_CLASS_DEFAULT, 0 ), ^( size_t i ) {
    [batch add:@{ @"n": @( i ) } urgent:i % 40 == 0];
    if ( i % 25 == 0 ) [batch flush];
  } );
  CHECK( waitFor( ^{ return (BOOL) ( server.lines.count >= 180 ); } ),
         "%lu of 180 lines sent", (unsigned long) server.lines.count );
  CHECK( waitFor( ^{ return (BOOL) ( filesIn( directory ) == 0 ); } ), "files left once sent" );
  NSSet *distinct = [NSSet setWithArray:[server.lines valueForKey:@"n"]];
  CHECK( distinct.count == 180 && server.lines.count == 180,
         "%lu lines sent, %lu distinct", (unsigned long) server.lines.count,
         (unsigned long) distinct.count );
}

static void testLeavesOutWhatJSONCannotHold( void )
{
  FakeServer *server = [FakeServer new];
  INatAppLogBatch *batch = [[INatAppLogBatch alloc] initWithDirectory:newDirectory()
                                                                delay:NEVER
                                                               sender:[server sender]];
  [batch add:@{ @"n": @( NAN ) } urgent:YES];
  [batch add:@{ @"n": @1 } urgent:YES];
  CHECK( waitFor( ^{ return (BOOL) ( server.lines.count == 1 ); } ), "good line not sent" );
}

int main( void )
{
  @autoreleasepool {
    testWaitsThenSendsTogether();
    testUrgentGoesAtOnceWithTheRest();
    testUnsentLinesGoWithTheNextLaunch();
    testKeepsOnlySoManyWhileOffline();
    testAddingFromManyThreads();
    testLeavesOutWhatJSONCannotHold();
  }
  if ( failures ) {
    fprintf( stderr, "%d failure(s)\n", failures );
    return 1;
  }
  printf( "ok\n" );
  return 0;
}
