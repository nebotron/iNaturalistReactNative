// Sends the app log lines native code writes (MetricKit reports, CPU and heap
// profiles) in batches rather than a request each, as firebaseBatch.ts does for
// JS. They were 262 of 3,000 lines (Dec 23-25), and one MetricKit delivery
// alone is dozens. Native has its own because it logs before JS runs, and when
// JS is what crashed or hung.
//
// Each line is a file until it's sent, so one written just before iOS kills
// the app goes out with the next launch.
//
// Header-only and free of React Native, so ios/tests/AppLogBatchTest.m can
// compile and run it on a Mac.

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

// Sends one JSON object of lines by key, then calls back with whether the
// server has answered for them (and they needn't be sent again).
typedef void ( ^INatLogSender )( NSData *body, void ( ^done )( BOOL answered ) );

@interface INatAppLogBatch : NSObject
- (instancetype)initWithDirectory:(NSString *)directory
                            delay:(NSTimeInterval)delay
                           sender:(INatLogSender)sender;
// An urgent line goes at once, with whatever is waiting
- (void)add:(NSDictionary *)entry urgent:(BOOL)urgent;
- (void)flush;
@end

// Lines sent at once, and the most kept while they can't be sent
static const NSUInteger INatLogMaxBatch = 50;
static const NSUInteger INatLogMaxKept = 200;

@implementation INatAppLogBatch {
  NSString *_directory;
  NSTimeInterval _delay;
  INatLogSender _sender;
  // Everything below is touched only on this queue
  dispatch_queue_t _queue;
  BOOL _scheduled;
  BOOL _sending;
  // Asked to flush while a batch was on its way
  BOOL _flushAgain;
}

- (instancetype)initWithDirectory:(NSString *)directory
                            delay:(NSTimeInterval)delay
                           sender:(INatLogSender)sender
{
  if ( ( self = [super init] ) ) {
    _directory = [directory copy];
    _delay = delay;
    _sender = [sender copy];
    _queue = dispatch_queue_create( "org.inaturalist.applogbatch", DISPATCH_QUEUE_SERIAL );
    dispatch_async( _queue, ^{
      [[NSFileManager defaultManager] createDirectoryAtPath:self->_directory
                                withIntermediateDirectories:YES
                                                 attributes:nil
                                                      error:nil];
      // What the last launch didn't get out
      if ( [self waitingKeys].count > 0 ) [self schedule];
    } );
  }
  return self;
}

// A Firebase push ID, as in src/api/log/index.ts: a timestamp, so the log
// stays in order, then random characters.
+ (NSString *)pushId
{
  static NSString *const chars =
    @"-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz";
  uint64_t time = (uint64_t) ( [NSDate date].timeIntervalSince1970 * 1000 );
  unichar out[20];
  for ( int i = 7; i >= 0; i-- ) {
    out[i] = [chars characterAtIndex:time % 64];
    time /= 64;
  }
  for ( int i = 8; i < 20; i++ ) out[i] = [chars characterAtIndex:arc4random_uniform( 64 )];
  return [NSString stringWithCharacters:out length:20];
}

- (NSString *)pathForKey:(NSString *)key
{
  return [_directory stringByAppendingPathComponent:[key stringByAppendingString:@".json"]];
}

// Oldest first
- (NSArray<NSString *> *)waitingKeys
{
  NSMutableArray<NSString *> *keys = [NSMutableArray new];
  NSArray<NSString *> *files =
    [[NSFileManager defaultManager] contentsOfDirectoryAtPath:_directory error:nil] ?: @[];
  for ( NSString *file in files ) {
    if ( [file.pathExtension isEqualToString:@"json"] ) {
      [keys addObject:file.stringByDeletingPathExtension];
    }
  }
  // By code unit, the order Firebase keeps push IDs in
  [keys sortUsingComparator:^( NSString *a, NSString *b ) {
    return [a compare:b options:NSLiteralSearch];
  }];
  return keys;
}

- (void)remove:(NSArray<NSString *> *)keys
{
  for ( NSString *key in keys ) {
    [[NSFileManager defaultManager] removeItemAtPath:[self pathForKey:key] error:nil];
  }
}

- (void)add:(NSDictionary *)entry urgent:(BOOL)urgent
{
  if ( ![NSJSONSerialization isValidJSONObject:entry] ) return;
  NSString *key = [INatAppLogBatch pushId];
  NSData *json = [NSJSONSerialization dataWithJSONObject:entry options:0 error:nil];
  if ( !json ) return;
  dispatch_async( _queue, ^{
    [json writeToFile:[self pathForKey:key] atomically:YES];
    NSArray<NSString *> *waiting = [self waitingKeys];
    if ( waiting.count > INatLogMaxKept ) {
      [self remove:[waiting subarrayWithRange:NSMakeRange( 0, waiting.count - INatLogMaxKept )]];
    }
    if ( urgent || waiting.count >= INatLogMaxBatch ) [self send];
    else [self schedule];
  } );
}

- (void)flush
{
  dispatch_async( _queue, ^{ [self send]; } );
}

- (void)schedule
{
  if ( _scheduled ) return;
  _scheduled = YES;
  dispatch_after( dispatch_time( DISPATCH_TIME_NOW, (int64_t) ( _delay * NSEC_PER_SEC ) ), _queue, ^{
    self->_scheduled = NO;
    [self send];
  } );
}

- (void)send
{
  if ( _sending ) {
    _flushAgain = YES;
    return;
  }
  NSArray<NSString *> *waiting = [self waitingKeys];
  NSArray<NSString *> *keys =
    [waiting subarrayWithRange:NSMakeRange( 0, MIN( waiting.count, INatLogMaxBatch ) )];
  NSMutableDictionary *lines = [NSMutableDictionary new];
  for ( NSString *key in keys ) {
    NSData *json = [NSData dataWithContentsOfFile:[self pathForKey:key]];
    id line = json ? [NSJSONSerialization JSONObjectWithData:json options:0 error:nil] : nil;
    if ( line ) lines[key] = line;
    else [self remove:@[key]];
  }
  if ( lines.count == 0 ) return;
  NSData *body = [NSJSONSerialization dataWithJSONObject:lines options:0 error:nil];
  if ( !body ) return;
  _sending = YES;
  _flushAgain = NO;
  _sender( body, ^( BOOL answered ) {
    dispatch_async( self->_queue, ^{
      self->_sending = NO;
      // Left on disk otherwise, for the next batch or launch
      if ( !answered ) return;
      [self remove:lines.allKeys];
      if ( self->_flushAgain || waiting.count > keys.count ) [self send];
    } );
  } );
}

@end

NS_ASSUME_NONNULL_END
