// CPU use by thread over a stretch of time, for CpuProfiler.mm's cpu_profile
// log line. GCD's worker threads have no names, and one moves between queues, so
// sample often: the CPU a thread used since the last sample goes to the queue it
// is on now. Free of React Native so ios/tests/ThreadCpuTest.m can run it.

#import <Foundation/Foundation.h>
#import <mach/mach.h>
#import <pthread.h>

// A stretch of time with a gap in it, for js_cpu_summary: what each thread's CPU
// seconds would have been at the start, had it used none while the app was away.
// Each is thread id -> @[name, CPU seconds], `before` at the start, `left` when the
// app went away and `back` on its return. Without threads that ended since.
static inline NSDictionary<NSNumber *, NSArray *> *INatThreadTimesSkippingGap(
  NSDictionary<NSNumber *, NSArray *> *before, NSDictionary<NSNumber *, NSArray *> *left,
  NSDictionary<NSNumber *, NSArray *> *back )
{
  NSMutableDictionary<NSNumber *, NSArray *> *out = [NSMutableDictionary new];
  [back enumerateKeysAndObjectsUsingBlock:^( NSNumber *tid, NSArray *now, BOOL *stop ) {
    double away = [now[1] doubleValue] - [left[tid][1] doubleValue];
    out[tid] = @[now[0], @( [before[tid][1] doubleValue] + away )];
  }];
  return out;
}

// Copies memory of this process that may have been freed, which only fails
// where reading it directly would crash.
static inline BOOL INatCopyMemory( vm_address_t from, void *to, vm_size_t size )
{
  vm_size_t copied = 0;
  return from && vm_read_overwrite( mach_task_self(), from, size, (vm_address_t) to, &copied )
    == KERN_SUCCESS && copied == size;
}

// Labels can hold an address ("NSOperationQueue 0x1234 (QOS: UTILITY)"), which
// would split the same kind of queue into many
static inline NSString *INatQueueName( NSString *label )
{
  return [label stringByReplacingOccurrencesOfString:@" ?0x[0-9a-fA-F]+" withString:@""
                                             options:NSRegularExpressionSearch
                                               range:NSMakeRange( 0, label.length )];
}

// The label of the queue a thread is running, or nil. `qaddr` is
// thread_identifier_info's dispatch_qaddr: where the thread keeps a pointer to
// its current queue. The thread keeps running, so the queue can be freed at any
// point here; everything is copied out rather than read in place, except the
// label pointer, which only libdispatch knows where to find. That's read right
// after checking that the queue's memory is there.
static inline NSString *INatQueueLabel( uint64_t qaddr )
{
  void *queue = NULL;
  if ( !INatCopyMemory( (vm_address_t) qaddr, &queue, sizeof( queue ) ) || !queue ) return nil;
  char header[128];
  if ( !INatCopyMemory( (vm_address_t) queue, header, sizeof( header ) ) ) return nil;
  // Called with a plain pointer, so that ARC doesn't retain a queue that may be
  // on its way out
  const char *label = ( (const char *(*)( void * )) dispatch_queue_get_label )( queue );
  if ( !label ) return nil;
  char text[96] = { 0 };
  // A byte at a time: a short label can end where readable memory does
  for ( size_t i = 0; i < sizeof( text ) - 1; i++ ) {
    if ( !INatCopyMemory( (vm_address_t) ( label + i ), text + i, 1 ) ) return nil;
    if ( !text[i] ) break;
  }
  // nil if it isn't text, as when the queue's memory was reused
  NSString *name = text[0] ? [NSString stringWithUTF8String:text] : nil;
  return name ? INatQueueName( name ) : nil;
}

@interface INatThreadCpu : NSObject
- (instancetype)initWithMainThread:(pthread_t)mainThread;
// Not thread safe: call these from one queue
- (void)sample;
// Each name's share of a core over `seconds`, busiest first
- (NSString *)describeOver:(double)seconds;
@end

