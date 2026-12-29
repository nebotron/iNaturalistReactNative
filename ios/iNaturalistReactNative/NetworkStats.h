// Adds up what the app downloads and uploads by kind of request, for the
// perf_net log line (sharedHelpers/networkStats.ts).
//
// Whatever makes requests posts INatNetworkTaskFinished as each one finishes:
// our patches to React Native, faster-image (Nuke) and react-native-maps by
// that name, since they can't import this, and the app's own native code by
// setting INatNetworkTaskDelegate on the task. The notification's object is the
// task's NSURLSessionTaskMetrics, or, where there are none, userInfo gives the
// url and the bytes received. userInfo's source says who made the request.
//
// Header-only and free of React Native, so ios/tests/NetworkStatsTest.m can
// compile and run it on a Mac.

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

static NSString *const INatNetworkTaskFinished = @"INatNetworkTaskFinished";

// Only so many kinds are kept apart; the rest count as "other"
static const NSUInteger INatNetworkMaxKinds = 100;

// "<source> <host> <what>": the photo size for iNaturalist's photos
// ("large"), or the resource for its API ("observations"). Never ids, names or
// search terms, since this is logged.
static NSString *INatNetworkKind( NSString *source, NSURL *_Nullable url )
{
  NSString *host = url.host.lowercaseString ?: @"unknown";
  NSString *what = nil;
  if ( [host containsString:@"inaturalist"] ) {
    NSString *name = url.lastPathComponent.stringByDeletingPathExtension.lowercaseString;
    NSArray<NSString *> *parts = url.pathComponents ?: @[];
    if ( [@[@"square", @"small", @"medium", @"large", @"original"] containsObject:name ?: @""] ) {
      what = name;
    } else if ( [host hasPrefix:@"api."] && parts.count > 2 ) {
      // "/", "v2", "observations", ...
      what = parts[2];
    }
  }
  return what
    ? [NSString stringWithFormat:@"%@ %@ %@", source, host, what]
    : [NSString stringWithFormat:@"%@ %@", source, host];
}

@interface INatNetworkStats : NSObject
// Counting starts when this is first called
+ (instancetype)shared;
- (void)addSource:(NSString *)source
              url:(nullable NSURL *)url
         received:(int64_t)received
             sent:(int64_t)sent
           cached:(BOOL)cached;
- (void)addMetrics:(NSURLSessionTaskMetrics *)metrics source:(NSString *)source;
// Kind -> requests, cached, receivedKB, sentKB
- (NSDictionary<NSString *, NSDictionary<NSString *, NSNumber *> *> *)totals;
@end

@implementation INatNetworkStats {
  // Kind -> [requests, cached, received bytes, sent bytes]
  NSMutableDictionary<NSString *, NSArray<NSNumber *> *> *_totals;
}

+ (instancetype)shared
{
  static INatNetworkStats *shared;
  static dispatch_once_t once;
  dispatch_once( &once, ^{
    shared = [INatNetworkStats new];
    [[NSNotificationCenter defaultCenter] addObserver:shared
                                             selector:@selector( taskFinished: )
                                                 name:INatNetworkTaskFinished
                                               object:nil];
  } );
  return shared;
}

- (instancetype)init
{
  if ( ( self = [super init] ) ) _totals = [NSMutableDictionary new];
  return self;
}

// Posted on whichever queue the request finished on
- (void)taskFinished:(NSNotification *)notification
{
  id source = notification.userInfo[@"source"];
  if ( ![source isKindOfClass:[NSString class]] ) source = @"other";
  if ( [notification.object isKindOfClass:[NSURLSessionTaskMetrics class]] ) {
    [self addMetrics:notification.object source:source];
    return;
  }
  id url = notification.userInfo[@"url"];
  id bytes = notification.userInfo[@"bytes"];
  [self addSource:source
              url:[url isKindOfClass:[NSURL class]] ? url : nil
         received:[bytes isKindOfClass:[NSNumber class]] ? [bytes longLongValue] : 0
             sent:0
           cached:NO];
}

- (void)addMetrics:(NSURLSessionTaskMetrics *)metrics source:(NSString *)source
{
  // One for each redirect, and one for a cache lookup before the network
  for ( NSURLSessionTaskTransactionMetrics *part in metrics.transactionMetrics ) {
    BOOL cached = part.resourceFetchType == NSURLSessionTaskMetricsResourceFetchTypeLocalCache;
    [self addSource:source
                url:part.request.URL
           received:part.countOfResponseHeaderBytesReceived + part.countOfResponseBodyBytesReceived
               sent:part.countOfRequestHeaderBytesSent + part.countOfRequestBodyBytesSent
             cached:cached];
  }
}

- (void)addSource:(NSString *)source
              url:(nullable NSURL *)url
         received:(int64_t)received
             sent:(int64_t)sent
           cached:(BOOL)cached
{
  NSString *kind = INatNetworkKind( source, url );
  @synchronized( self ) {
    if ( !_totals[kind] && _totals.count >= INatNetworkMaxKinds ) kind = @"other";
    NSArray<NSNumber *> *before = _totals[kind] ?: @[@0, @0, @0, @0];
    _totals[kind] = @[
      @( before[0].longLongValue + ( cached ? 0 : 1 ) ),
      @( before[1].longLongValue + ( cached ? 1 : 0 ) ),
      @( before[2].longLongValue + ( cached ? 0 : MAX( received, 0 ) ) ),
      @( before[3].longLongValue + ( cached ? 0 : MAX( sent, 0 ) ) ),
    ];
  }
}

- (NSDictionary<NSString *, NSDictionary<NSString *, NSNumber *> *> *)totals
{
  NSMutableDictionary *result = [NSMutableDictionary new];
  @synchronized( self ) {
    [_totals enumerateKeysAndObjectsUsingBlock:^( NSString *kind, NSArray<NSNumber *> *total,
                                                  __unused BOOL *stop ) {
      result[kind] = @{
        @"requests": total[0],
        @"cached": total[1],
        @"receivedKB": @( total[2].longLongValue / 1024 ),
        @"sentKB": @( total[3].longLongValue / 1024 ),
      };
    }];
  }
  return result;
}

@end

// Set as a task's delegate, for requests made with a completion handler, which
// are otherwise finished without their metrics
@interface INatNetworkTaskDelegate : NSObject <NSURLSessionTaskDelegate>
+ (instancetype)shared;
@end

@implementation INatNetworkTaskDelegate

+ (instancetype)shared
{
  static INatNetworkTaskDelegate *shared;
  static dispatch_once_t once;
  dispatch_once( &once, ^{ shared = [INatNetworkTaskDelegate new]; } );
  return shared;
}

- (void)URLSession:(__unused NSURLSession *)session
                          task:(__unused NSURLSessionTask *)task
    didFinishCollectingMetrics:(NSURLSessionTaskMetrics *)metrics
{
  [[NSNotificationCenter defaultCenter] postNotificationName:INatNetworkTaskFinished
                                                      object:metrics
                                                    userInfo:@{ @"source": @"native" }];
}

@end

NS_ASSUME_NONNULL_END
