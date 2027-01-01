#import "CpuProfiler.h"
#import "PowerProfile.h"
#import "ThreadCpu.h"

#import <QuartzCore/QuartzCore.h>
#import <UIKit/UIKit.h>
#import <mach/mach.h>
#import <pthread.h>
#import <sys/resource.h>

#include <chrono>

#if __has_include(<hermes/hermes.h>)
#include <hermes/hermes.h>
#include <sstream>
#define INAT_HAS_HERMES_PROFILER 1
#endif

static const double kTickSec = 5;
static const int kWindowTicks = 6;          // 30 s
static const double kTriggerCores = 0.6;    // average share of one core over the window
static const double kBurstSec = 8;
static const double kBurstHz = 50;
static const double kCooldownSec = 10 * 60;
static const int kMaxBursts = 4;
// How often a burst looks at which queue each worker thread is on
static const double kThreadSampleSec = 0.1;
// Always on while the app is in front, at a rate whose cost is a few thread
// wakeups a second. Off in the background, where those wakeups would be most
// of what the app does; a burst still covers high CPU there.
static const double kContinuousHz = 5;
static const int kCollectTicks = 12;        // fold samples in every minute
static const int kSummaryTicks = 180;       // report every 15 minutes in front
// A summary with less JS than this (30 s busy at 5 Hz) says little
static const NSInteger kMinSummaryJsSamples = 150;

static dispatch_queue_t cpQueue;
static dispatch_source_t cpTimer;
static INatCpuReport cpReport;
static pthread_t cpMainThread;
static double cpLastCpu;
static double cpWindow[kWindowTicks];
static int cpTicks;
static BOOL cpBursting;
static int cpBursts;
static double cpLastBurstAt = -1;
static BOOL cpActive;
static double cpSamplingHz;

static double processCpuSeconds( void )
{
  struct rusage usage;
  if ( getrusage( RUSAGE_SELF, &usage ) != 0 ) return 0;
  return usage.ru_utime.tv_sec + usage.ru_utime.tv_usec / 1e6
    + usage.ru_stime.tv_sec + usage.ru_stime.tv_usec / 1e6;
}

// thread id -> @[name, cpu seconds]
static NSDictionary<NSNumber *, NSArray *> *threadTimes( void )
{
  NSMutableDictionary *out = [NSMutableDictionary new];
  thread_act_array_t threads;
  mach_msg_type_number_t count = 0;
  if ( task_threads( mach_task_self(), &threads, &count ) != KERN_SUCCESS ) return out;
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
      char name[96] = { 0 };
      pthread_t pthread = pthread_from_mach_thread_np( threads[i] );
      if ( pthread ) pthread_getname_np( pthread, name, sizeof( name ) );
      NSString *label = name[0]
        ? @( name )
        : ( pthread && pthread_equal( pthread, cpMainThread ) ? @"main" : @"(unnamed)" );
      out[@( ident.thread_id )] = @[label, @( seconds )];
    }
    mach_port_deallocate( mach_task_self(), threads[i] );
  }
  vm_deallocate( mach_task_self(), (vm_address_t) threads, count * sizeof( thread_t ) );
  return out;
}

// Each thread's share of a core between two snapshots, busiest first, with
// the unnamed worker threads (GCD's) added up into one line.
static NSString *describeThreads( NSDictionary<NSNumber *, NSArray *> *before,
                                  NSDictionary<NSNumber *, NSArray *> *after, double elapsed )
{
  NSMutableDictionary<NSString *, NSNumber *> *byName = [NSMutableDictionary new];
  NSMutableDictionary<NSString *, NSNumber *> *threadsByName = [NSMutableDictionary new];
  [after enumerateKeysAndObjectsUsingBlock:^( NSNumber *tid, NSArray *now, BOOL *stop ) {
    double delta = [now[1] doubleValue] - [before[tid][1] doubleValue];
    if ( delta <= 0 ) return;
    NSString *name = now[0];
    byName[name] = @( byName[name].doubleValue + delta );
    threadsByName[name] = @( threadsByName[name].integerValue + 1 );
  }];
  NSArray *names = [byName keysSortedByValueUsingComparator:^( NSNumber *a, NSNumber *b ) {
    return [b compare:a];
  }];
  NSMutableString *out = [NSMutableString new];
  for ( NSUInteger i = 0; i < MIN( (NSUInteger) 12, names.count ); i++ ) {
    NSInteger n = threadsByName[names[i]].integerValue;
    [out appendFormat:@"%5.1f%%  %@%@\n", 100 * byName[names[i]].doubleValue / elapsed, names[i],
      n > 1 ? [NSString stringWithFormat:@" (%ld threads)", (long) n] : @""];
  }
  return out;
}

