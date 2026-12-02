#import <Photos/Photos.h>
#import <React/RCTBridgeModule.h>

// The Photos library's persistent change history (iOS 16+), for the photo
// picker (galleryResume.ts). A reopened picker starts its pages at the first
// photo that wasn't saved last time, skipping the saved photos above it. That
// is only safe if nothing has since appeared in the skipped stretch: a photo
// added with an older date (an SD card import, AirDrop, iCloud from another
// device) or one whose date was edited into it. The change history lists
// every asset inserted or updated since a token, whoever changed it.
@interface PhotoLibraryChanges : NSObject <RCTBridgeModule>
@end

@implementation PhotoLibraryChanges

RCT_EXPORT_MODULE( );

+ (BOOL)requiresMainQueueSetup { return NO; }

- (dispatch_queue_t)methodQueue
{
  static dispatch_queue_t queue;
  static dispatch_once_t once;
  dispatch_once( &once, ^{
    queue = dispatch_queue_create( "org.inaturalist.photolibrarychanges",
      dispatch_queue_attr_make_with_qos_class( DISPATCH_QUEUE_SERIAL, QOS_CLASS_USER_INITIATED, 0 ) );
  } );
  return queue;
}

// More changed assets than this and the caller loads from the top instead:
// checking them costs more than the skip saves
static const NSUInteger kMaxChangedAssets = 5000;

// The library's current change token, archived as base64, or null where
// change history isn't available
RCT_EXPORT_METHOD( currentToken:(RCTPromiseResolveBlock)resolve
                   rejecter:(RCTPromiseRejectBlock)reject )
{
  if ( @available( iOS 16.0, * ) ) {
    PHPersistentChangeToken *token = [PHPhotoLibrary sharedPhotoLibrary].currentChangeToken;
    if ( !token ) {
      resolve( [NSNull null] );
      return;
    }
    NSError *error = nil;
    NSData *data = [NSKeyedArchiver archivedDataWithRootObject:token
                                         requiringSecureCoding:YES
                                                         error:&error];
    resolve( data
      ? [data base64EncodedStringWithOptions:0]
      : [NSNull null] );
  } else {
    resolve( [NSNull null] );
  }
}

// Every asset inserted or updated since the token that still exists, as
// { uri: "ph://<localIdentifier>", timestamp: <creation date, seconds> },
// like the picker's own nodes. Resolves an object with a null "assets" and
// the reason when the history can't be read (too old, no full access, too
// many changes), so the caller knows to load from the top.
RCT_EXPORT_METHOD( changedAssetsSince:(NSString *)tokenString
                   resolver:(RCTPromiseResolveBlock)resolve
                   rejecter:(RCTPromiseRejectBlock)reject )
{
  if ( @available( iOS 16.0, * ) ) {
    NSData *data = [[NSData alloc] initWithBase64EncodedString:tokenString options:0];
    NSError *error = nil;
    PHPersistentChangeToken *token = data
      ? [NSKeyedUnarchiver unarchivedObjectOfClass:[PHPersistentChangeToken class]
                                          fromData:data
                                             error:&error]
      : nil;
    if ( !token ) {
      resolve( @{ @"assets": [NSNull null], @"reason": @"bad_token" } );
      return;
    }
    PHPersistentChangeFetchResult *changes = [[PHPhotoLibrary sharedPhotoLibrary]
      fetchPersistentChangesSinceToken:token
                                 error:&error];
    if ( !changes ) {
      resolve( @{
        @"assets": [NSNull null],
        @"reason": [NSString stringWithFormat:@"history_%ld", (long)error.code],
      } );
      return;
    }
    NSMutableSet<NSString *> *identifiers = [NSMutableSet set];
    __block NSString *failure = nil;
    [changes enumerateChangesWithBlock:^( PHPersistentChange *change, BOOL *stop ) {
      NSError *detailsError = nil;
      PHPersistentObjectChangeDetails *details =
        [change changeDetailsForObjectType:PHObjectTypeAsset error:&detailsError];
      if ( !details ) {
        // No error means this change touched no assets (an album, say)
        if ( detailsError ) {
          failure = [NSString stringWithFormat:@"details_%ld", (long)detailsError.code];
          *stop = YES;
        }
        return;
      }
      [identifiers unionSet:details.insertedLocalIdentifiers];
      [identifiers unionSet:details.updatedLocalIdentifiers];
      if ( identifiers.count > kMaxChangedAssets ) {
        failure = @"too_many";
        *stop = YES;
      }
    }];
    if ( failure ) {
      resolve( @{ @"assets": [NSNull null], @"reason": failure } );
      return;
    }
    NSMutableArray *assets = [NSMutableArray arrayWithCapacity:identifiers.count];
    if ( identifiers.count > 0 ) {
      PHFetchResult<PHAsset *> *fetched =
        [PHAsset fetchAssetsWithLocalIdentifiers:identifiers.allObjects options:nil];
      [fetched enumerateObjectsUsingBlock:^( PHAsset *asset, NSUInteger idx, BOOL *stop ) {
        // The picker can't list an asset without a date in any range
        if ( !asset.creationDate ) return;
        [assets addObject:@{
          @"uri": [NSString stringWithFormat:@"ph://%@", asset.localIdentifier],
          @"timestamp": @( asset.creationDate.timeIntervalSince1970 ),
        }];
      }];
    }
    resolve( @{ @"assets": assets } );
  } else {
    resolve( @{ @"assets": [NSNull null], @"reason": @"ios_15" } );
  }
}

@end
