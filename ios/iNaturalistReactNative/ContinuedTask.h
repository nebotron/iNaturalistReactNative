// Keeps the app running in the background until work the user started in the
// foreground is done: a USB import, or uploading observations. Header-only and
// free of React Native, so ios/tests/ContinuedTaskTest.m can compile and run it
// on a Mac, with stand-ins for the BackgroundTasks classes, which macOS lacks.
//
// A plain beginBackgroundTask buys about 30 seconds, after which iOS suspends
// the process and the work stops dead until the user comes back. iOS 26's
// BGContinuedProcessingTask is the system's answer for exactly this, and keeps
// the app running, unthrottled, for as long as it reports progress, with the
// progress shown in system UI the user can cancel from.

#import <Foundation/Foundation.h>
#if TARGET_OS_IPHONE
#import <BackgroundTasks/BackgroundTasks.h>
#endif

NS_ASSUME_NONNULL_BEGIN

API_AVAILABLE( ios( 26.0 ) )
@interface INatContinuedTask : NSObject
// name.* under the bundle identifier has to be listed in Info.plist's
// BGTaskSchedulerPermittedIdentifiers
- (instancetype)initWithName:(NSString *)name;
// Calls back with whether the system accepted the request. Must be called while
// the app is in the foreground: the request is refused otherwise.
- (void)beginWithTitle:(NSString *)title
              subtitle:(NSString *)subtitle
                 total:(int64_t)total
            completion:(void ( ^ )( BOOL accepted ))completion;
// Reports how far the work has got; a task that stops reporting is expired by
// the system. Calls back with whether the task has ended, expired by the system
// or cancelled by the user from its progress UI.
- (void)updateCompleted:(int64_t)completed
                  total:(int64_t)total
               subtitle:(NSString *)subtitle
             completion:(void ( ^ )( BOOL expired ))completion;
- (void)endWithSuccess:(BOOL)success;
@end

@implementation INatContinuedTask {
  NSString *_name;
  // Everything below is touched only on this queue, which is also the one
  // BGTaskScheduler calls the launch handler on.
  dispatch_queue_t _queue;
  BGContinuedProcessingTask *_Nullable _task;
  // The run the task belongs to, so a launch handler or expiry arriving after
  // that run ended can't attach to, or cancel, the next one.
  NSString *_Nullable _identifier;
  int64_t _completed;
  int64_t _total;
  NSString *_Nullable _subtitle;
  BOOL _expired;
}

- (instancetype)initWithName:(NSString *)name
{
  if ( ( self = [super init] ) ) {
    _name = [name copy];
    _queue = dispatch_queue_create( "org.inaturalist.continuedtask", DISPATCH_QUEUE_SERIAL );
  }
  return self;
}

// Call on _queue.
- (void)applyProgress
{
  BGContinuedProcessingTask *task = _task;
  if ( !task ) return;
  task.progress.totalUnitCount = _total;
  task.progress.completedUnitCount = _completed;
  if ( _subtitle ) [task updateTitle:task.title subtitle:(NSString *)_subtitle];
}

- (void)beginWithTitle:(NSString *)title
              subtitle:(NSString *)subtitle
                 total:(int64_t)total
            completion:(void ( ^ )( BOOL accepted ))completion
{
  dispatch_async( _queue, ^{
    if ( self->_identifier ) {
      completion( YES );
      return;
    }
    // A fresh suffix per run is what lets the handler be registered now rather
    // than at launch, since an identifier can be registered only once per process.
    NSString *identifier = [NSString stringWithFormat:@"%@.%@.%@",
      NSBundle.mainBundle.bundleIdentifier, self->_name, NSUUID.UUID.UUIDString];
    self->_completed = 0;
    self->_total = total;
    self->_subtitle = subtitle;
    self->_expired = NO;
    __weak INatContinuedTask *weakSelf = self;
    BOOL registered = [BGTaskScheduler.sharedScheduler
      registerForTaskWithIdentifier:identifier
                         usingQueue:self->_queue
                      launchHandler:^( BGTask *task ) {
      INatContinuedTask *strongSelf = weakSelf;
      // The run already ended: nothing to keep alive.
      if ( !strongSelf || ![strongSelf->_identifier isEqualToString:identifier] ) {
        [task setTaskCompletedWithSuccess:YES];
        return;
      }
      __weak BGTask *weakTask = task;
      task.expirationHandler = ^{
        INatContinuedTask *s = weakSelf;
        BGTask *expiring = weakTask;
        if ( !s ) {
          [expiring setTaskCompletedWithSuccess:NO];
          return;
        }
        // Not necessarily called on _queue
        dispatch_async( s->_queue, ^{
          // Ended already, which completed it
          if ( !expiring || s->_task != expiring ) return;
          s->_expired = YES;
          s->_task = nil;
          [expiring setTaskCompletedWithSuccess:NO];
        } );
      };
      strongSelf->_task = (BGContinuedProcessingTask *)task;
      [strongSelf applyProgress];
    }];
    if ( !registered ) {
      completion( NO );
      return;
    }
    BGContinuedProcessingTaskRequest *request = [[BGContinuedProcessingTaskRequest alloc]
      initWithIdentifier:identifier title:title subtitle:subtitle];
    // Start now or not at all: a run queued for later could start long after
    // this one finished without it.
    request.strategy = BGContinuedProcessingTaskRequestSubmissionStrategyFail;
    NSError *error = nil;
    BOOL submitted = [BGTaskScheduler.sharedScheduler submitTaskRequest:request error:&error];
    if ( submitted ) self->_identifier = identifier;
    completion( submitted );
  } );
}

- (void)updateCompleted:(int64_t)completed
                  total:(int64_t)total
               subtitle:(NSString *)subtitle
             completion:(void ( ^ )( BOOL expired ))completion
{
  dispatch_async( _queue, ^{
    self->_completed = completed;
    self->_total = total;
    self->_subtitle = subtitle;
    [self applyProgress];
    completion( self->_identifier && self->_expired );
  } );
}

- (void)endWithSuccess:(BOOL)success
{
  dispatch_async( _queue, ^{
    BGContinuedProcessingTask *task = self->_task;
    self->_task = nil;
    self->_identifier = nil;
    self->_subtitle = nil;
    self->_expired = NO;
    if ( !task ) return;
    task.progress.completedUnitCount = task.progress.totalUnitCount;
    [task setTaskCompletedWithSuccess:success];
  } );
}

@end

NS_ASSUME_NONNULL_END