static void addCount( NSMutableDictionary<NSString *, NSNumber *> *counts, NSString *key,
                      NSInteger n )
{
  counts[key] = @( counts[key].integerValue + n );
}

static NSArray *sortedKeys( NSDictionary<NSString *, NSNumber *> *counts )
{
  return [counts keysSortedByValueUsingComparator:^( NSNumber *a, NSNumber *b ) {
    return [b compare:a];
  }];
}

// JS samples added up over any number of dumps
@interface INatJsSamples : NSObject
@property ( nonatomic ) NSMutableDictionary<NSString *, NSNumber *> *selfCounts;
@property ( nonatomic ) NSMutableDictionary<NSString *, NSNumber *> *totalCounts;
// keyed by the stack as reported, leaf first
@property ( nonatomic ) NSMutableDictionary<NSString *, NSNumber *> *stackCounts;
// Garbage collection samples, keyed by the JS functions that were running
// when it started: "caller < its caller"
@property ( nonatomic ) NSMutableDictionary<NSString *, NSNumber *> *gcCallerCounts;
// The same samples keyed by the JS stack under the collection, leaf first.
// The callers above were mostly library code (NativeWind's style interop,
// worklets' serialization: 70% of all JS samples were young-generation GC,
// builds 1130-1203) and the heaviest stacks stop before the app component
// that rendered or captured them, so these go deep enough to reach it.
@property ( nonatomic ) NSMutableDictionary<NSString *, NSNumber *> *gcStackCounts;
@property ( nonatomic ) NSInteger gcSamples;
@property ( nonatomic ) NSInteger total;
@property ( nonatomic ) NSInteger inJs;
@end

@implementation INatJsSamples
- ( instancetype )init
{
  if ( ( self = [super init] ) ) {
    _selfCounts = [NSMutableDictionary new];
    _totalCounts = [NSMutableDictionary new];
    _stackCounts = [NSMutableDictionary new];
    _gcCallerCounts = [NSMutableDictionary new];
    _gcStackCounts = [NSMutableDictionary new];
  }
  return self;
}
@end

static INatJsSamples *cpPeriod;
static NSDictionary *cpPeriodThreads;
static double cpPeriodCpu;
static double cpPeriodStartedAt;
static int cpPeriodTicks;
static NSMutableDictionary<NSString *, NSNumber *> *cpPeriodScreens;
// How many visits to the app the period covers, and where its clocks stood when
// the last one ended
static int cpPeriodVisits;
static NSDictionary *cpPausedThreads;
static double cpPausedCpu;
static double cpPausedAt;

// Slow screen transitions and slow UI work, timed in JS (uiDelayTracker.ts),
// with the JS samples taken during each. The continuous profile folds its
// samples into one count a minute, so without this a 2 s wait between a tap
// and the next screen (Explore -> AdvancedSearch, My Observations ->
// PhotoLibrary, builds 1130-1203) can't be told apart from the rest of the
// minute. Reported as "perf_transition_js" alongside "js_cpu_summary".
static const double kRecentSec = 90;
static const NSUInteger kMaxPendingSpans = 20;
static const NSUInteger kMaxSpanLabels = 30;
// @[ts µs, path, stack text or NSNull, GC stack or NSNull, weight], oldest first
static NSMutableArray<NSArray *> *cpRecent;
// @[label, start µs, end µs], waiting for their samples to be collected
static NSMutableArray<NSArray *> *cpPendingSpans;
static NSMutableDictionary<NSString *, INatJsSamples *> *cpSpanSamples;
static NSMutableDictionary<NSString *, NSNumber *> *cpSpanCounts;
static NSMutableDictionary<NSString *, NSNumber *> *cpSpanMs;
// Spans no sample fell in: few means the clocks agree
static NSInteger cpEmptySpans;
static NSInteger cpDroppedSpans;