@implementation INatThreadCpu {
  pthread_t _mainThread;
  BOOL _started;
  // thread id -> CPU seconds at the last sample
  NSDictionary<NSNumber *, NSNumber *> *_last;
  NSMutableDictionary<NSString *, NSNumber *> *_seconds;
  NSMutableDictionary<NSString *, NSMutableSet<NSNumber *> *> *_threads;
}

- (instancetype)initWithMainThread:(pthread_t)mainThread
{
  if ( ( self = [super init] ) ) {
    _mainThread = mainThread;
    _last = @{};
    _seconds = [NSMutableDictionary new];
    _threads = [NSMutableDictionary new];
  }
  return self;
}

- (NSString *)nameOfThread:(thread_t)thread qaddr:(uint64_t)qaddr
{
  char name[96] = { 0 };
  pthread_t pthread = pthread_from_mach_thread_np( thread );
  if ( pthread ) pthread_getname_np( pthread, name, sizeof( name ) );
  NSString *threadName = name[0] ? [NSString stringWithUTF8String:name] : nil;
  if ( threadName ) return threadName;
  if ( pthread && pthread_equal( pthread, _mainThread ) ) return @"main";
  NSString *queue = INatQueueLabel( qaddr );
  // Neither: a library's own thread, or a worker between two queues
  return queue ? [@"queue " stringByAppendingString:queue] : @"(unnamed, no queue)";
}

- (void)sample
{
  thread_act_array_t threads;
  mach_msg_type_number_t count = 0;
  if ( task_threads( mach_task_self(), &threads, &count ) != KERN_SUCCESS ) return;
  NSMutableDictionary<NSNumber *, NSNumber *> *now = [NSMutableDictionary new];
  for ( mach_msg_type_number_t i = 0; i < count; i++ ) {
    thread_identifier_info_data_t ident;
    mach_msg_type_number_t identCount = THREAD_IDENTIFIER_INFO_COUNT;
    thread_basic_info_data_t basic;
    mach_msg_type_number_t basicCount = THREAD_BASIC_INFO_COUNT;
    if ( thread_info( threads[i], THREAD_IDENTIFIER_INFO, (thread_info_t) &ident,
                      &identCount ) == KERN_SUCCESS
         && thread_info( threads[i], THREAD_BASIC_INFO, (thread_info_t) &basic,
                         &basicCount ) == KERN_SUCCESS ) {
      double seconds = basic.user_time.seconds + basic.user_time.microseconds / 1e6
        + basic.system_time.seconds + basic.system_time.microseconds / 1e6;
      NSNumber *tid = @( ident.thread_id );
      now[tid] = @( seconds );
      // A thread that wasn't there last time started since, at zero
      double used = seconds - _last[tid].doubleValue;
      if ( _started && used > 0 ) {
        NSString *name = [self nameOfThread:threads[i] qaddr:ident.dispatch_qaddr];
        _seconds[name] = @( _seconds[name].doubleValue + used );
        if ( !_threads[name] ) _threads[name] = [NSMutableSet new];
        [_threads[name] addObject:tid];
      }
    }
    mach_port_deallocate( mach_task_self(), threads[i] );
  }
  vm_deallocate( mach_task_self(), (vm_address_t) threads, count * sizeof( thread_t ) );
  _last = now;
  _started = YES;
}

- (NSString *)describeOver:(double)seconds
{
  NSArray<NSString *> *names = [_seconds
    keysSortedByValueUsingComparator:^( NSNumber *a, NSNumber *b ) { return [b compare:a]; }];
  NSMutableString *out = [NSMutableString new];
  for ( NSUInteger i = 0; i < MIN( (NSUInteger) 16, names.count ); i++ ) {
    NSUInteger n = _threads[names[i]].count;
    [out appendFormat:@"%5.1f%%  %@%@\n", 100 * _seconds[names[i]].doubleValue / seconds, names[i],
      n > 1 ? [NSString stringWithFormat:@" (%lu threads)", (unsigned long) n] : @""];
  }
  return out;
}

@end
