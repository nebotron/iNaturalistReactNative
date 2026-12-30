#import "ContinuedTask.h"

#import <React/RCTBridgeModule.h>

#import "iNaturalistReactNative-Swift.h"

// JS access to INatContinuedTask, one per name, so an import and an upload can
// each hold their own, and to the app's own progress Live Activity (see
// sharedHelpers/continuedTask.ts)
@interface ContinuedTask : NSObject <RCTBridgeModule>
@end

@implementation ContinuedTask {
  // Name -> INatContinuedTask. Touched only on the module's method queue.
  NSMutableDictionary<NSString *, id> *_tasks;
  dispatch_queue_t _queue;
}

RCT_EXPORT_MODULE( );

+ (BOOL)requiresMainQueueSetup { return NO; }

- (instancetype)init
{
  if ( ( self = [super init] ) ) {
    _queue = dispatch_queue_create( "org.inaturalist.continuedtask.module", DISPATCH_QUEUE_SERIAL );
    dispatch_async( _queue, ^{ [INatProgressActivity endLeftovers]; } );
  }
  return self;
}

// INatProgressActivity needs all its calls on one serial queue
- (dispatch_queue_t)methodQueue { return _queue; }

- (INatContinuedTask *)taskNamed:(NSString *)name API_AVAILABLE( ios( 26.0 ) )
{
  if ( !_tasks ) _tasks = [NSMutableDictionary dictionary];
  INatContinuedTask *task = _tasks[name];
  if ( !task ) {
    task = [[INatContinuedTask alloc] initWithName:name];
    _tasks[name] = task;
  }
  return task;
}

RCT_EXPORT_METHOD( begin:(NSString *)name
                   title:(NSString *)title
                   subtitle:(NSString *)subtitle
                   total:(double)total
                   resolver:(RCTPromiseResolveBlock)resolve
                   rejecter:(__unused RCTPromiseRejectBlock)reject )
{
  if ( @available( iOS 26.0, * ) ) {
    [[self taskNamed:name] beginWithTitle:title
                                 subtitle:subtitle
                                    total:(int64_t)total
                               completion:^( BOOL accepted ) { resolve( @( accepted ) ); }];
  } else {
    resolve( @NO );
  }
}

RCT_EXPORT_METHOD( update:(NSString *)name
                   completed:(double)completed
                   total:(double)total
                   subtitle:(NSString *)subtitle
                   resolver:(RCTPromiseResolveBlock)resolve
                   rejecter:(__unused RCTPromiseRejectBlock)reject )
{
  if ( @available( iOS 26.0, * ) ) {
    [[self taskNamed:name] updateCompleted:(int64_t)completed
                                     total:(int64_t)total
                                  subtitle:subtitle
                                completion:^( BOOL expired ) { resolve( @( expired ) ); }];
  } else {
    resolve( @NO );
  }
}

RCT_EXPORT_METHOD( end:(NSString *)name success:(BOOL)success )
{
  if ( @available( iOS 26.0, * ) ) {
    [[self taskNamed:name] endWithSuccess:success];
  }
}

RCT_EXPORT_METHOD( showActivity:(NSString *)name
                   title:(NSString *)title
                   subtitle:(NSString *)subtitle
                   pausedText:(NSString *)pausedText
                   fraction:(double)fraction )
{
  [INatProgressActivity showWithName:name
                               title:title
                            subtitle:subtitle
                          pausedText:pausedText
                            fraction:fraction];
}

RCT_EXPORT_METHOD( endActivity:(NSString *)name )
{
  [INatProgressActivity endWithName:name];
}

@end
