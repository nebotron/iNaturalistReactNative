#import <BackgroundTasks/BackgroundTasks.h>
#import <ImageIO/ImageIO.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTUtils.h>
#import <UIKit/UIKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <UserNotifications/UserNotifications.h>

// Lets the user grant access to a folder (e.g. on a USB drive mounted in
// Files) via the system document picker, persists that grant as a
// security-scoped bookmark, then offloads not-yet-imported images: it lists
// them (listNewImages), copies each into the app's import staging folder
// (copyImageToFile), and once the whole batch is safely copied, deletes them
// from the source (deleteSourceImages). iOS offers no attach notification or unprompted volume
// enumeration for third-party apps, so a one-time user pick is required;
// after that, scans need no interaction while the drive is connected.

static NSString *const kBookmarkKey = @"UsbStorageFolderBookmark";

@interface UsbStorage : NSObject <RCTBridgeModule, UIDocumentPickerDelegate,
  UNUserNotificationCenterDelegate>
@end

@implementation UsbStorage {
  RCTPromiseResolveBlock _pickResolve;
  // The continued-processing task keeping an import running in the background
  // (see beginContinuedImport). Touched only on _continuedQueue, which is also
  // the queue BGTaskScheduler calls the launch handler on.
  dispatch_queue_t _continuedQueue;
  BGTask *_continuedTask;
  // The run the task belongs to, so a launch handler or expiry arriving after
  // that run ended can't attach to, or cancel, the next one.
  NSString *_continuedIdentifier;
  int64_t _continuedCompleted;
  NSString *_continuedSubtitle;
  BOOL _continuedExpired;
}

RCT_EXPORT_MODULE( );

+ (BOOL)requiresMainQueueSetup { return NO; }

- (instancetype)init
{
  if ( ( self = [super init] ) ) {
    _continuedQueue = dispatch_queue_create( "org.inaturalist.usbimport.continued",
                                             DISPATCH_QUEUE_SERIAL );
  }
  return self;
}

// The queue the copies run on. User-initiated, not utility: an app in the
// background has utility work throttled hard, disk I/O included, and a copy
// off a card reader is almost all disk I/O — which is what made an import
// crawl the moment the app left the screen. Serial, since JS copies one file
// at a time anyway and two copies racing each other off a card are slower.
static dispatch_queue_t copyQueue( void )
{
  static dispatch_queue_t queue;
  static dispatch_once_t once;
  dispatch_once( &once, ^{
    queue = dispatch_queue_create( "org.inaturalist.usbimport.copy",
      dispatch_queue_attr_make_with_qos_class( DISPATCH_QUEUE_SERIAL,
                                               QOS_CLASS_USER_INITIATED, 0 ) );
  } );
  return queue;
}

// ─── Background execution ───────────────────────────────────────────────────
//
// A plain beginBackgroundTask buys about 30 seconds, after which iOS suspends
// the process and an import of hundreds of photos stops dead until the user
// comes back. iOS 26's BGContinuedProcessingTask is the system's answer for
// exactly this — work the user started in the foreground and expects to
// finish — and keeps the app running, unthrottled, for as long as it reports
// progress, with the progress shown in system UI the user can cancel from.
//
// The identifier has to match the wildcard in Info.plist's
// BGTaskSchedulerPermittedIdentifiers; a fresh suffix per run is what lets the
// handler be registered now rather than at launch, since an identifier can be
// registered only once per process.

static NSString *continuedIdentifierPrefix( void )
{
  return [NSString stringWithFormat:@"%@.usbimport.", NSBundle.mainBundle.bundleIdentifier];
}

// Call on _continuedQueue.
- (void)applyContinuedProgress API_AVAILABLE( ios( 26.0 ) )
{
  if ( ![_continuedTask isKindOfClass:BGContinuedProcessingTask.class] ) return;
  BGContinuedProcessingTask *task = (BGContinuedProcessingTask *)_continuedTask;
  task.progress.completedUnitCount = _continuedCompleted;
  if ( _continuedSubtitle ) [task updateTitle:task.title subtitle:_continuedSubtitle];
}

