#import "ContinuedTask.h"

#import <React/RCTBridgeModule.h>

// JS access to INatContinuedTask, one per name, so an import and an upload can
// each hold their own (see sharedHelpers/continuedTask.ts)
@interface ContinuedTask : NSObject <RCTBridgeModule>
@end

@implementation ContinuedTask {
  // Name -> INatContinuedTask. Touched only on the module's method queue.
  NSMutableDictionary<NSString *, id> *_tasks;
}

RCT_EXPORT_MODULE( );

+ (BOOL)requiresMainQueueSetup { return NO; }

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

@end
