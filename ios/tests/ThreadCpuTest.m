// Tests for ios/iNaturalistReactNative/ThreadCpu.h, which names the threads
// using the CPU for the cpu_profile log line. Run with ios/tests/run.sh.

#import <Foundation/Foundation.h>
#import "ThreadCpu.h"

static int failures = 0;

#define CHECK( cond, ... ) do { \
  if ( !( cond ) ) { \
    failures++; \
    fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
    fprintf( stderr, __VA_ARGS__ ); \
    fprintf( stderr, "\n" ); \
  } \
} while ( 0 )

static void spin( double seconds )
{
  NSDate *end = [NSDate dateWithTimeIntervalSinceNow:seconds];
  volatile double x = 1;
  while ( end.timeIntervalSinceNow > 0 ) {
    for ( int i = 0; i < 10000; i++ ) x = x * 1.0000001;
  }
}

static NSString *sampleFor( double seconds )
{
  INatThreadCpu *cpu = [[INatThreadCpu alloc] initWithMainThread:pthread_self()];
  [cpu sample];
  int samples = (int) ( seconds / 0.02 );
  for ( int i = 0; i < samples; i++ ) {
    @autoreleasepool {
      [NSThread sleepForTimeInterval:0.02];
      [cpu sample];
    }
  }
  return [cpu describeOver:seconds];
}

int main( void )
{
  @autoreleasepool {
    CHECK( [INatQueueName( @"NSOperationQueue 0x10a3Bf (QOS: UTILITY)" )
      isEqualToString:@"NSOperationQueue (QOS: UTILITY)"], "kept an address" );
    CHECK( [INatQueueName( @"com.example.queue" ) isEqualToString:@"com.example.queue"],
      "changed a plain label" );

    // 1 worked 2 s before the gap and 5 s in it, 2 started before the gap, 3 in it,
    // and 4 ended in it
    NSDictionary *skipped = INatThreadTimesSkippingGap(
      @{ @1: @[@"js", @10], @4: @[@"gone", @1] },
      @{ @1: @[@"js", @12], @2: @[@"worker", @3], @4: @[@"gone", @2] },
      @{ @1: @[@"js", @17], @2: @[@"worker", @3.5], @3: @[@"late", @4] } );
    NSDictionary *expected = @{
      @1: @[@"js", @15], @2: @[@"worker", @0.5], @3: @[@"late", @4],
    };
    CHECK( [skipped isEqual:expected], "the gap wasn't skipped: %s",
      skipped.description.UTF8String );

    // No queue, and addresses that can't be read
    CHECK( INatQueueLabel( 0 ) == nil, "a label from nothing" );
    CHECK( INatQueueLabel( 0x10 ) == nil, "a label from unreadable memory" );
    void *badQueue = (void *) 0x10;
    CHECK( INatQueueLabel( (uint64_t) &badQueue ) == nil, "a label from a bad queue" );

    // A worker thread is named for its queue
    dispatch_group_t group = dispatch_group_create();
    dispatch_queue_t busy = dispatch_queue_create( "org.inaturalist.test.busy", NULL );
    dispatch_group_async( group, busy, ^{ spin( 0.6 ); } );
    NSString *described = sampleFor( 0.4 );
    CHECK( [described containsString:@"queue org.inaturalist.test.busy"],
      "the busy queue is missing from:\n%s", described.UTF8String );
    dispatch_group_wait( group, DISPATCH_TIME_FOREVER );

    // Queues that come and go while they're being looked at
    __block BOOL stop = NO;
    NSObject *lock = [NSObject new];
    for ( int w = 0; w < 4; w++ ) {
      dispatch_group_async( group, dispatch_get_global_queue( QOS_CLASS_DEFAULT, 0 ), ^{
        for ( int i = 0; ; i++ ) {
          @synchronized ( lock ) { if ( stop ) return; }
          @autoreleasepool {
            NSString *label = [NSString stringWithFormat:@"org.inaturalist.test.brief%d", i % 7];
            dispatch_queue_t brief = dispatch_queue_create( label.UTF8String, NULL );
            dispatch_semaphore_t done = dispatch_semaphore_create( 0 );
            dispatch_async( brief, ^{
              spin( 0.0005 );
              dispatch_semaphore_signal( done );
            } );
            dispatch_semaphore_wait( done, DISPATCH_TIME_FOREVER );
          }
        }
      } );
    }
    INatThreadCpu *cpu = [[INatThreadCpu alloc] initWithMainThread:pthread_self()];
    for ( int i = 0; i < 3000; i++ ) {
      @autoreleasepool { [cpu sample]; }
    }
    @synchronized ( lock ) { stop = YES; }
    dispatch_group_wait( group, DISPATCH_TIME_FOREVER );
    CHECK( [[cpu describeOver:1] containsString:@"org.inaturalist.test.brief"],
      "no brief queue was named" );
  }
  if ( failures == 0 ) printf( "ThreadCpu: all passed\n" );
  return failures == 0 ? 0 : 1;
}