static double steadyNowUs( void )
{
  return (double) std::chrono::duration_cast<std::chrono::microseconds>(
    std::chrono::steady_clock::now().time_since_epoch() ).count();
}

static void appendCounts( NSMutableString *out, NSString *title, NSDictionary *counts,
                          NSInteger total, NSUInteger limit )
{
  NSArray *keys = sortedKeys( counts );
  [out appendFormat:@"%@:\n", title];
  for ( NSUInteger i = 0; i < MIN( limit, keys.count ); i++ ) {
    NSInteger n = [counts[keys[i]] integerValue];
    [out appendFormat:@"  %5ld %4.1f%%  %@\n", (long) n, total ? 100.0 * n / total : 0.0, keys[i]];
  }
}

static NSDictionary *describeSamples( INatJsSamples *samples )
{
  NSMutableString *out = [NSMutableString new];
  appendCounts( out, @"JS top self", samples.selfCounts, samples.inJs, 30 );
  appendCounts( out, @"JS top inclusive", samples.totalCounts, samples.inJs, 30 );
  // Young-generation GC was 26-73% of JS samples in crop and Group Photos
  // windows (builds 1128-1129), and the heaviest stacks name the caller of
  // only a fraction of it. This names what allocated.
  if ( samples.gcSamples > 0 ) {
    appendCounts( out, @"JS GC by caller", samples.gcCallerCounts, samples.inJs, 15 );
  }
  NSArray *stacks = sortedKeys( samples.stackCounts );
  [out appendString:@"JS heaviest stacks (leaf first):\n"];
  for ( NSUInteger i = 0; i < MIN( (NSUInteger) 10, stacks.count ); i++ ) {
    NSInteger n = samples.stackCounts[stacks[i]].integerValue;
    [out appendFormat:@"  [%ld samples, %.1f%%]\n%@", (long) n,
      samples.inJs ? 100.0 * n / samples.inJs : 0.0, stacks[i]];
  }
  if ( samples.gcSamples > 0 ) {
    // symbolicate.py --js adds these up by the first app frame in each
    NSArray *gcStacks = sortedKeys( samples.gcStackCounts );
    [out appendString:@"JS GC stacks (leaf first, JS frames only):\n"];
    for ( NSUInteger i = 0; i < MIN( (NSUInteger) 8, gcStacks.count ); i++ ) {
      NSInteger n = samples.gcStackCounts[gcStacks[i]].integerValue;
      [out appendFormat:@"  [%ld samples, %.1f%%]\n%@", (long) n,
        samples.inJs ? 100.0 * n / samples.inJs : 0.0, gcStacks[i]];
    }
  }
  if ( out.length > 40000 ) [out setString:[out substringToIndex:40000]];
  return @{
    @"samples": @( samples.total ),
    // Samples that found the JS thread running JavaScript; the rest were
    // outside it (native work, or idle)
    @"jsSamples": @( samples.inJs ),
    @"profile": out,
  };
}

// Counts one sample into `samples`. `path` is root first, as @[function,
// positioned name] pairs, empty when the JS thread wasn't running JavaScript;
// `text` is its stack as reported, `gcStack` the JS stack under a collection.
static void addPathSample( INatJsSamples *samples, NSArray *path, NSString *text,
                           NSString *gcStack, NSInteger weight )
{
  samples.total += weight;
  if ( path.count == 0 ) return;
  samples.inJs += weight;
  NSString *leaf = [path.lastObject firstObject];
  addCount( samples.selfCounts, leaf, weight );
  if ( [leaf hasPrefix:@"[GC "] ) {
    // The nearest two JavaScript functions under the collection, skipping
    // native and host functions ("[Native] arrayFrom")
    NSMutableArray<NSString *> *callers = [NSMutableArray new];
    for ( NSInteger j = (NSInteger) path.count - 2; j >= 0 && callers.count < 2; j-- ) {
      NSString *name = path[j][0];
      if ( ![name hasPrefix:@"["] ) [callers addObject:name];
    }
    samples.gcSamples += weight;
    addCount( samples.gcCallerCounts,
      callers.count ? [callers componentsJoinedByString:@" < "] : @"(no JS caller)", weight );
    if ( gcStack ) addCount( samples.gcStackCounts, gcStack, weight );
  }
  NSMutableSet *seen = [NSMutableSet new];
  for ( NSArray *frame in path ) {
    if ( [seen containsObject:frame[0]] ) continue;
    [seen addObject:frame[0]];
    addCount( samples.totalCounts, frame[0], weight );
  }
  if ( text ) addCount( samples.stackCounts, text, weight );
}