// Resolves YES when the system accepted the request. Must be called while the
// app is in the foreground: the request is refused otherwise.
RCT_EXPORT_METHOD(beginContinuedImport:(NSString *)title
                              subtitle:(NSString *)subtitle
                                 total:(double)total
                               resolve:(RCTPromiseResolveBlock)resolve
                                reject:(__unused RCTPromiseRejectBlock)reject)
{
  if ( @available( iOS 26.0, * ) ) {
    dispatch_async( _continuedQueue, ^{
      if ( self->_continuedIdentifier ) {
        resolve( @YES );
        return;
      }
      NSString *identifier = [continuedIdentifierPrefix( )
        stringByAppendingString:NSUUID.UUID.UUIDString];
      self->_continuedCompleted = 0;
      self->_continuedSubtitle = subtitle;
      self->_continuedExpired = NO;
      __weak UsbStorage *weakSelf = self;
      BOOL registered = [BGTaskScheduler.sharedScheduler
        registerForTaskWithIdentifier:identifier
                           usingQueue:self->_continuedQueue
                        launchHandler:^( BGTask *task ) {
        UsbStorage *strongSelf = weakSelf;
        // The run already ended (or the module is gone): nothing to keep alive.
        if ( !strongSelf || ![strongSelf->_continuedIdentifier isEqualToString:identifier] ) {
          [task setTaskCompletedWithSuccess:YES];
          return;
        }
        BGContinuedProcessingTask *continued = (BGContinuedProcessingTask *)task;
        continued.progress.totalUnitCount = (int64_t)total;
        task.expirationHandler = ^{
          UsbStorage *s = weakSelf;
          if ( s && [s->_continuedIdentifier isEqualToString:identifier] ) {
            s->_continuedExpired = YES;
            s->_continuedTask = nil;
          }
          [task setTaskCompletedWithSuccess:NO];
        };
        strongSelf->_continuedTask = task;
        [strongSelf applyContinuedProgress];
      }];
      if ( !registered ) {
        resolve( @NO );
        return;
      }
      BGContinuedProcessingTaskRequest *request = [[BGContinuedProcessingTaskRequest alloc]
        initWithIdentifier:identifier title:title subtitle:subtitle];
      // Start now or not at all: the user is watching the banner, and a run
      // queued for later would start long after this one finished without it.
      request.strategy = BGContinuedProcessingTaskRequestSubmissionStrategyFail;
      NSError *error = nil;
      BOOL submitted = [BGTaskScheduler.sharedScheduler submitTaskRequest:request error:&error];
      if ( submitted ) self->_continuedIdentifier = identifier;
      resolve( @( submitted ) );
    } );
  } else {
    resolve( @NO );
  }
}

// Reports how far the run has got; a continued task that stops reporting is
// expired by the system. Resolves whether the task has ended — expired by the
// system or cancelled by the user from its progress UI — so the run can stop.
RCT_EXPORT_METHOD(updateContinuedImport:(double)completed
                               subtitle:(NSString *)subtitle
                                resolve:(RCTPromiseResolveBlock)resolve
                                 reject:(__unused RCTPromiseRejectBlock)reject)
{
  if ( @available( iOS 26.0, * ) ) {
    dispatch_async( _continuedQueue, ^{
      self->_continuedCompleted = (int64_t)completed;
      self->_continuedSubtitle = subtitle;
      [self applyContinuedProgress];
      resolve( @{ @"expired": @( self->_continuedIdentifier && self->_continuedExpired ) } );
    } );
  } else {
    resolve( @{ @"expired": @NO } );
  }
}

RCT_EXPORT_METHOD(endContinuedImport:(BOOL)success)
{
  if ( @available( iOS 26.0, * ) ) {
    dispatch_async( _continuedQueue, ^{
      BGTask *task = self->_continuedTask;
      self->_continuedTask = nil;
      self->_continuedIdentifier = nil;
      self->_continuedSubtitle = nil;
      self->_continuedExpired = NO;
      if ( !task ) return;
      if ( [task isKindOfClass:BGContinuedProcessingTask.class] ) {
        NSProgress *progress = ( (BGContinuedProcessingTask *)task ).progress;
        progress.completedUnitCount = progress.totalUnitCount;
      }
      [task setTaskCompletedWithSuccess:success];
    } );
  }
}

