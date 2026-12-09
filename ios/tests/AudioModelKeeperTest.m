// Tests for ios/iNaturalistReactNative/AudioModelKeeper.h, which decides when
// Audio ID frees its model. Runs on a Mac without building the app:
// ios/tests/run.sh compiles it with clang and AddressSanitizer, and
// .github/workflows/native-tests-ios.yml runs it on every push that touches
// ios/.
//
// Freeing the model while a recorded sound is still being scored with it
// would be a use after free, so these walk the orders the app calls it in,
// including scorings that start and finish concurrently on other threads and
// reach the keeper through one serial queue, as AudioBirdId's do.

#import <Foundation/Foundation.h>
#import "AudioModelKeeper.h"

static int failures = 0;

#define CHECK( cond, ... ) do { \
  if ( !( cond ) ) { \
    failures++; \
    fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
    fprintf( stderr, __VA_ARGS__ ); \
    fprintf( stderr, "\n" ); \
  } \
} while ( 0 )

static void testReleasesAfterListeningStops( void )
{
  ABModelKeeper keeper = { 0 };
  ABModelKeeperStartListening( &keeper );
  CHECK( !ABModelKeeperIdle( &keeper ), "idle while listening" );
  uint64_t scheduled = ABModelKeeperStopListening( &keeper );
  CHECK( ABModelKeeperShouldRelease( &keeper, scheduled ), "kept after listening stopped" );
}

static void testListeningAgainCancelsRelease( void )
{
  ABModelKeeper keeper = { 0 };
  ABModelKeeperStartListening( &keeper );
  uint64_t scheduled = ABModelKeeperStopListening( &keeper );
  ABModelKeeperStartListening( &keeper );
  CHECK( !ABModelKeeperShouldRelease( &keeper, scheduled ), "released while listening again" );
  uint64_t later = ABModelKeeperStopListening( &keeper );
  CHECK( !ABModelKeeperShouldRelease( &keeper, scheduled ),
         "an earlier release went ahead after the model was used again" );
  CHECK( ABModelKeeperShouldRelease( &keeper, later ), "kept after listening stopped again" );
}

static void testScoringHoldsTheModel( void )
{
  ABModelKeeper keeper = { 0 };
  ABModelKeeperStartListening( &keeper );
  ABModelKeeperAcquire( &keeper );
  uint64_t afterStop = ABModelKeeperStopListening( &keeper );
  CHECK( !ABModelKeeperShouldRelease( &keeper, afterStop ), "released during a scoring" );
  CHECK( !ABModelKeeperIdle( &keeper ), "idle during a scoring" );
  uint64_t afterScoring = ABModelKeeperRelinquish( &keeper );
  CHECK( !ABModelKeeperShouldRelease( &keeper, afterStop ), "stale release went ahead" );
  CHECK( ABModelKeeperShouldRelease( &keeper, afterScoring ), "kept after the scoring finished" );
}

static void testExtraRelinquishDoesNotUnderflow( void )
{
  ABModelKeeper keeper = { 0 };
  ABModelKeeperRelinquish( &keeper );
  ABModelKeeperAcquire( &keeper );
  CHECK( !ABModelKeeperIdle( &keeper ), "a scoring after a stray relinquish didn't hold the model" );
}

// Scorings start and finish on many threads at once, each reaching the keeper
// through the serial infer queue; a release scheduled after each finish runs
// there later. None may go ahead while any scoring holds the model, and one
// must once they've all finished (more if every scoring in flight finished
// before the next began, which frees it legitimately).
static void testConcurrentScorings( void )
{
  __block ABModelKeeper keeper = { 0 };
  dispatch_queue_t inferQueue = dispatch_queue_create( "test.infer", DISPATCH_QUEUE_SERIAL );
  __block int releasedWhileInUse = 0;
  __block int releases = 0;
  dispatch_group_t group = dispatch_group_create( );
  const size_t scorings = 200;
  dispatch_apply( scorings, dispatch_get_global_queue( QOS_CLASS_USER_INITIATED, 0 ), ^( size_t i ) {
    dispatch_sync( inferQueue, ^{ ABModelKeeperAcquire( &keeper ); } );
    usleep( (useconds_t)( 50 + ( i * 37 ) % 400 ) ); // scoring
    dispatch_group_enter( group );
    dispatch_async( inferQueue, ^{
      uint64_t scheduled = ABModelKeeperRelinquish( &keeper );
      dispatch_after( dispatch_time( DISPATCH_TIME_NOW, (int64_t)( i % 7 ) * NSEC_PER_MSEC ),
                      inferQueue, ^{
        if ( ABModelKeeperShouldRelease( &keeper, scheduled ) ) {
          releases++;
          if ( keeper.users != 0 ) releasedWhileInUse++;
        }
        dispatch_group_leave( group );
      } );
    } );
  } );
  dispatch_group_wait( group, DISPATCH_TIME_FOREVER );
  dispatch_sync( inferQueue, ^{
    CHECK( keeper.users == 0, "%d scorings still counted", keeper.users );
  } );
  CHECK( releasedWhileInUse == 0, "released %d times during a scoring", releasedWhileInUse );
  CHECK( releases >= 1, "never released after the last scoring" );
}

int main( void )
{
  @autoreleasepool {
    testReleasesAfterListeningStops( );
    testListeningAgainCancelsRelease( );
    testScoringHoldsTheModel( );
    testExtraRelinquishDoesNotUnderflow( );
    testConcurrentScorings( );
  }
  if ( failures ) {
    fprintf( stderr, "AudioModelKeeperTest: %d failure(s)\n", failures );
    return 1;
  }
  printf( "AudioModelKeeperTest: ok\n" );
  return 0;
}
