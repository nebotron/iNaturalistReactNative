#import <Photos/Photos.h>
#import <React/RCTBridgeModule.h>

// The Photos library's persistent change history (iOS 16+), for the photo
// picker (galleryResume.ts). A reopened picker reads its pages from the
// newest photo it showed last time down. Every photo above that was hidden as
// saved then, so the only ones above it that can be shown now were added, or
// had their date edited, since: exactly what the change history lists.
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
// checking them costs more than reading from the top
static const NSUInteger kMaxChangedAssets = 5000;

static NSString *assetUri( PHAsset *asset )
{
  return [NSString stringWithFormat:@"ph://%@", asset.localIdentifier];
}

// The assets among these identifiers that the picker's CameraRoll.getPhotos
// would list (its default fetch options: no hidden assets, one per burst),
// newest first, optionally only those created after a date
static PHFetchResult<PHAsset *> *fetchListedAssets( NSArray<NSString *> *identifiers,
                                                    NSDate *after )
{
  PHFetchOptions *options = [PHFetchOptions new];
  options.predicate = after
    ? [NSPredicate predicateWithFormat:@"localIdentifier IN %@ AND creationDate > %@",
        identifiers, after]
    : [NSPredicate predicateWithFormat:@"localIdentifier IN %@", identifiers];
  options.sortDescriptors = @[[NSSortDescriptor sortDescriptorWithKey:@"creationDate"
                                                            ascending:NO]];
  return [PHAsset fetchAssetsWithOptions:options];
}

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

// Every asset inserted or updated since the token that still exists, the
// picker would list, and was created after afterSeconds (seconds since 1970),
// as { uri: "ph://<localIdentifier>", timestamp: <creation date, seconds> },
// newest first, like the picker's own nodes. Resolves an object with a null
// "assets" and the reason when the history can't be read (too old, no full
// access, too many changes), so the caller knows to load from the top.
RCT_EXPORT_METHOD( changedAssetsSince:(NSString *)tokenString
                   after:(double)afterSeconds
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
      NSDate *after = [NSDate dateWithTimeIntervalSince1970:afterSeconds];
      [fetchListedAssets( identifiers.allObjects, after )
        enumerateObjectsUsingBlock:^( PHAsset *asset, NSUInteger idx, BOOL *stop ) {
          [assets addObject:@{
            @"uri": assetUri( asset ),
            @"timestamp": @( asset.creationDate.timeIntervalSince1970 ),
          }];
        }];
    }
    resolve( @{ @"assets": assets } );
  } else {
    resolve( @{ @"assets": [NSNull null], @"reason": @"ios_15" } );
  }
}

// The picker's nodes for these ph:// URIs, newest first, shaped as
// CameraRoll.getPhotos returns them with the fields the picker includes
// (filename, fileSize, imageSize, location). URIs no longer listed are left out.
RCT_EXPORT_METHOD( assetNodes:(NSArray<NSString *> *)uris
                   resolver:(RCTPromiseResolveBlock)resolve
                   rejecter:(RCTPromiseRejectBlock)reject )
{
  NSMutableArray<NSString *> *identifiers = [NSMutableArray arrayWithCapacity:uris.count];
  for ( NSString *uri in uris ) {
    [identifiers addObject:[uri hasPrefix:@"ph://"]
      ? [uri substringFromIndex:5]
      : uri];
  }
  NSMutableArray *nodes = [NSMutableArray arrayWithCapacity:identifiers.count];
  if ( identifiers.count == 0 ) {
    resolve( nodes );
    return;
  }
  [fetchListedAssets( identifiers, nil )
    enumerateObjectsUsingBlock:^( PHAsset *asset, NSUInteger idx, BOOL *stop ) {
      PHAssetResource *resource = [PHAssetResource assetResourcesForAsset:asset].firstObject;
      NSNumber *fileSize = resource
        ? [resource valueForKey:@"fileSize"]
        : nil;
      NSString *type = asset.mediaType == PHAssetMediaTypeVideo
        ? @"video"
        : ( asset.mediaType == PHAssetMediaTypeImage
          ? @"image"
          : ( asset.mediaType == PHAssetMediaTypeAudio
            ? @"audio"
            : @"unknown" ) );
      CLLocation *loc = asset.location;
      [nodes addObject:@{
        @"id": asset.localIdentifier,
        @"type": type,
        @"subTypes": @[],
        @"sourceType": [NSNull null],
        @"group_name": @[],
        @"image": @{
          @"uri": assetUri( asset ),
          @"extension": [NSNull null],
          @"filename": resource.originalFilename ?: [NSNull null],
          @"height": @( asset.pixelHeight ),
          @"width": @( asset.pixelWidth ),
          @"fileSize": fileSize ?: [NSNull null],
          @"playableDuration": [NSNull null],
        },
        @"timestamp": @( asset.creationDate.timeIntervalSince1970 ),
        @"modificationTimestamp": @( asset.modificationDate.timeIntervalSince1970 ),
        @"location": loc
          ? @{
            @"latitude": @( loc.coordinate.latitude ),
            @"longitude": @( loc.coordinate.longitude ),
            @"altitude": @( loc.altitude ),
            @"heading": @( loc.course ),
            @"speed": @( loc.speed ),
          }
          : [NSNull null],
      }];
    }];
  resolve( nodes );
}

@end