// A device with no room left is not a per-file problem: every remaining file in
// the run will fail the same way, instantly. JS abandons the run on this code
// rather than grinding through the card — the Aug 6 log has 1,084 error lines
// in 74 seconds, one per file per retry, from exactly that. Reported as a code
// because the message is localizedDescription, i.e. the user's language.
static BOOL errorIsOutOfSpace( NSError *error )
{
  if ( !error ) return NO;
  if ( [error.domain isEqualToString:NSCocoaErrorDomain]
       && error.code == NSFileWriteOutOfSpaceError ) return YES;
  if ( [error.domain isEqualToString:NSPOSIXErrorDomain] && error.code == ENOSPC ) return YES;
  return errorIsOutOfSpace( error.userInfo[NSUnderlyingErrorKey] );
}

// The watched folder's own name and its parent's. A camera writes into a
// numbered subfolder of DCIM (DCIM/101EOSR7), and abandons it for the next one
// when the card is formatted or a different card is used — so a bookmark on
// that subfolder ends up resolving to a folder that is reachable, empty, and
// will never receive another photo, while the camera writes into a sibling the
// app has no access to. Reported so JS can say so instead of silently scanning
// an empty folder forever.
static void addFolderNames( NSMutableDictionary *dict, NSURL *url )
{
  dict[@"name"] = url.lastPathComponent ?: @"";
  dict[@"parentName"] = url.URLByDeletingLastPathComponent.lastPathComponent ?: @"";
}

static NSURL *resolveSavedFolder( void )
{
  NSData *bookmark = [[NSUserDefaults standardUserDefaults] dataForKey:kBookmarkKey];
  if ( !bookmark ) return nil;
  BOOL stale = NO;
  NSURL *url = [NSURL URLByResolvingBookmarkData:bookmark
                                         options:NSURLBookmarkResolutionWithoutUI
                                   relativeToURL:nil
                             bookmarkDataIsStale:&stale
                                           error:nil];
  if ( url && stale ) {
    // Refresh the bookmark so it keeps resolving across future unplugs.
    NSData *fresh = [url bookmarkDataWithOptions:0
                  includingResourceValuesForKeys:nil
                                   relativeToURL:nil
                                           error:nil];
    if ( fresh ) [[NSUserDefaults standardUserDefaults] setObject:fresh forKey:kBookmarkKey];
  }
  return url;
}

// ─── Folder selection ───────────────────────────────────────────────────────

RCT_EXPORT_METHOD(pickFolder:(RCTPromiseResolveBlock)resolve
                      reject:(__unused RCTPromiseRejectBlock)reject)
{
  dispatch_async( dispatch_get_main_queue( ), ^{
    self->_pickResolve = resolve;
    UIDocumentPickerViewController *picker = [[UIDocumentPickerViewController alloc]
      initForOpeningContentTypes:@[UTTypeFolder]];
    picker.delegate = self;
    [RCTPresentedViewController( ) presentViewController:picker animated:YES completion:nil];
  } );
}

- (void)documentPicker:(__unused UIDocumentPickerViewController *)controller
  didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls
{
  NSURL *url = urls.firstObject;
  NSString *name = nil;
  if ( url && [url startAccessingSecurityScopedResource] ) {
    NSData *bookmark = [url bookmarkDataWithOptions:0
                     includingResourceValuesForKeys:nil
                                      relativeToURL:nil
                                              error:nil];
    if ( bookmark ) {
      [[NSUserDefaults standardUserDefaults] setObject:bookmark forKey:kBookmarkKey];
      name = url.lastPathComponent;
    }
    [url stopAccessingSecurityScopedResource];
  }
  if ( _pickResolve ) _pickResolve( name );
  _pickResolve = nil;
}

- (void)documentPickerWasCancelled:(__unused UIDocumentPickerViewController *)controller
{
  if ( _pickResolve ) _pickResolve( [NSNull null] );
  _pickResolve = nil;
}

// Diagnostics for a saved folder that won't open: distinguishes "no bookmark
// was ever saved" (folder never picked, or the pick didn't persist) from "a
// bookmark is saved but won't resolve right now" (typically the drive isn't
// mounted).
RCT_EXPORT_METHOD(getFolderDiagnostics:(RCTPromiseResolveBlock)resolve
                                reject:(__unused RCTPromiseRejectBlock)reject)
{
  NSData *bookmark = [[NSUserDefaults standardUserDefaults] dataForKey:kBookmarkKey];
  if ( !bookmark ) {
    resolve( @{ @"bookmarkPresent": @NO, @"resolved": @NO,
                @"stale": @NO, @"reachable": @NO } );
    return;
  }
  BOOL stale = NO;
  NSURL *url = [NSURL URLByResolvingBookmarkData:bookmark
                                         options:NSURLBookmarkResolutionWithoutUI
                                   relativeToURL:nil
                             bookmarkDataIsStale:&stale
                                           error:nil];
  BOOL reachable = url ? [url checkResourceIsReachableAndReturnError:nil] : NO;
  NSMutableDictionary *diagnostics = [@{
    @"bookmarkPresent": @YES,
    @"resolved": url ? @YES : @NO,
    @"stale": @( stale ),
    @"reachable": @( reachable ),
    @"bookmarkBytes": @( (double)bookmark.length ),
  } mutableCopy];
  if ( url ) addFolderNames( diagnostics, url );
  resolve( diagnostics );
}