#ifdef INAT_HAS_HERMES_PROFILER
static facebook::hermes::IHermesRootAPI *hermesRoot( void )
{
  return facebook::jsi::castInterface<facebook::hermes::IHermesRootAPI>(
    facebook::hermes::makeHermesRootAPI() );
}

// "fn(/long/path/main.jsbundle:12:34)" -> "fn(main.jsbundle:12:34)"
static NSString *shortFrameName( NSString *name )
{
  NSRange open = [name rangeOfString:@"(" options:NSBackwardsSearch];
  if ( open.location == NSNotFound ) return name;
  NSRange slash = [name rangeOfString:@"/" options:NSBackwardsSearch];
  if ( slash.location == NSNotFound || slash.location < open.location ) return name;
  return [[name substringToIndex:open.location + 1]
    stringByAppendingString:[name substringFromIndex:slash.location + 1]];
}

// The function a frame is in, without the position it was sampled at, so a
// function's samples add up across its lines: "fn (line:col of fn's start)"
static NSString *functionName( NSDictionary *frame )
{
  NSString *name = [frame[@"name"] description] ?: @"?";
  if ( ![frame[@"category"] isEqual:@"JavaScript"] ) return name;
  NSRange open = [name rangeOfString:@"(" options:NSBackwardsSearch];
  NSString *base = open.location == NSNotFound ? name : [name substringToIndex:open.location];
  if ( base.length == 0 ) base = @"(anonymous)";
  if ( frame[@"funcLine"] ) {
    return [NSString stringWithFormat:@"%@ (%@:%@)", base, frame[@"funcLine"], frame[@"funcColumn"]];
  }
  if ( frame[@"funcVirtAddr"] ) return [NSString stringWithFormat:@"%@ @%@", base, frame[@"funcVirtAddr"]];
  return base;
}

// The stack as it's reported: leaf first, positioned names, the middle of a
// deep one elided
static NSString *stackText( NSArray *path )
{
  NSArray *leafFirst = path.reverseObjectEnumerator.allObjects;
  const NSUInteger leafKept = 20, rootKept = 8;
  NSMutableString *out = [NSMutableString new];
  for ( NSUInteger j = 0; j < leafFirst.count; j++ ) {
    if ( leafFirst.count > leafKept + rootKept && j == leafKept ) {
      [out appendFormat:@"    ... %lu frames ...\n",
        (unsigned long) ( leafFirst.count - leafKept - rootKept )];
      j = leafFirst.count - rootKept;
    }
    [out appendFormat:@"    %@\n", leafFirst[j][1]];
  }
  return out;
}

