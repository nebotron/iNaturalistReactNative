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
    testMalformedIsNotOk( );
  }
  if ( failures ) {
    fprintf( stderr, "HeapSnapshotSummaryTest: %d failure(s)\n", failures );
    return 1;
  }
  printf( "HeapSnapshotSummaryTest: ok\n" );
  return 0;
}
