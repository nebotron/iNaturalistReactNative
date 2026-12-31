// Tests for the location monitor in ios/iNaturalistReactNative/LocationRelaunch.m,
// built against stand-ins for UIKit and React Native (LocationRelaunchStubs).
// Run with ios/tests/run.sh.

#import "LocationRelaunch.m"
#import <sys/resource.h>

@implementation UIApplication
+ (UIApplication *)sharedApplication
{
  static UIApplication *app = nil;
  static dispatch_once_t onceToken;
  dispatch_once( &onceToken, ^{ app = [UIApplication new]; } );
  return app;
}
- (UIApplicationState)applicationState { return UIApplicationStateActive; }
@end

// Records what the monitor asks for, without using the Mac's location
@interface FakeManager : NSObject
@property (nonatomic) CLLocationAccuracy desiredAccuracy;
@end
@implementation FakeManager
@end

static int failures = 0;

#define CHECK( cond, ... ) do { \
  if ( !( cond ) ) { \
    failures++; \
    fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
    fprintf( stderr, __VA_ARGS__ ); \
    fprintf( stderr, "\n" ); \
  } \
} while ( 0 )

static double cpuSeconds( void )
{
  struct rusage usage;
  getrusage( RUSAGE_SELF, &usage );
  return usage.ru_utime.tv_sec + usage.ru_utime.tv_usec / 1e6
    + usage.ru_stime.tv_sec + usage.ru_stime.tv_usec / 1e6;
}

// Runs a block on the location thread, after what's queued there already
static void afterLocationThread( dispatch_block_t block )
{
  dispatch_semaphore_t done = dispatch_semaphore_create( 0 );
  onLocationThread( ^{
    block( );
    dispatch_semaphore_signal( done );
  } );
  if ( dispatch_semaphore_wait( done, dispatch_time( DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC ) ) ) {
    CHECK( NO, "the location thread is stuck" );
  }
}

int main( void )
{
  @autoreleasepool {
    INatLocationMonitor *monitor = [INatLocationMonitor new];
    FakeManager *manager = [FakeManager new];
    afterLocationThread( ^{
      monitor.manager = (CLLocationManager *) manager;
      monitor.appActive = YES;
    } );

    [monitor setPrecise:YES];
    afterLocationThread( ^{
      CHECK( monitor.precise, "not precise after asking for it" );
      CHECK( manager.desiredAccuracy == kCLLocationAccuracyNearestTenMeters,
        "accuracy is %f in a precise watch", manager.desiredAccuracy );
    } );

    // It used to queue itself on the location thread again, forever
    double before = cpuSeconds( );
    [NSThread sleepForTimeInterval:1];
    double used = cpuSeconds( ) - before;
    CHECK( used < 0.3, "used %.2f s of CPU in 1 s of doing nothing", used );

    [monitor setPrecise:NO];
    afterLocationThread( ^{
      CHECK( !monitor.precise, "still precise" );
      CHECK( manager.desiredAccuracy == kCLLocationAccuracyHundredMeters,
        "accuracy is %f after a precise watch", manager.desiredAccuracy );
    } );
  }
  if ( failures == 0 ) printf( "LocationRelaunch: all passed\n" );
  return failures == 0 ? 0 : 1;
}