// Adds Hermes's Chrome trace to `samples`: samples point at a stack frame
// id, and each frame at its parent, up to "[root]". Every sample also goes
// into cpRecent, with its time, for the slow spans below.
static void addTrace( const std::string &json, INatJsSamples *samples )
{
  NSData *data = [NSData dataWithBytesNoCopy:(void *) json.data() length:json.size()
                                freeWhenDone:NO];
  NSDictionary *trace = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
  if ( ![trace isKindOfClass:[NSDictionary class]] ) return;
  NSDictionary *frames = trace[@"stackFrames"];
  NSMutableDictionary<NSString *, NSArray *> *pathCache = [NSMutableDictionary new];
  NSMutableDictionary<NSString *, NSString *> *textCache = [NSMutableDictionary new];
  NSMutableDictionary<NSString *, NSString *> *gcStackCache = [NSMutableDictionary new];
  // Root first, [root] left out; frames as @[function, positioned name]
  NSArray *( ^pathOf )( NSString * ) = ^NSArray *( NSString *sf ) {
    NSArray *cached = pathCache[sf];
    if ( cached ) return cached;
    NSMutableArray *path = [NSMutableArray new];
    NSString *frameId = sf;
    for ( int guard = 0; frameId && guard < 4096; guard++ ) {
      NSDictionary *frame = frames[frameId];
      if ( ![frame isKindOfClass:[NSDictionary class]] || [frame[@"category"] isEqual:@"root"] ) break;
      [path insertObject:@[functionName( frame ), shortFrameName( [frame[@"name"] description] ?: @"?" )]
                 atIndex:0];
      id parent = frame[@"parent"];
      frameId = parent ? [NSString stringWithFormat:@"%lld", [parent longLongValue]] : nil;
    }
    pathCache[sf] = path;
    return path;
  };
  for ( NSDictionary *sample in trace[@"samples"] ) {
    if ( ![sample isKindOfClass:[NSDictionary class]] ) continue;
    NSString *sf = [sample[@"sf"] description];
    NSInteger weight = MAX( 1, [sample[@"weight"] integerValue] );
    NSArray *path = sf ? pathOf( sf ) : @[];
    NSString *text = nil;
    NSString *gcStack = nil;
    if ( path.count > 0 ) {
      text = textCache[sf];
      if ( !text ) {
        text = stackText( path );
        textCache[sf] = text;
      }
      if ( [[path.lastObject firstObject] hasPrefix:@"[GC "] ) {
        gcStack = gcStackCache[sf];
        if ( !gcStack ) {
          NSMutableString *gcText = [NSMutableString new];
          NSUInteger kept = 0;
          for ( NSInteger j = (NSInteger) path.count - 2; j >= 0 && kept < 40; j-- ) {
            if ( [path[j][0] hasPrefix:@"["] ) continue;
            [gcText appendFormat:@"    %@\n", path[j][1]];
            kept++;
          }
          gcStack = kept ? gcText : @"    (no JS caller)\n";
          gcStackCache[sf] = gcStack;
        }
      }
    }
    addPathSample( samples, path, text, gcStack, weight );
    // Hermes stamps samples with steady_clock, in microseconds
    id ts = sample[@"ts"];
    if ( ts ) {
      [cpRecent addObject:@[@( [ts doubleValue] ), path, text ?: [NSNull null],
                            gcStack ?: [NSNull null], @( weight )]];
    }
  }
  // Long enough to cover a transition, and the minute between collections
  double keepFrom = steadyNowUs() - kRecentSec * 1e6;
  NSUInteger drop = 0;
  while ( drop < cpRecent.count && [cpRecent[drop][0] doubleValue] < keepFrom ) drop++;
  if ( drop ) [cpRecent removeObjectsInRange:NSMakeRange( 0, drop )];
}
#endif

// Adds the recent samples that fall in each pending span to its label's
// counts. Every sample up to now has been collected when this runs.
static void resolveSpans( void )
{
  for ( NSArray *span in cpPendingSpans ) {
    NSString *label = span[0];
    double start = [span[1] doubleValue], end = [span[2] doubleValue];
    INatJsSamples *target = cpSpanSamples[label];
    if ( !target ) {
      if ( cpSpanSamples.count >= kMaxSpanLabels ) {
        cpDroppedSpans++;
        continue;
      }
      target = [INatJsSamples new];
      cpSpanSamples[label] = target;
    }
    NSInteger before = target.total;
    for ( NSArray *entry in cpRecent ) {
      double ts = [entry[0] doubleValue];
      if ( ts < start || ts > end ) continue;
      addPathSample( target, entry[1],
        entry[2] == [NSNull null] ? nil : entry[2],
        entry[3] == [NSNull null] ? nil : entry[3],
        [entry[4] integerValue] );
    }
    if ( target.total == before ) cpEmptySpans++;
    addCount( cpSpanCounts, label, 1 );
    addCount( cpSpanMs, label, (NSInteger) round( ( end - start ) / 1000 ) );
  }
  [cpPendingSpans removeAllObjects];
}

// Moves what Hermes has sampled since the last call into `samples`. These
// throw if Hermes was built without its sampling profiler.
static void collectSamples( INatJsSamples *samples )
{
#ifdef INAT_HAS_HERMES_PROFILER
  auto *api = hermesRoot();
  if ( api && cpSamplingHz > 0 ) {
    try {
      std::stringstream stream;
      api->dumpSampledTraceToStream( stream );
      addTrace( stream.str(), samples );
    } catch ( ... ) {
    }
  }
#endif
  resolveSpans();
}

