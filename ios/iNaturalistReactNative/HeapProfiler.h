#import <Foundation/Foundation.h>

// Says what is holding memory, as flame-graph stacks in the app log, for the
// two heaps the app's memory problems live in:
//
// - "js_heap_profile": Hermes's sampling heap profiler. About once every
//   intervalBytes allocated, Hermes records the allocation's JS stack, and
//   forgets the sample when the object is collected. Stopping it reports the
//   sampled objects still alive, by the stack that allocated them. JS
//   (sharedHelpers/heapProfile.ts) runs it in windows: while it runs, Hermes
//   tracks every JS call, which costs CPU.
//
// - "native_heap_profile": a sampling malloc profiler. libmalloc's
//   malloc_logger hook sees every allocation and free; about one allocation
//   in sampleEvery (picked by address, so a free can tell without a lookup)
//   and every page-aligned allocation of a megabyte or more is recorded with
//   its native stack, and dropped again when freed. It reports the sampled
//   allocations still alive: by itself when the estimated live total has
//   climbed jumpMB above its low point since the last such report ("jump",
//   what was allocated since the low point), and when JS asks ("window", what
//   was allocated since the last window report; "all", everything live).
//
// Both report "folded" stacks, root first, one per line with the estimated
// live kilobytes last, which scripts/heap_profile.py names (JS positions
// through the build's source map, app frames through its symbol table) and
// draws as a flame graph.
//
// JS reaches both through global.__inatHeapProfiler, installed in the runtime
// by INatInstallHeapProfiler. Nothing runs until JS starts it.

typedef void ( ^INatHeapReport )( NSString *_Nonnull message, NSDictionary *_Nonnull fields );

// Where the reports go. Call once, before JS starts.
void INatSetHeapProfileReporter( INatHeapReport _Nonnull report );

#ifdef __cplusplus
namespace facebook {
namespace jsi {
class Runtime;
}
}

// Installs global.__inatHeapProfiler. On the JS thread, as the runtime starts.
void INatInstallHeapProfiler( facebook::jsi::Runtime &runtime );
#endif
