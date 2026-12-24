// Tests for ios/iNaturalistReactNative/ContinuedTask.h, which keeps imports and
// uploads running in the background. macOS has no BGTaskScheduler, so this
// stands in for the few classes it uses, and calls the launch and expiration
// handlers when and where iOS might: late, after the run ended, off the queue,
// and while JS is still reporting progress. run.sh also compiles the header
// against the iOS SDK, to check it uses the real classes correctly.

#import <Foundation/Foundation.h>

@interface BGTask : NSObject
@property ( copy ) NSString *identifier;
@property ( copy ) void ( ^expirationHandler )( void );
@property ( assign ) int completions;
@property ( assign ) BOOL succeeded;
- (void)setTaskCompletedWithSuccess:(BOOL)success;
@end
@implementation BGTask
- (void)setTaskCompletedWithSuccess:(BOOL)success
{
  @synchronized( self ) {
    self.completions++;
    self.succeeded = success;
  }
}
@end

@interface BGContinuedProcessingTask : BGTask
@property ( strong ) NSProgress *progress;
@property ( copy ) NSString *title;
@property ( copy ) NSString *subtitle;
- (void)updateTitle:(NSString *)title subtitle:(NSString *)subtitle;
@end
@implementation BGContinuedProcessingTask
- (void)updateTitle:(NSString *)title subtitle:(NSString *)subtitle
{
  self.title = title;
  self.subtitle = subtitle;
}
@end

typedef NS_ENUM( NSInteger, BGContinuedProcessingTaskRequestSubmissionStrategy ) {
  BGContinuedProcessingTaskRequestSubmissionStrategyFail,
};
@interface BGContinuedProcessingTaskRequest : NSObject
@property ( copy ) NSString *identifier;
@property ( copy ) NSString *title;
@property ( assign ) BGContinuedProcessingTaskRequestSubmissionStrategy strategy;
- (instancetype)initWithIdentifier:(NSString *)identifier title:(NSString *)title
                          subtitle:(NSString *)subtitle;
@end
@implementation BGContinuedProcessingTaskRequest
- (instancetype)initWithIdentifier:(NSString *)identifier title:(NSString *)title
                          subtitle:(__unused NSString *)subtitle
{
  if ( ( self = [super init] ) ) {
    _identifier = [identifier copy];
    _title = [title copy];
  }
  return self;
}
@end

@interface BGTaskScheduler : NSObject
@property ( class, readonly ) BGTaskScheduler *sharedScheduler;
@property ( assign ) BOOL refuses;
@property ( strong ) BGContinuedProcessingTaskRequest *request;
@property ( copy ) void ( ^launchHandler )( BGTask *task );
@property ( strong ) dispatch_queue_t queue;
- (BOOL)registerForTaskWithIdentifier:(NSString *)identifier
                           usingQueue:(dispatch_queue_t)queue
                        launchHandler:(void ( ^ )( BGTask *task ))launchHandler;
- (BOOL)submitTaskRequest:(BGContinuedProcessingTaskRequest *)request error:(NSError **)error;
- (BGContinuedProcessingTask *)launch;
@end
@implementation BGTaskScheduler
+ (BGTaskScheduler *)sharedScheduler
{
  static BGTaskScheduler *shared;
  static dispatch_once_t once;
  dispatch_once( &once, ^{ shared = [BGTaskScheduler new]; } );
  return shared;
}
- (BOOL)registerForTaskWithIdentifier:(__unused NSString *)identifier
                           usingQueue:(dispatch_queue_t)queue
                        launchHandler:(void ( ^ )( BGTask *task ))launchHandler
{
  self.queue = queue;
  self.launchHandler = launchHandler;
  return YES;
}
- (BOOL)submitTaskRequest:(BGContinuedProcessingTaskRequest *)request
                    error:(__unused NSError **)error
{
  if ( self.refuses ) return NO;
  self.request = request;
  return YES;
}
// What iOS does once it grants the request last submitted
- (BGContinuedProcessingTask *)launch
{
  BGContinuedProcessingTask *task = [BGContinuedProcessingTask new];
  task.identifier = self.request.identifier;
  task.title = self.request.title;
  task.progress = [NSProgress progressWithTotalUnitCount:0];
  void ( ^handler )( BGTask *task ) = self.launchHandler;
  dispatch_sync( self.queue, ^{ handler( task ); } );
  return task;
}
@end

#import "ContinuedTask.h"

static int failures = 0;

#define CHECK( cond, ... ) do { \
  if ( !( cond ) ) { \
    failures++; \
    fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
    fprintf( stderr, __VA_ARGS__ ); \
    fprintf( stderr, "\n" ); \
  } \
} while ( 0 )

static BOOL begin( INatContinuedTask *task )
{
  __block BOOL result = NO;
  dispatch_semaphore_t done = dispatch_semaphore_create( 0 );
  [task beginWithTitle:@"Upload in progress" subtitle:@"1 of 2" total:2000
            completion:^( BOOL accepted ) {
    result = accepted;
    dispatch_semaphore_signal( done );
  }];
  dispatch_semaphore_wait( done, DISPATCH_TIME_FOREVER );
  return result;
}

