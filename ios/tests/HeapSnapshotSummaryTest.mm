// Tests for ios/iNaturalistReactNative/HeapSnapshotSummary.h, which sums up a
// JS heap snapshot as Hermes streams it, for js_heap_census. Runs on a Mac
// without building the app: ios/tests/run.sh compiles it with clang and
// AddressSanitizer, and .github/workflows/native-tests-ios.yml runs it on
// every push that touches ios/.
//
// The snapshot arrives in whatever pieces Hermes's stream writes, so each case
// is fed whole and one byte at a time, which must agree.

#import <Foundation/Foundation.h>
#include <string>
#include "HeapSnapshotSummary.h"

static int failures = 0;

#define CHECK( cond, ... ) do { \
  if ( !( cond ) ) { \
    failures++; \
    fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
    fprintf( stderr, __VA_ARGS__ ); \
    fprintf( stderr, "\n" ); \
  } \
} while ( 0 )

// Three node fields per node: type, name, self_size (and edge_count) as Hermes
// lays them out, with strings last
static const char *kSnapshot = R"({"snapshot":{"meta":{
  "node_fields":["type","name","id","self_size","edge_count"],
  "node_types":[["hidden","object","string","closure"],"string","number","number","number"],
  "edge_fields":["type","name_or_index","to_node"]},
  "node_count":6,"edge_count":0},
"nodes":[1,1,1,100,2, 1,1,3,100,2, 1,2,5,40,7, 2,3,7,10,0, 2,4,9,30,0, 3,5,11,8,1],
"edges":[],"trace_function_infos":[],"trace_tree":[],"samples":[],"locations":[],
"strings":["","Leaky","WeakMap","a \"quoted\" \\ string","café","render"]})";

static inat::HeapSnapshotSummary summarize( const std::string &json, size_t chunk )
{
  inat::HeapSnapshotSummarizer summarizer( 10 );
  for ( size_t i = 0; i < json.size(); i += chunk ) {
    summarizer.feed( json.data() + i, std::min( chunk, json.size() - i ) );
  }
  return summarizer.finish();
}

static const inat::HeapSnapshotGroup *find( const inat::HeapSnapshotSummary &summary,
                                            const std::string &type, const std::string &name )
{
  for ( const auto &group : summary.top ) {
    if ( group.type == type && group.name == name ) return &group;
  }
  return nullptr;
}

static void testGroupsByTypeAndName( size_t chunk )
{
  inat::HeapSnapshotSummary summary = summarize( kSnapshot, chunk );
  CHECK( summary.ok, "not ok, chunk %zu", chunk );
  CHECK( summary.nodes == 6, "%llu nodes", (unsigned long long)summary.nodes );
  CHECK( summary.selfSize == 288, "%llu bytes", (unsigned long long)summary.selfSize );
  const inat::HeapSnapshotGroup *leaky = find( summary, "object", "Leaky" );
  CHECK( leaky && leaky->count == 2 && leaky->selfSize == 200 && leaky->edges == 4,
         "Leaky group wrong, chunk %zu", chunk );
  const inat::HeapSnapshotGroup *weakMap = find( summary, "object", "WeakMap" );
  CHECK( weakMap && weakMap->count == 1 && weakMap->edges == 7, "WeakMap group wrong" );
  // Strings are grouped by type, not by their contents
  const inat::HeapSnapshotGroup *strings = find( summary, "string", "" );
  CHECK( strings && strings->count == 2 && strings->selfSize == 40, "string group wrong" );
  CHECK( find( summary, "closure", "render" ), "closure not named" );
  CHECK( !summary.byType.empty() && summary.byType[0].type == "object"
         && summary.byType[0].selfSize == 240, "byType wrong" );
}

static void testNotableNamesKeptPastTheTop( void )
{
  // Room for one group: the largest, plus WeakMap however small
  inat::HeapSnapshotSummarizer summarizer( 1 );
  std::string json = kSnapshot;
  summarizer.feed( json.data(), json.size() );
  inat::HeapSnapshotSummary summary = summarizer.finish();
  CHECK( summary.ok, "not ok" );
  CHECK( find( summary, "object", "Leaky" ), "largest group missing" );
  CHECK( find( summary, "object", "WeakMap" ), "WeakMap left out" );
}

// node 0 the root; 1 "Cache" held by the root's appCache; 2 "Uint8Array" held
// by Cache.pixels; 3 a 2 MB buffer held weakly by the root, then by 2; 4 and 5
// hold each other and nothing holds them; 5 is 3 MB, in 4's slot 7. 6 is a 1.5
// MB string. Edges are in node order.
static const char *kHeld = R"json({"snapshot":{"meta":{
  "node_fields":["type","name","id","self_size","edge_count","trace_node_id","detachedness"],
  "node_types":[["hidden","object","string","native"],"string","number"],
  "edge_fields":["type","name_or_index","to_node"],
  "edge_types":[["context","element","property","internal","weak"],"string_or_number","node"]},
  "node_count":7,"edge_count":7},