RCT_EXPORT_METHOD(forgetFolder:(RCTPromiseResolveBlock)resolve
                        reject:(__unused RCTPromiseRejectBlock)reject)
{
  [[NSUserDefaults standardUserDefaults] removeObjectForKey:kBookmarkKey];
  resolve( nil );
}

// ─── Import ─────────────────────────────────────────────────────────────────

static BOOL isImageFile( NSString *name )
{
  static NSSet<NSString *> *exts;
  static dispatch_once_t once;
  dispatch_once( &once, ^{
    exts = [NSSet setWithArray:@[
      // Standard formats.
      @"jpg", @"jpeg", @"png", @"heic", @"heif",
      @"hif",                           // Canon's HEIF extension
      @"tif", @"tiff", @"gif", @"webp", @"bmp",
      // Camera raw formats. A Canon EOS R7 card (folder 101EOSR7) held only
      // .cr3 files, so a raw-only shooter saw nothing import. ImageIO decodes
      // these, so dimensions still read. Covers the common vendors:
      @"dng", @"cr2", @"cr3", @"crw",   // Adobe, Canon
      @"nef", @"nrw",                   // Nikon
      @"arw", @"sr2", @"srf",           // Sony
      @"raf",                           // Fujifilm
      @"orf",                           // Olympus / OM System
      @"rw2",                           // Panasonic
      @"pef",                           // Pentax
      @"srw",                           // Samsung
      @"x3f",                           // Sigma
      @"rwl",                           // Leica
      @"3fr", @"fff",                   // Hasselblad
      @"iiq",                           // Phase One
    ]];
  } );
  return [exts containsObject:name.pathExtension.lowercaseString];
}

// Videos a camera writes that the Photos library accepts. These are not
// staged like photos: JS saves them straight into Photos (see
// usbVideoImport.ts), so only containers PhotoKit imports are listed.
static BOOL isVideoFile( NSString *name )
{
  static NSSet<NSString *> *exts;
  static dispatch_once_t once;
  dispatch_once( &once, ^{
    exts = [NSSet setWithArray:@[@"mov", @"mp4", @"m4v"]];
  } );
  return [exts containsObject:name.pathExtension.lowercaseString];
}