// The slow spans since the last report, each label's samples described
// briefly, the labels that waited longest first
static void reportSpans( void )
{
  if ( cpSpanCounts.count == 0 ) return;
  NSMutableString *out = [NSMutableString new];
  NSMutableString *summary = [NSMutableString new];
  NSArray *labels = sortedKeys( cpSpanMs );
  for ( NSUInteger i = 0; i < labels.count; i++ ) {
    NSString *label = labels[i];
    INatJsSamples *samples = cpSpanSamples[label];
    [summary appendFormat:@"%@: %@ spans, %@ ms, %ld/%ld samples in JS\n", label,
      cpSpanCounts[label], cpSpanMs[label], (long) samples.inJs, (long) samples.total];
    if ( i >= 6 || samples.inJs == 0 ) continue;
    [out appendFormat:@"== %@\n", label];
    appendCounts( out, @"JS top self", samples.selfCounts, samples.inJs, 8 );
    appendCounts( out, @"JS top inclusive", samples.totalCounts, samples.inJs, 15 );
    NSArray *stacks = sortedKeys( samples.stackCounts );
    [out appendString:@"JS heaviest stacks (leaf first):\n"];
    for ( NSUInteger j = 0; j < MIN( (NSUInteger) 3, stacks.count ); j++ ) {
      NSInteger n = samples.stackCounts[stacks[j]].integerValue;
      [out appendFormat:@"  [%ld samples, %.1f%%]\n%@", (long) n,
        100.0 * n / samples.inJs, stacks[j]];
    }
  }
  if ( out.length > 40000 ) [out setString:[out substringToIndex:40000]];
  cpReport( @"perf_transition_js", @{
    @"spans": summary,
    @"profile": out,
    @"sampleHz": @( kContinuousHz ),
    @"emptySpans": @( cpEmptySpans ),
    @"droppedSpans": @( cpDroppedSpans ),
    // How old the newest kept sample is. Seconds at most while sampling; a
    // huge value would mean Hermes's timestamps aren't on steady_clock.
    @"newestSampleAgeMs": cpRecent.count
      ? @( round( ( steadyNowUs() - [cpRecent.lastObject[0] doubleValue] ) / 1000 ) )
      : @( -1 ),
  } );
  [cpSpanSamples removeAllObjects];
  [cpSpanCounts removeAllObjects];
  [cpSpanMs removeAllObjects];
  cpEmptySpans = 0;
  cpDroppedSpans = 0;
}

static void setSampling( double hz )
{
  if ( hz == cpSamplingHz ) return;
#ifdef INAT_HAS_HERMES_PROFILER
  auto *api = hermesRoot();
  if ( !api ) return;
  try {
    // Enabling while already enabled is ignored, so a rate change restarts it
    if ( cpSamplingHz > 0 ) api->disableSamplingProfiler();
    cpSamplingHz = 0;
    if ( hz > 0 ) {
      api->enableSamplingProfiler( hz );
      cpSamplingHz = hz;
    }
  } catch ( ... ) {
    cpSamplingHz = 0;
  }
#endif
}

static void startPeriod( void )
{
  cpPeriod = [INatJsSamples new];
  cpPeriodThreads = threadTimes();
  cpPeriodCpu = processCpuSeconds();
  cpPeriodStartedAt = CACurrentMediaTime();
  cpPeriodTicks = 0;
  cpPeriodScreens = [NSMutableDictionary new];
  cpPeriodVisits = cpActive ? 1 : 0;
}

static void pausePeriod( void )
{
  cpPausedThreads = threadTimes();
  cpPausedCpu = processCpuSeconds();
  cpPausedAt = CACurrentMediaTime();
}

// Carries on as if no time had passed, and nothing had run, while the app was away
static void resumePeriod( void )
{
  cpPeriodThreads = INatThreadTimesSkippingGap( cpPeriodThreads, cpPausedThreads, threadTimes() );
  cpPeriodCpu += processCpuSeconds() - cpPausedCpu;
  cpPeriodStartedAt += CACurrentMediaTime() - cpPausedAt;
  cpPeriodVisits++;
}