"nodes":[0,1,1,0,3,0,0, 1,2,3,48,1,0,0, 1,3,5,48,1,0,0, 3,4,7,2097152,0,0,0,
  1,5,9,48,1,0,0, 3,4,11,3145728,1,0,0, 2,9,13,1572864,0,0,0],
"edges":[4,10,21, 2,6,7, 1,0,42, 2,7,14, 3,8,21, 1,7,35, 2,6,28],
"trace_function_infos":[],"trace_tree":[],"samples":[],"locations":[],
"strings":["","(root)","Cache","Uint8Array","JSArrayBufferData","Loop","appCache","pixels",
  "backingStore","private contents","weakly"]})json";

static std::string joined( const std::vector<std::string> &parts )
{
  std::string out;
  for ( const auto &part : parts ) out += ( out.empty() ? "" : " < " ) + part;
  return out;
}

static void testNamesWhatHoldsTheLargest( size_t chunk )
{
  inat::HeapSnapshotSummary summary = summarize( kHeld, chunk );
  CHECK( summary.ok, "not ok, chunk %zu", chunk );
  CHECK( summary.largest.size() == 3, "%zu large objects", summary.largest.size() );
  if ( summary.largest.size() != 3 ) return;
  // A loop nothing holds ends rather than going round
  CHECK( summary.largest[0].selfSize == 3145728, "largest not first" );
  CHECK( joined( summary.largest[0].heldBy ) == "object Loop[7]",
         "loop: %s", joined( summary.largest[0].heldBy ).c_str() );
  // The weak reference, though first, isn't what holds it
  CHECK( summary.largest[1].name == "JSArrayBufferData", "buffer not named" );
  CHECK( joined( summary.largest[1].heldBy )
         == "object Uint8Array.backingStore < object Cache.pixels < hidden (root).appCache",
         "chain: %s", joined( summary.largest[1].heldBy ).c_str() );
  // Strings are never named by what they say
  CHECK( summary.largest[2].type == "string" && summary.largest[2].name.empty(),
         "string contents named" );
  CHECK( joined( summary.largest[2].heldBy ) == "hidden (root)[0]", "string's holder wrong" );
}

static void testPrefersAHolderReachedFromTheRoot( void )
{
  // Node 1 (unreached) holds the buffer first; node 3, held by the root, after
  std::string json = R"({"snapshot":{"meta":{
    "node_fields":["type","name","id","self_size","edge_count"],
    "node_types":[["object"]],"edge_fields":["type","name_or_index","to_node"],
    "edge_types":[["property"]]}},
  "nodes":[0,0,1,0,1, 0,1,3,8,1, 0,2,5,2000000,0, 0,3,7,8,1],
  "edges":[0,4,15, 0,4,10, 0,4,10],
  "strings":["root","Orphan","Data","Owner","x"]})";
  inat::HeapSnapshotSummary summary = summarize( json, 4096 );
  CHECK( summary.ok && summary.largest.size() == 1, "not ok" );
  if ( summary.largest.size() != 1 ) return;
  CHECK( joined( summary.largest[0].heldBy ) == "object Owner.x < object root.x",
         "chain: %s", joined( summary.largest[0].heldBy ).c_str() );
}

static void testBadEdgesAreIgnored( void )
{
  // Edges past the nodes there are, and targets past the end
  std::string json = R"({"snapshot":{"meta":{
    "node_fields":["type","name","id","self_size","edge_count"],
    "node_types":[["object"]],"edge_fields":["type","name_or_index","to_node"],
    "edge_types":[["property"]]}},
  "nodes":[0,0,1,0,1, 0,1,3,2000000,0],
  "edges":[0,0,500, 0,0,5, 0,0,5],"strings":["root","Data"]})";
  inat::HeapSnapshotSummary summary = summarize( json, 1 );
  CHECK( summary.ok && summary.largest.size() == 1, "not ok" );
  CHECK( summary.largest.size() == 1 && summary.largest[0].heldBy.empty(), "held by a bad edge" );
}

static void testMalformedIsNotOk( void )
{
  std::string json = kSnapshot;
  CHECK( !summarize( json.substr( 0, json.size() / 2 ), 4096 ).ok, "a cut-off snapshot was ok" );
  CHECK( !summarize( "{\"nodes\":[1,2,3]}", 4096 ).ok, "nodes without fields were ok" );
  CHECK( !summarize( "not json", 4096 ).ok, "garbage was ok" );
}

int main( void )
{
  @autoreleasepool {
    testGroupsByTypeAndName( 1 << 16 );
    testGroupsByTypeAndName( 1 );
    testGroupsByTypeAndName( 3 );
    testNotableNamesKeptPastTheTop( );
    testNamesWhatHoldsTheLargest( 1 << 16 );
    testNamesWhatHoldsTheLargest( 1 );
    testPrefersAHolderReachedFromTheRoot( );
    testBadEdgesAreIgnored( );
    testMalformedIsNotOk( );
  }
  if ( failures ) {
    fprintf( stderr, "HeapSnapshotSummaryTest: %d failure(s)\n", failures );
    return 1;
  }
  printf( "HeapSnapshotSummaryTest: ok\n" );
  return 0;
}