// Enumerates images and videos under the saved folder whose relative paths are
// not in knownNames, newest first, capped at maxCount (0 = no cap). Returns lightweight
// metadata only ({ relativePath, fileSize, isVideo }) — nothing is copied
// here, so a full card can be listed cheaply. Resolves with { available, reason, images, ...diag }.
RCT_EXPORT_METHOD(listNewImages:(NSArray<NSString *> *)knownNames
                        maxCount:(double)maxCount
                         resolve:(RCTPromiseResolveBlock)resolve
                          reject:(__unused RCTPromiseRejectBlock)reject)
{
  NSURL *folder = resolveSavedFolder( );
  if ( !folder ) {
    // A folder that won't resolve is nearly always a drive that isn't mounted,
    // not a folder the user never picked — and now that JS scans on the
    // interval while unplugged (so a drive attached mid-session is noticed),
    // this is the reason the log sees most. Reporting it as "no-folder-saved"
    // read as a feature nobody had set up.
    BOOL hasBookmark =
      [[NSUserDefaults standardUserDefaults] dataForKey:kBookmarkKey] != nil;
    resolve( @{ @"available": @NO,
                @"reason": hasBookmark ? @"drive-disconnected" : @"no-folder-saved",
                @"images": @[] } );
    return;
  }
  if ( ![folder startAccessingSecurityScopedResource] ) {
    resolve( @{ @"available": @NO, @"reason": @"access-denied", @"images": @[] } );
    return;
  }
  if ( ![folder checkResourceIsReachableAndReturnError:nil] ) {
    [folder stopAccessingSecurityScopedResource];
    resolve( @{ @"available": @NO, @"reason": @"drive-disconnected", @"images": @[] } );
    return;
  }

  NSFileManager *fm = [NSFileManager defaultManager];
  NSSet<NSString *> *known = [NSSet setWithArray:knownNames ?: @[]];
  NSDirectoryEnumerator<NSURL *> *enumerator =
    [fm enumeratorAtURL:folder
      includingPropertiesForKeys:@[NSURLIsRegularFileKey, NSURLContentModificationDateKey,
                                   NSURLFileSizeKey]
                         options:NSDirectoryEnumerationSkipsHiddenFiles
                    errorHandler:nil];

  NSMutableArray<NSDictionary *> *candidates = [NSMutableArray array];
  NSUInteger folderPathLength = folder.path.length;
  NSUInteger regularFileCount = 0;
  NSUInteger directoryCount = 0;
  NSUInteger imageFileCount = 0;
  NSUInteger alreadyImportedCount = 0;
  NSMutableDictionary<NSString *, NSNumber *> *extCounts = [NSMutableDictionary dictionary];
  for ( NSURL *file in enumerator ) {
    NSNumber *isRegular = nil;
    [file getResourceValue:&isRegular forKey:NSURLIsRegularFileKey error:nil];
    if ( isRegular.boolValue ) {
      regularFileCount++;
      NSString *ext = file.pathExtension.lowercaseString;
      if ( ext.length == 0 ) ext = @"(none)";
      extCounts[ext] = @( extCounts[ext].integerValue + 1 );
    } else {
      // Counted so a folder with nothing at all in it — no files and no
      // subfolders, the state a camera subfolder is left in once its card has
      // been offloaded and the camera has moved to the next folder — is
      // distinguishable from a drive whose photos are simply somewhere the
      // scan can't reach.
      directoryCount++;
    }
    if ( !isRegular.boolValue ) continue;
    BOOL isVideo = isVideoFile( file.lastPathComponent );
    if ( !isVideo && !isImageFile( file.lastPathComponent ) ) continue;
    if ( !isVideo ) imageFileCount++;
    // Relative path is the stable identity of a file on the drive; camera
    // filenames like DSC_0001.JPG repeat across DCIM subfolders.
    NSString *relativePath = [file.path substringFromIndex:folderPathLength + 1];
    if ( [known containsObject:relativePath] ) {
      alreadyImportedCount++;
      continue;
    }
    NSDate *modified = nil;
    [file getResourceValue:&modified forKey:NSURLContentModificationDateKey error:nil];
    NSNumber *fileSize = nil;
    [file getResourceValue:&fileSize forKey:NSURLFileSizeKey error:nil];
    [candidates addObject:@{
      @"relativePath": relativePath,
      @"modified": modified ?: [NSDate distantPast],
      @"fileSize": fileSize ?: [NSNull null],
      @"isVideo": @( isVideo ),
    }];
  }

  // Newest first, so a huge archive drive offloads its most recent photos
  // first when a cap is given rather than years-old ones.
  [candidates sortUsingComparator:^NSComparisonResult( NSDictionary *a, NSDictionary *b ) {
    return [b[@"modified"] compare:a[@"modified"]];
  }];
  NSUInteger cap = maxCount > 0 ? (NSUInteger)maxCount : NSUIntegerMax;

  NSMutableArray<NSDictionary *> *images = [NSMutableArray array];
  for ( NSDictionary *candidate in candidates ) {
    if ( images.count >= cap ) break;
    [images addObject:@{
      @"relativePath": candidate[@"relativePath"],
      @"fileSize": candidate[@"fileSize"],
      @"isVideo": candidate[@"isVideo"],
    }];
  }

  [folder stopAccessingSecurityScopedResource];
  NSMutableDictionary *result = [@{
    @"available": @YES,
    @"reason": @"ok",
    @"images": images,
    @"regularFileCount": @( regularFileCount ),
    @"directoryCount": @( directoryCount ),
    @"imageFileCount": @( imageFileCount ),
    @"alreadyImportedCount": @( alreadyImportedCount ),
    @"extensions": extCounts,
  } mutableCopy];
  addFolderNames( result, folder );
  resolve( result );
}

