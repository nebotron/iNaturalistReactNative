#import <React/RCTBridgeModule.h>
#import "StorageFiles.h"

// Lists the files behind each category of the Storage Usage screen
// (sharedHelpers/storageFiles.ts), and where the app has written lately
// (sharedHelpers/diskWriteStats.ts)
@interface StorageFiles : NSObject <RCTBridgeModule>
@end

@implementation StorageFiles

RCT_EXPORT_MODULE( );

+ (BOOL)requiresMainQueueSetup { return NO; }

// Its own queue, so walking a large cache holds up no other module
- (dispatch_queue_t)methodQueue
{
  static dispatch_queue_t queue;
  static dispatch_once_t once;
  dispatch_once( &once, ^{
    queue = dispatch_queue_create( "org.inaturalist.storagefiles",
      dispatch_queue_attr_make_with_qos_class( DISPATCH_QUEUE_SERIAL,
                                               QOS_CLASS_USER_INITIATED, 0 ) );
  } );
  return queue;
}

RCT_EXPORT_METHOD( listFiles:(NSString *)root
                   resolver:(RCTPromiseResolveBlock)resolve
                   rejecter:(__unused RCTPromiseRejectBlock)reject )
{
  resolve( INatListFiles( root ) );
}

// At low priority, and for a second at most, since it's asked for as the app goes to
// the background
RCT_EXPORT_METHOD( changedFolders:(double)since
                   resolver:(RCTPromiseResolveBlock)resolve
                   rejecter:(__unused RCTPromiseRejectBlock)reject )
{
  dispatch_async( dispatch_get_global_queue( QOS_CLASS_UTILITY, 0 ), ^{
    resolve( INatChangedFolders( NSHomeDirectory( ), since, 1 ) );
  } );
}

@end