static BOOL update( INatContinuedTask *task, int64_t completed, int64_t total )
{
  __block BOOL result = NO;
  dispatch_semaphore_t done = dispatch_semaphore_create( 0 );
  [task updateCompleted:completed total:total subtitle:@"2 of 2" completion:^( BOOL expired ) {
    result = expired;
    dispatch_semaphore_signal( done );
  }];
  dispatch_semaphore_wait( done, DISPATCH_TIME_FOREVER );
  return result;
}

static void testReportsProgressAndCompletes( void )
{
  INatContinuedTask *task = [[INatContinuedTask alloc] initWithName:@"upload"];
  CHECK( begin( task ), "request wasn't accepted" );
  CHECK( [BGTaskScheduler.sharedScheduler.request.identifier containsString:@".upload."],
         "identifier doesn't match Info.plist" );
  // Progress reported before iOS launches the task isn't lost
  update( task, 500, 2000 );
  BGContinuedProcessingTask *launched = [BGTaskScheduler.sharedScheduler launch];
  CHECK( launched.progress.completedUnitCount == 500, "early progress was lost" );
  CHECK( !update( task, 1000, 3000 ), "live task reported as expired" );
  CHECK( launched.progress.completedUnitCount == 1000, "progress wasn't updated" );
  CHECK( launched.progress.totalUnitCount == 3000, "total wasn't updated" );
  [task endWithSuccess:YES];
  update( task, 0, 1 );
  CHECK( launched.completions == 1 && launched.succeeded, "task wasn't completed once" );
}

static void testRefusedRequestCanBeRetried( void )
{
  INatContinuedTask *task = [[INatContinuedTask alloc] initWithName:@"upload"];
  BGTaskScheduler.sharedScheduler.refuses = YES;
  CHECK( !begin( task ), "refused request reported as accepted" );
  BGTaskScheduler.sharedScheduler.refuses = NO;
  CHECK( begin( task ), "second request wasn't accepted" );
}

static void testLaunchAfterEndIsCompletedAtOnce( void )
{
  INatContinuedTask *task = [[INatContinuedTask alloc] initWithName:@"upload"];
  begin( task );
  [task endWithSuccess:YES];
  update( task, 0, 1 );
  BGContinuedProcessingTask *launched = [BGTaskScheduler.sharedScheduler launch];
  CHECK( launched.completions == 1, "task launched late was left running" );
}

static void testExpiryIsReportedAndDoesNotTouchTheNextRun( void )
{
  INatContinuedTask *task = [[INatContinuedTask alloc] initWithName:@"upload"];
  begin( task );
  BGContinuedProcessingTask *first = [BGTaskScheduler.sharedScheduler launch];
  first.expirationHandler( );
  CHECK( update( task, 10, 2000 ), "expiry wasn't reported" );
  CHECK( first.completions == 1 && !first.succeeded, "expired task wasn't completed as failed" );
  [task endWithSuccess:NO];

  CHECK( begin( task ), "couldn't begin again after an expiry" );
  BGContinuedProcessingTask *second = [BGTaskScheduler.sharedScheduler launch];
  first.expirationHandler( );
  CHECK( !update( task, 20, 2000 ), "an old task's expiry ended the new one" );
  CHECK( second.completions == 0 && first.completions == 1, "tasks were completed again" );
  [task endWithSuccess:YES];
  update( task, 0, 1 );
}

// iOS expires the task while JS is reporting progress and ending it
static void testConcurrentExpiryUpdatesAndEnd( void )
{
  for ( int i = 0; i < 200; i++ ) {
    INatContinuedTask *task = [[INatContinuedTask alloc] initWithName:@"upload"];
    begin( task );
    BGContinuedProcessingTask *launched = [BGTaskScheduler.sharedScheduler launch];
    dispatch_group_t group = dispatch_group_create( );
    dispatch_queue_t global = dispatch_get_global_queue( QOS_CLASS_USER_INITIATED, 0 );
    dispatch_group_async( group, global, ^{ launched.expirationHandler( ); } );
    dispatch_group_async( group, global, ^{
      for ( int j = 0; j < 20; j++ ) update( task, j, 2000 );
    } );
    dispatch_group_async( group, global, ^{ [task endWithSuccess:YES]; } );
    dispatch_group_wait( group, DISPATCH_TIME_FOREVER );
    update( task, 0, 1 );
    CHECK( launched.completions == 1, "run %d: completed %d times", i, launched.completions );
  }
}

int main( void )
{
  @autoreleasepool {
    testReportsProgressAndCompletes( );
    testRefusedRequestCanBeRetried( );
    testLaunchAfterEndIsCompletedAtOnce( );
    testExpiryIsReportedAndDoesNotTouchTheNextRun( );
    testConcurrentExpiryUpdatesAndEnd( );
  }
  if ( failures ) {
    fprintf( stderr, "%d failure(s)\n", failures );
    return 1;
  }
  printf( "ContinuedTaskTest passed\n" );
  return 0;
}