// Copies one source image into a file the app owns (the import staging folder),
// without going through Photos. Written to a temp name and renamed, so a copy
// interrupted midway never leaves a partial file at destPath.
RCT_EXPORT_METHOD(copyImageToFile:(NSString *)relativePath
                         destPath:(NSString *)destPath
                          resolve:(RCTPromiseResolveBlock)resolve
                           reject:(RCTPromiseRejectBlock)reject)
{
  dispatch_async( copyQueue( ), ^{
    NSURL *folder = resolveSavedFolder( );
    if ( !folder || ![folder startAccessingSecurityScopedResource] ) {
      reject( @"unavailable", @"USB folder is not available", nil );
      return;
    }
    NSFileManager *fm = [NSFileManager defaultManager];
    NSString *partial = [destPath stringByAppendingString:@".partial"];
    [fm removeItemAtPath:partial error:nil];
    [fm createDirectoryAtPath:destPath.stringByDeletingLastPathComponent
  withIntermediateDirectories:YES attributes:nil error:nil];
    NSError *error = nil;
    BOOL copied = [fm copyItemAtPath:[folder.path stringByAppendingPathComponent:relativePath]
                              toPath:partial error:&error];
    BOOL ok = copied && [fm moveItemAtPath:partial toPath:destPath error:&error];
    [folder stopAccessingSecurityScopedResource];
    if ( ok ) {
      resolve( @{ @"copied": @YES } );
      return;
    }
    [fm removeItemAtPath:partial error:nil];
    // The description alone ("couldn't be copied to usbStaging") doesn't say
    // why, so the step and the error's codes go in the message the log keeps
    NSError *underlying = error.userInfo[NSUnderlyingErrorKey];
    NSString *message = [NSString stringWithFormat:@"%@ (%@ %@ %ld%@)",
      error.localizedDescription ?: @"Could not copy source file",
      copied ? @"move" : @"copy", error.domain, (long) error.code,
      underlying
        ? [NSString stringWithFormat:@", underlying %@ %ld", underlying.domain,
           (long) underlying.code]
        : @""];
    reject( errorIsOutOfSpace( error )
              ? @"out-of-space"
              : @"copy-failed",
            message,
            error );
  } );
}

// Deletes the given source files (by relative path) from the saved folder.
// Called only after every file in the batch has been confirmed copied.
RCT_EXPORT_METHOD(deleteSourceImages:(NSArray<NSString *> *)relativePaths
                             resolve:(RCTPromiseResolveBlock)resolve
                              reject:(__unused RCTPromiseRejectBlock)reject)
{
  NSURL *folder = resolveSavedFolder( );
  if ( !folder || ![folder startAccessingSecurityScopedResource] ) {
    resolve( @{ @"deleted": @0, @"failed": @( relativePaths.count ), @"available": @NO } );
    return;
  }
  NSFileManager *fm = [NSFileManager defaultManager];
  NSUInteger deleted = 0;
  NSUInteger failed = 0;
  for ( NSString *relativePath in relativePaths ) {
    NSString *path = [folder.path stringByAppendingPathComponent:relativePath];
    if ( [fm removeItemAtPath:path error:nil] ) {
      deleted++;
    } else {
      failed++;
    }
  }
  [folder stopAccessingSecurityScopedResource];
  resolve( @{ @"deleted": @( deleted ), @"failed": @( failed ), @"available": @YES } );
}

// Posts a local notification that an import finished. Asks for permission on
// first use. Tagged so AudioBirdId's tap handler doesn't treat it as its own.
// Without a delegate iOS drops it while the app is in the foreground, so act
// as one until AudioBirdId (which also presents banners) takes over.
RCT_EXPORT_METHOD(notify:(NSString *)title body:(NSString *)body)
{
  UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
  if ( !center.delegate ) center.delegate = self;
  [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound
                        completionHandler:^( BOOL granted, NSError *error ) {
    if ( !granted ) return;
    UNMutableNotificationContent *content = [UNMutableNotificationContent new];
    content.title = title;
    content.body = body;
    content.userInfo = @{ @"source": @"usbImport" };
    [center addNotificationRequest:[UNNotificationRequest
      requestWithIdentifier:[NSUUID UUID].UUIDString content:content trigger:nil]
             withCompletionHandler:nil];
  }];
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void ( ^ )( UNNotificationPresentationOptions ))completionHandler
{
  completionHandler( UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList );
}

@end