// What the JS thread spent the last stretch in front on, if it was busy enough to
// say. If not, the stretch goes on, over as many visits to the app as it takes:
// most are too short on their own, so this went unreported from Dec 30.
static void reportPeriod( void )
{
  if ( !cpPeriod ) return;
  if ( cpPeriod.inJs >= kMinSummaryJsSamples ) {
    double elapsed = MAX( 0.001, CACurrentMediaTime() - cpPeriodStartedAt );
    NSMutableDictionary *fields = [describeSamples( cpPeriod ) mutableCopy];
    fields[@"periodSec"] = @( round( elapsed ) );
    fields[@"sampleHz"] = @( kContinuousHz );
    fields[@"cpuPct"] = @( round( 100 * ( processCpuSeconds() - cpPeriodCpu ) / elapsed ) );
    // Share of samples that found JavaScript running
    fields[@"jsBusyPct"] = @( cpPeriod.total ? round( 100.0 * cpPeriod.inJs / cpPeriod.total ) : 0 );
    fields[@"threads"] = describeThreads( cpPeriodThreads, threadTimes(), elapsed );
    NSMutableString *screens = [NSMutableString new];
    for ( NSString *screen in sortedKeys( cpPeriodScreens ) ) {
      [screens appendFormat:@"%@: %lds\n", screen,
        (long) ( cpPeriodScreens[screen].integerValue * kTickSec )];
    }
    fields[@"screens"] = screens;
    fields[@"visits"] = @( cpPeriodVisits );
    cpReport( @"js_cpu_summary", fields );
    startPeriod();
  } else {
    cpPeriodTicks = 0;
  }
  reportSpans();
}

static void finishBurst( INatThreadCpu *threads, double cpuBefore, double startedAt,
                         double windowCpuPct )
{
  INatJsSamples *burst = [INatJsSamples new];
  collectSamples( burst );
  NSMutableDictionary *fields = [describeSamples( burst ) mutableCopy];
#ifndef INAT_HAS_HERMES_PROFILER
  fields[@"profileError"] = @"built without the Hermes profiler";
#endif
  double elapsed = MAX( 0.001, CACurrentMediaTime() - startedAt );
  fields[@"windowCpuPct"] = @( round( windowCpuPct ) );
  fields[@"profileCpuPct"] = @( round( 100 * ( processCpuSeconds() - cpuBefore ) / elapsed ) );
  fields[@"profileSec"] = @( round( elapsed * 10 ) / 10 );
  fields[@"sampleHz"] = @( kBurstHz );
  [threads sample];
  fields[@"threads"] = [threads describeOver:elapsed];
  fields[@"screen"] = INatPowerCurrentScreen() ?: @"";
  cpReport( @"cpu_profile", fields );
  setSampling( cpActive ? kContinuousHz : 0 );
  cpBursting = NO;
  cpBursts++;
  cpLastBurstAt = CACurrentMediaTime();
  cpTicks = 0;
}

static void startBurst( double windowCpuPct )
{
  cpBursting = YES;
  // Keep what the continuous profile has so far, then sample faster
  if ( cpPeriod ) collectSamples( cpPeriod );
  INatThreadCpu *threads = [[INatThreadCpu alloc] initWithMainThread:cpMainThread];
  [threads sample];
  dispatch_source_t sampler = dispatch_source_create( DISPATCH_SOURCE_TYPE_TIMER, 0, 0, cpQueue );
  dispatch_source_set_timer( sampler,
    dispatch_time( DISPATCH_TIME_NOW, (int64_t) ( kThreadSampleSec * NSEC_PER_SEC ) ),
    (uint64_t) ( kThreadSampleSec * NSEC_PER_SEC ), (uint64_t) ( NSEC_PER_SEC / 100 ) );
  dispatch_source_set_event_handler( sampler, ^{
    @autoreleasepool { [threads sample]; }
  } );
  dispatch_resume( sampler );
  double cpuBefore = processCpuSeconds();
  double startedAt = CACurrentMediaTime();
  setSampling( kBurstHz );
  dispatch_after( dispatch_time( DISPATCH_TIME_NOW, (int64_t) ( kBurstSec * NSEC_PER_SEC ) ),
                  cpQueue, ^{
    dispatch_source_cancel( sampler );
    finishBurst( threads, cpuBefore, startedAt, windowCpuPct );
  } );
}

