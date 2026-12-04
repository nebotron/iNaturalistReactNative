#import <BackgroundTasks/BackgroundTasks.h>
#import <React/RCTBridgeModule.h>

// Keeps observation uploads running after the user leaves the app.
//
// A plain beginBackgroundTask (all uploads had, through
// react-native-background-actions) buys about 30 seconds, after which iOS
// suspends the process. Uploads in flight then freeze until the app is
// reopened, and the per-upload timeout fires the moment it is: 37 of 57 upload
// failures (Nov 30 - Dec 3) were aborted that way, each sending its photo again
// on the retry. iOS 26's BGContinuedProcessingTask keeps the app running for
// as long as the work reports progress, shown in system UI the user can cancel
// from; UsbStorage.m uses it the same way for USB card imports.
//
// The identifier has to match the wildcard in Info.plist's
// BGTaskSchedulerPermittedIdentifiers; a fresh suffix per run is what lets the
// handler be registered now rather than at launch, since an identifier can be
// registered only once per process.

@interface BackgroundUploads : NSObject <RCTBridgeModule>
@end

@implementation BackgroundUploads {
  // Touched only on _queue, which is also the queue BGTaskScheduler calls the
  // launch handler on.
  dispatch_queue_t _queue;
  BGTask *_task;
  // The run the task belongs to, so a launch handler or expiry arriving after
  // that run ended can't attach to, or cancel, the next one.
  NSString *_identifier;
  int64_t _total;
  int64_t _completed;
  NSString *_subtitle;
  BOOL _expired;
}

RCT_EXPORT_MODULE( );

+ (BOOL)requiresMainQueueSetup { return NO; }

- (instancetype)init
{
  if ( ( self = [super init] ) ) {
    _queue = dispatch_queue_create( "org.inaturalist.uploads.continued", DISPATCH_QUEUE_SERIAL );
  }
  return self;
}

static NSString *identifierPrefix( void )
{
  return [NSString stringWithFormat:@"%@.upload.", NSBundle.mainBundle.bundleIdentifier];
}

// Call on _queue.
- (void)applyProgress API_AVAILABLE( ios( 26.0 ) )
{
  if ( ![_task isKindOfClass:BGContinuedProcessingTask.class] ) return;
  BGContinuedProcessingTask *task = (BGContinuedProcessingTask *)_task;
  task.progress.totalUnitCount = _total;
  task.progress.completedUnitCount = _completed;
  if ( _subtitle ) [task updateTitle:task.title subtitle:_subtitle];
}

// Resolves YES when the system accepted the request, or a run already holds
// one. Must be called while the app is in the foreground: the request is
// refused otherwise.
RCT_EXPORT_METHOD(begin:(NSString *)title
               subtitle:(NSString *)subtitle
                  total:(double)total
                resolve:(RCTPromiseResolveBlock)resolve
                 reject:(__unused RCTPromiseRejectBlock)reject)
{
  if ( @available( iOS 26.0, * ) ) {
    dispatch_async( _queue, ^{
      if ( self->_identifier ) {
        resolve( @YES );
        return;
      }
      NSString *identifier = [identifierPrefix( ) stringByAppendingString:NSUUID.UUID.UUIDString];
      self->_total = (int64_t)total;
      self->_completed = 0;
      self->_subtitle = subtitle;
      self->_expired = NO;
      __weak BackgroundUploads *weakSelf = self;
      BOOL registered = [BGTaskScheduler.sharedScheduler
        registerForTaskWithIdentifier:identifier
                           usingQueue:self->_queue
                        launchHandler:^( BGTask *task ) {
        BackgroundUploads *strongSelf = weakSelf;
        // The run already ended (or the module is gone): nothing to keep alive.
        if ( !strongSelf || ![strongSelf->_identifier isEqualToString:identifier] ) {
          [task setTaskCompletedWithSuccess:YES];
          return;
        }
        task.expirationHandler = ^{
          BackgroundUploads *s = weakSelf;
          if ( s && [s->_identifier isEqualToString:identifier] ) {
            s->_expired = YES;
            s->_task = nil;
          }
          [task setTaskCompletedWithSuccess:NO];
        };
        strongSelf->_task = task;
        [strongSelf applyProgress];
      }];
      if ( !registered ) {
        resolve( @NO );
        return;
      }
      BGContinuedProcessingTaskRequest *request = [[BGContinuedProcessingTaskRequest alloc]
        initWithIdentifier:identifier title:title subtitle:subtitle];
      // Start now or not at all: a run queued for later would start long
      // after this one finished without it.
      request.strategy = BGContinuedProcessingTaskRequestSubmissionStrategyFail;
      NSError *error = nil;
      BOOL submitted = [BGTaskScheduler.sharedScheduler submitTaskRequest:request error:&error];
      if ( submitted ) self->_identifier = identifier;
      resolve( @( submitted ) );
    } );
  } else {
    resolve( @NO );
  }
}

// Reports how far the run has got (more observations can join the queue, so
// the total can grow); a continued task that stops reporting is expired by
// the system. Resolves whether the task has ended, expired by the system or
// cancelled by the user from its progress UI.
RCT_EXPORT_METHOD(update:(double)completed
                   total:(double)total
                subtitle:(NSString *)subtitle
                 resolve:(RCTPromiseResolveBlock)resolve
                  reject:(__unused RCTPromiseRejectBlock)reject)
{
  if ( @available( iOS 26.0, * ) ) {
    dispatch_async( _queue, ^{
      self->_completed = (int64_t)completed;
      self->_total = MAX( (int64_t)total, self->_completed );
      self->_subtitle = subtitle;
      [self applyProgress];
      resolve( @{ @"expired": @( self->_identifier && self->_expired ) } );
    } );
  } else {
    resolve( @{ @"expired": @NO } );
  }
}

RCT_EXPORT_METHOD(end:(BOOL)success)
{
  if ( @available( iOS 26.0, * ) ) {
    dispatch_async( _queue, ^{
      BGTask *task = self->_task;
      self->_task = nil;
      self->_identifier = nil;
      self->_subtitle = nil;
      self->_expired = NO;
      if ( !task ) return;
      if ( [task isKindOfClass:BGContinuedProcessingTask.class] ) {
        NSProgress *progress = ( (BGContinuedProcessingTask *)task ).progress;
        progress.completedUnitCount = progress.totalUnitCount;
      }
      [task setTaskCompletedWithSuccess:success];
    } );
  }
}

@end