static void tick( void )
{
  double now = processCpuSeconds();
  cpWindow[cpTicks % kWindowTicks] = now - cpLastCpu;
  cpLastCpu = now;
  cpTicks++;
  if ( cpActive && !cpBursting ) {
    cpPeriodTicks++;
    NSString *screen = INatPowerCurrentScreen();
    if ( screen ) addCount( cpPeriodScreens, screen, 1 );
    if ( cpPeriodTicks % kCollectTicks == 0 ) collectSamples( cpPeriod );
    if ( cpPeriodTicks >= kSummaryTicks ) reportPeriod();
  }
  if ( cpBursting || cpBursts >= kMaxBursts || cpTicks < kWindowTicks ) return;
  if ( cpLastBurstAt >= 0 && CACurrentMediaTime() - cpLastBurstAt < kCooldownSec ) return;
  double busy = 0;
  for ( int i = 0; i < kWindowTicks; i++ ) busy += cpWindow[i];
  double windowSec = kTickSec * kWindowTicks;
  if ( busy < kTriggerCores * windowSec ) return;
  startBurst( 100 * busy / windowSec );
}

static void appBecameActive( void )
{
  if ( cpActive ) return;
  cpActive = YES;
  if ( cpPeriod ) resumePeriod();
  else startPeriod();
  if ( !cpBursting ) setSampling( kContinuousHz );
}

static void appLeftForeground( void )
{
  if ( !cpActive ) return;
  cpActive = NO;
  // A burst turns sampling off when it ends
  if ( !cpBursting ) {
    collectSamples( cpPeriod );
    setSampling( 0 );
    reportPeriod();
  }
  pausePeriod();
}

void INatStartCpuWatchdog( INatCpuReport report )
{
#if DEBUG
  return;
#else
  if ( cpTimer ) return;
  cpReport = [report copy];
  cpMainThread = pthread_self();
  cpQueue = dispatch_queue_create( "org.inaturalist.cpuwatchdog", DISPATCH_QUEUE_SERIAL );
  cpRecent = [NSMutableArray new];
  cpPendingSpans = [NSMutableArray new];
  cpSpanSamples = [NSMutableDictionary new];
  cpSpanCounts = [NSMutableDictionary new];
  cpSpanMs = [NSMutableDictionary new];
  cpLastCpu = processCpuSeconds();
  cpTimer = dispatch_source_create( DISPATCH_SOURCE_TYPE_TIMER, 0, 0, cpQueue );
  // Generous leeway: the watchdog shouldn't be what keeps the CPU awake
  dispatch_source_set_timer( cpTimer,
    dispatch_time( DISPATCH_TIME_NOW, (int64_t) ( kTickSec * NSEC_PER_SEC ) ),
    (uint64_t) ( kTickSec * NSEC_PER_SEC ), (uint64_t) ( NSEC_PER_SEC ) );
  dispatch_source_set_event_handler( cpTimer, ^{ tick(); } );
  dispatch_resume( cpTimer );
  NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
  [center addObserverForName:UIApplicationDidBecomeActiveNotification object:nil
                       queue:nil usingBlock:^( NSNotification *note ) {
    dispatch_async( cpQueue, ^{ appBecameActive(); } );
  }];
  [center addObserverForName:UIApplicationDidEnterBackgroundNotification object:nil
                       queue:nil usingBlock:^( NSNotification *note ) {
    dispatch_async( cpQueue, ^{ appLeftForeground(); } );
  }];
#endif
}

void INatCpuMarkSlowSpan( NSString *label, double ms )
{
#if !DEBUG
  if ( !cpQueue || !label.length || !( ms > 0 ) ) return;
  // The span ends now: JS reports it as soon as the wait is over
  double end = steadyNowUs();
  double start = end - ms * 1000;
  NSString *copied = [label copy];
  dispatch_async( cpQueue, ^{
    if ( cpPendingSpans.count >= kMaxPendingSpans ) {
      cpDroppedSpans++;
      return;
    }
    [cpPendingSpans addObject:@[copied, @( start ), @( end )]];
    // A burst collects its own samples when it ends, and resolves the span
    // then; collecting here would take them from it
    if ( !cpBursting ) collectSamples( cpPeriod );
  } );
#endif
}
