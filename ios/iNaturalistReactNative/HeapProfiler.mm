#import "HeapProfiler.h"
#import "HeapSnapshotSummary.h"
#import "PowerProfile.h"

#import <dlfcn.h>
#import <execinfo.h>
#import <mach/mach.h>
#import <os/lock.h>
#import <pthread.h>
#import <sys/mman.h>
#import <QuartzCore/QuartzCore.h>

#include <jsi/instrumentation.h>
#include <jsi/jsi.h>

#include <algorithm>
#include <atomic>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <ostream>
#include <streambuf>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

using namespace facebook;

// Each report's folded stacks are cut to this, with the rest added up in one
// "(rest)" line, so an entry stays a reasonable size for the log
static const NSUInteger kMaxJsFoldedChars = 60000;
// Native reports were half of all log data (Dec 23-26). Their stacks are fewer
// and heavier: half the size still names 93% of the memory in a typical one,
// where it would leave out a third of a JS report.
static const NSUInteger kMaxNativeFoldedChars = 30000;

static INatHeapReport hpReport;
static dispatch_queue_t hpQueue;

// Per-thread counts, kept in pthread keys rather than __thread variables: a
// thread's first touch of a __thread variable has dyld malloc its storage,
// which from inside the malloc hook re-enters the hook forever and crashed the
// app at launch. pthread_getspecific/setspecific keep the value in the
// thread's own slots and never allocate. The keys are made before the hook
// is installed.
static pthread_key_t hpInHookKey;
static pthread_key_t hpHoldingLockKey;

static inline intptr_t threadCount( pthread_key_t key )
{
  return (intptr_t) pthread_getspecific( key );
}

static inline void addThreadCount( pthread_key_t key, intptr_t delta )
{
  pthread_setspecific( key, (const void *) ( threadCount( key ) + delta ) );
}

// Set on a thread while it is inside the malloc hook or building a report, so
// its own allocations are neither sampled nor deadlock on the table lock
#define HP_IN_HOOK() ( threadCount( hpInHookKey ) != 0 )
#define HP_ENTER_HOOK() addThreadCount( hpInHookKey, 1 )
#define HP_LEAVE_HOOK() addThreadCount( hpInHookKey, -1 )
// Set while a thread holds the table lock
#define HP_HOLDING_LOCK() ( threadCount( hpHoldingLockKey ) != 0 )
#define HP_TAKE_LOCK() addThreadCount( hpHoldingLockKey, 1 )
#define HP_DROP_LOCK() addThreadCount( hpHoldingLockKey, -1 )

static double footprintMB( void )
{
  task_vm_info_data_t info;
  mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  if ( task_info( mach_task_self(), TASK_VM_INFO, (task_info_t) &info, &count ) != KERN_SUCCESS ) {
    return -1;
  }
  return round( info.phys_footprint / 1048576.0 );
}

static NSDictionary *parseContext( const std::string &json )
{
  if ( json.empty() ) return @{};
  NSData *data = [NSData dataWithBytes:json.data() length:json.size()];
  id parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
  return [parsed isKindOfClass:[NSDictionary class]] ? parsed : @{};
}

// A stack's frames joined root first for the folded format, which separates
// frames with ";" and puts the weight after the last space
static NSString *foldFrame( NSString *frame )
{
  return [frame stringByReplacingOccurrencesOfString:@";" withString:@","];
}

// Folded lines, heaviest first, cut to maxChars with the rest added up
static NSString *foldedText( std::vector<std::pair<NSString *, uint64_t>> &stacks,
                             NSUInteger maxChars )
{
  std::sort( stacks.begin(), stacks.end(), []( const auto &a, const auto &b ) {
    return a.second > b.second;
  } );
  NSMutableString *out = [NSMutableString new];
  uint64_t restBytes = 0;
  for ( const auto &stack : stacks ) {
    uint64_t kb = ( stack.second + 512 ) / 1024;
    if ( out.length + stack.first.length + 16 > maxChars ) {
      restBytes += stack.second;
      continue;
    }
    if ( kb == 0 ) continue;
    [out appendFormat:@"%@ %llu\n", stack.first, kb];
  }
  if ( restBytes >= 1024 ) [out appendFormat:@"(rest) %llu\n", restBytes / 1024];
  return out;
}

#pragma mark - JS heap

static bool jsSampling;
static size_t jsInterval;
static double jsStartedAt;
static BOOL jsErrorReported;

static void reportError( NSString *message, NSString *error )
{
  if ( !hpReport ) return;
  hpReport( message, @{ @"error": error ?: @"" } );
}

// Hermes's Chrome sampling heap profile: a tree of call frames under "head",
// and "samples", each the size of a sampled object still alive and the node
// that allocated it. The tree holds every stack JS ran while sampling, not
// only those that allocated, so the JSON is big: 105MB for a 13 second window
// at launch (build ee65ae3) and 53MB for 9 seconds with the app at 952MB, held
// whole in memory until it was read. So it is never held: this reader is the
// stream Hermes writes it to, and keeps per node only its id, parent, line,
// column and the numbers of its name and file in a table of distinct strings.
struct JsProfileNode {
  long long id = -1;
  int parent = -1;
  uint32_t name = 0, url = 0;
  int line = -1, column = -1;
};
struct JsProfileSample {
  long long nodeId = -1;
  uint64_t size = 0;
};
struct JsProfile {
  std::vector<JsProfileNode> nodes;
  std::vector<JsProfileSample> samples;
  std::vector<std::string> strings{ "" };
  size_t bytes = 0;
  bool ok = false;
};

static std::string unescapeJson( const char *s, size_t len );

class JsProfileReader : public std::streambuf {
 public:
  JsProfile profile;

  // Whether the whole profile arrived and was well formed
  bool finish()
  {
    profile.ok = !bad && sawRoot && levels.empty() && state == kBetween
      && !profile.nodes.empty();
    stringIds.clear();
    return profile.ok;
  }

 protected:
  std::streamsize xsputn( const char *s, std::streamsize n ) override
  {
    profile.bytes += n;
    std::streamsize i = 0;
    while ( i < n && !bad ) {
      if ( state != kInString ) {
        put( s[i++] );
        continue;
      }
      // Most of the text is inside strings, so they're taken a run at a time
      std::streamsize j = i;
      while ( j < n && s[j] != '"' && s[j] != '\\' ) j++;
      if ( keepText ) text.append( s + i, j - i );
      i = j;
      if ( i < n ) put( s[i++] );
    }
    return n;
  }
  int_type overflow( int_type c ) override
  {
    if ( c != traits_type::eof() ) {
      if ( !bad ) put( (char) c );
      profile.bytes++;
    }
    return traits_type::not_eof( c );
  }

 private:
  enum Role { kOther, kNode, kCallFrame, kSample, kChildren, kSamples };
  enum State { kBetween, kInString, kInEscape, kInLiteral };
  struct Level {
    bool object;
    Role role;
    int node;
  };
  std::vector<Level> levels;
  State state = kBetween;
  bool expectKey = false;
  bool stringIsKey = false;
  // Whether the string being read is kept: a key, or a frame's name or file
  bool keepText = false;
  bool sawRoot = false;
  bool bad = false;
  std::string key, text;
  JsProfileSample sample;
  std::unordered_map<std::string, uint32_t> stringIds;

  bool keyIs( const char *name ) const { return key == name; }

  // Strings are looked up as written, escapes and all; names repeat across
  // nodes, and few have escapes
  uint32_t intern( const std::string &raw )
  {
    auto found = stringIds.find( raw );
    if ( found != stringIds.end() ) return found->second;
    uint32_t id = (uint32_t) profile.strings.size();
    profile.strings.push_back( raw.find( '\\' ) == std::string::npos
      ? raw
      : unescapeJson( raw.data(), raw.size() ) );
    stringIds.emplace( raw, id );
    return id;
  }

  void endString()
  {
    state = kBetween;
    if ( stringIsKey ) {
      key.swap( text );
      return;
    }
    if ( levels.empty() ) {
      bad = true;
      return;
    }
    const Level &level = levels.back();
    if ( level.object && level.role == kCallFrame ) {
      if ( keyIs( "functionName" ) ) {
        profile.nodes[level.node].name = intern( text );
      } else if ( keyIs( "url" ) ) {
        profile.nodes[level.node].url = intern( text );
      }
    }
  }

  // A number, true, false or null
  void endLiteral()
  {
    state = kBetween;
    if ( levels.empty() ) {
      bad = true;
      return;
    }
    const Level &level = levels.back();
    char c = text.empty() ? 0 : text[0];
    if ( !level.object || ( c != '-' && ( c < '0' || c > '9' ) ) ) return;
    double value = strtod( text.c_str(), nullptr );
    if ( level.role == kNode && keyIs( "id" ) ) {
      profile.nodes[level.node].id = (long long) value;
    } else if ( level.role == kCallFrame && keyIs( "lineNumber" ) ) {
      profile.nodes[level.node].line = (int) value;
    } else if ( level.role == kCallFrame && keyIs( "columnNumber" ) ) {
      profile.nodes[level.node].column = (int) value;
    } else if ( level.role == kSample && keyIs( "nodeId" ) ) {
      sample.nodeId = (long long) value;
    } else if ( level.role == kSample && keyIs( "size" ) ) {
      sample.size = (uint64_t) value;
    }
  }

  void open( char c )
  {
    Level level = { c == '{', kOther, -1 };
    if ( levels.empty() ) {
      if ( sawRoot || c != '{' ) {
        bad = true;
        return;
      }
      sawRoot = true;
    } else if ( levels.back().object ) {
      const Level &parent = levels.back();
      if ( c == '{' && levels.size() == 1 && keyIs( "head" ) ) {
        level.role = kNode;
      } else if ( c == '{' && parent.role == kNode && keyIs( "callFrame" ) ) {
        level = { true, kCallFrame, parent.node };
      } else if ( c == '[' && parent.role == kNode && keyIs( "children" ) ) {
        level = { false, kChildren, parent.node };
      } else if ( c == '[' && levels.size() == 1 && keyIs( "samples" ) ) {
        level.role = kSamples;
      }
    } else if ( c == '{' && levels.back().role == kChildren ) {
      level.role = kNode;
    } else if ( c == '{' && levels.back().role == kSamples ) {
      level.role = kSample;
      sample = JsProfileSample();
    }
    if ( level.role == kNode ) {
      JsProfileNode node;
      node.parent = levels.back().object ? -1 : levels.back().node;
      level.node = (int) profile.nodes.size();
      profile.nodes.push_back( node );
    }
    levels.push_back( level );
    expectKey = level.object;
  }

  void put( char c )
  {
    switch ( state ) {
      case kInString:
        if ( c == '"' ) {
          endString();
        } else {
          if ( keepText ) text += c;
          if ( c == '\\' ) state = kInEscape;
        }
        return;
      case kInEscape:
        if ( keepText ) text += c;
        state = kInString;
        return;
      case kInLiteral:
        if ( c != ',' && c != '}' && c != ']' && c != ' ' && c != '\n' && c != '\r'
             && c != '\t' ) {
          text += c;
          return;
        }
        endLiteral();
        if ( bad ) return;
        break;
      case kBetween:
        break;
    }
    switch ( c ) {
      case ' ': case '\n': case '\r': case '\t': case ':':
        return;
      case ',':
        expectKey = !levels.empty() && levels.back().object;
        return;
      case '{': case '[':
        open( c );
        return;
      case '}': case ']':
        if ( levels.empty() ) {
          bad = true;
          return;
        }
        if ( levels.back().role == kSample ) profile.samples.push_back( sample );
        levels.pop_back();
        expectKey = false;
        return;
      case '"':
        state = kInString;
        stringIsKey = expectKey;
        keepText = stringIsKey
          || ( !levels.empty() && levels.back().role == kCallFrame
               && ( keyIs( "functionName" ) || keyIs( "url" ) ) );
        expectKey = false;
        text.clear();
        return;
      default:
        state = kInLiteral;
        text.assign( 1, c );
    }
  }
};

// A JSON string's raw contents, unescaped, as UTF-8
static std::string unescapeJson( const char *s, size_t len )
{
  std::string out;
  out.reserve( len );
  auto put = [&]( uint32_t cp ) {
    if ( cp < 0x80 ) {
      out += (char) cp;
    } else if ( cp < 0x800 ) {
      out += (char) ( 0xC0 | ( cp >> 6 ) );
      out += (char) ( 0x80 | ( cp & 0x3F ) );
    } else if ( cp < 0x10000 ) {
      out += (char) ( 0xE0 | ( cp >> 12 ) );
      out += (char) ( 0x80 | ( ( cp >> 6 ) & 0x3F ) );
      out += (char) ( 0x80 | ( cp & 0x3F ) );
    } else {
      out += (char) ( 0xF0 | ( cp >> 18 ) );
      out += (char) ( 0x80 | ( ( cp >> 12 ) & 0x3F ) );
      out += (char) ( 0x80 | ( ( cp >> 6 ) & 0x3F ) );
      out += (char) ( 0x80 | ( cp & 0x3F ) );
    }
  };
  auto hex4 = [&]( size_t i, uint32_t &cp ) {
    if ( i + 4 > len ) return false;
    cp = 0;
    for ( size_t k = i; k < i + 4; k++ ) {
      char h = s[k];
      int d = h >= '0' && h <= '9' ? h - '0'
        : h >= 'a' && h <= 'f' ? h - 'a' + 10
        : h >= 'A' && h <= 'F' ? h - 'A' + 10 : -1;
      if ( d < 0 ) return false;
      cp = cp * 16 + d;
    }
    return true;
  };
  for ( size_t i = 0; i < len; i++ ) {
    if ( s[i] != '\\' || i + 1 >= len ) {
      out += s[i];
      continue;
    }
    char e = s[++i];
    uint32_t cp;
    switch ( e ) {
      case 'n': out += '\n'; break;
      case 't': out += '\t'; break;
      case 'r': out += '\r'; break;
      case 'b': out += '\b'; break;
      case 'f': out += '\f'; break;
      case 'u':
        if ( !hex4( i + 1, cp ) ) {
          out += '?';
          break;
        }
        i += 4;
        if ( cp >= 0xD800 && cp < 0xDC00 ) {
          uint32_t low;
          if ( i + 2 < len && s[i + 1] == '\\' && s[i + 2] == 'u' && hex4( i + 3, low )
               && low >= 0xDC00 && low < 0xE000 ) {
            put( 0x10000 + ( ( cp - 0xD800 ) << 10 ) + ( low - 0xDC00 ) );
            i += 6;
          } else {
            out += '?';
          }
        } else if ( cp >= 0xDC00 && cp < 0xE000 ) {
          out += '?';
        } else {
          put( cp );
        }
        break;
      default: out += e;
    }
  }
  return out;
}

// One frame as the CPU profiles write it: "name (file:line:column)", 1-based,
// with ";" (the folded format's separator) made ","
static std::string jsFrameLabel( const JsProfile &profile, const JsProfileNode &node )
{
  std::string label = profile.strings[node.name];
  if ( label.empty() ) label = "(anonymous)";
  const std::string &path = profile.strings[node.url];
  size_t slash = path.rfind( '/' );
  std::string url = slash == std::string::npos ? path : path.substr( slash + 1 );
  if ( !url.empty() && node.line >= 0 ) {
    label += " (" + url + ":" + std::to_string( node.line + 1 ) + ":"
      + std::to_string( node.column + 1 ) + ")";
  }
  std::replace( label.begin(), label.end(), ';', ',' );
  return label;
}

// Folded stacks, root first, without the root's "(root)"; deep stacks keep
// their root and leaf ends. Each sample stands for about max(size, interval)
// bytes.
static std::vector<std::pair<std::string, uint64_t>> jsProfileStacks(
  const JsProfile &profile, size_t interval, uint64_t &total )
{
  std::unordered_map<long long, int> indexById;
  indexById.reserve( profile.nodes.size() );
  for ( size_t i = 0; i < profile.nodes.size(); i++ ) {
    indexById[profile.nodes[i].id] = (int) i;
  }
  std::unordered_map<int, uint64_t> bytesByNode;
  total = 0;
  for ( const auto &sample : profile.samples ) {
    auto found = indexById.find( sample.nodeId );
    if ( found == indexById.end() ) continue;
    uint64_t estimate = std::max<uint64_t>( sample.size, interval );
    bytesByNode[found->second] += estimate;
    total += estimate;
  }
  std::unordered_map<int, std::string> labels;
  std::vector<std::pair<std::string, uint64_t>> stacks;
  for ( const auto &entry : bytesByNode ) {
    std::vector<int> path;
    for ( int i = entry.first; i >= 0 && profile.nodes[i].parent >= 0 && path.size() < 4096;
          i = profile.nodes[i].parent ) {
      path.push_back( i );
    }
    std::reverse( path.begin(), path.end() );
    if ( path.size() > 60 ) {
      path.erase( path.begin() + 10, path.end() - 50 );
      path.insert( path.begin() + 10, -1 );
    }
    std::string folded;
    for ( int i : path ) {
      if ( !folded.empty() ) folded += ';';
      if ( i < 0 ) {
        folded += "...";
        continue;
      }
      auto label = labels.find( i );
      if ( label == labels.end() ) {
        label = labels.emplace( i, jsFrameLabel( profile, profile.nodes[i] ) ).first;
      }
      folded += label->second;
    }
    stacks.push_back( { folded.empty() ? "(root)" : folded, entry.second } );
  }
  return stacks;
}

static void reportJsProfile( std::shared_ptr<JsProfile> profile, size_t interval,
                             NSDictionary *context, NSDictionary *fieldsIn )
{
  HP_ENTER_HOOK();
  @autoreleasepool {
    NSMutableDictionary *fields = [fieldsIn mutableCopy];
    [fields addEntriesFromDictionary:context];
    fields[@"profileBytes"] = @( profile->bytes );
    if ( !profile->ok ) {
      fields[@"error"] = @"unreadable profile";
      hpReport( @"js_heap_profile", fields );
      HP_LEAVE_HOOK();
      return;
    }
    uint64_t total = 0;
    auto folded = jsProfileStacks( *profile, interval, total );
    std::vector<std::pair<NSString *, uint64_t>> stacks;
    stacks.reserve( folded.size() );
    for ( const auto &stack : folded ) {
      NSString *text = [[NSString alloc] initWithBytes:stack.first.data()
                                                length:stack.first.size()
                                              encoding:NSUTF8StringEncoding];
      stacks.push_back( { text ?: @"(unreadable)", stack.second } );
    }
    fields[@"liveMB"] = @( round( total / 1048576.0 * 10 ) / 10 );
    fields[@"samples"] = @( profile->samples.size() );
    fields[@"nodes"] = @( profile->nodes.size() );
    fields[@"strings"] = @( profile->strings.size() );
    fields[@"folded"] = foldedText( stacks, kMaxJsFoldedChars );
    hpReport( @"js_heap_profile", fields );
  }
  HP_LEAVE_HOOK();
}

static bool startJsSampling( jsi::Runtime &rt, size_t interval )
{
  if ( jsSampling ) return true;
  try {
    rt.instrumentation().startHeapSampling( interval );
  } catch ( const std::exception &e ) {
    if ( !jsErrorReported ) {
      jsErrorReported = YES;
      reportError( @"js_heap_profile_error", @( e.what() ) );
    }
    return false;
  }
  jsSampling = true;
  jsInterval = interval;
  jsStartedAt = CACurrentMediaTime();
  return true;
}

// Stops sampling and reports the sampled objects still alive. With
// collectFirst, a full collection runs first, so objects that are garbage but
// not yet collected aren't counted; it pauses JS, so only on backgrounding.
static bool stopJsSampling( jsi::Runtime &rt, const std::string &contextJson, bool collectFirst )
{
  if ( !jsSampling ) return false;
  jsSampling = false;
  double started = CACurrentMediaTime();
  double collectMs = 0;
  JsProfileReader reader;
  std::ostream stream( &reader );
  try {
    if ( collectFirst ) {
      rt.instrumentation().collectGarbage( "heap_profile" );
      collectMs = ( CACurrentMediaTime() - started ) * 1000;
    }
    rt.instrumentation().stopHeapSampling( stream );
  } catch ( const std::exception &e ) {
    reportError( @"js_heap_profile_error", @( e.what() ) );
    return false;
  }
  double stopMs = ( CACurrentMediaTime() - started ) * 1000 - collectMs;
  NSMutableDictionary *fields = [@{
    @"windowSec": @( round( started - jsStartedAt ) ),
    @"intervalKB": @( jsInterval / 1024 ),
    @"collected": @( collectFirst ),
    @"collectMs": @( round( collectMs ) ),
    @"stopMs": @( round( stopMs ) ),
    @"footprintMB": @( footprintMB() ),
    @"screen": INatPowerCurrentScreen() ?: @"",
  } mutableCopy];
  try {
    NSMutableDictionary *heap = [NSMutableDictionary new];
    for ( const auto &entry : rt.instrumentation().getHeapInfo( false ) ) {
      heap[@( entry.first.c_str() )] = @( entry.second );
    }
    fields[@"heapInfo"] = heap;
  } catch ( ... ) {
  }
  stream.flush();
  reader.finish();
  auto profile = std::make_shared<JsProfile>( std::move( reader.profile ) );
  size_t interval = jsInterval;
  NSDictionary *context = parseContext( contextJson );
  dispatch_async( hpQueue, ^{
    reportJsProfile( profile, interval, context, fields );
  } );
  return true;
}

#pragma mark - JS heap census

// Feeds a heap snapshot to the summarizer as Hermes writes it, so the
// snapshot (often larger than the heap) is never held whole
class HeapSnapshotSink : public std::streambuf {
 public:
  inat::HeapSnapshotSummarizer summarizer{ 40 };

 protected:
  std::streamsize xsputn( const char *s, std::streamsize n ) override
  {
    summarizer.feed( s, (size_t) n );
    return n;
  }

  int_type overflow( int_type c ) override
  {
    if ( c != traits_type::eof() ) {
      char ch = (char) c;
      summarizer.feed( &ch, 1 );
    }
    return traits_type::not_eof( c );
  }
};

static NSArray *censusGroups( const std::vector<inat::HeapSnapshotGroup> &groups )
{
  NSMutableArray *out = [NSMutableArray arrayWithCapacity:groups.size()];
  for ( const auto &group : groups ) {
    NSString *label = group.name.empty()
      ? @( group.type.c_str() )
      : [NSString stringWithFormat:@"%s %s", group.type.c_str(), group.name.c_str()];
    [out addObject:@{
      @"name": label ?: @"?",
      @"count": @( group.count ),
      @"KB": @( group.selfSize / 1024 ),
    }];
  }
  return out;
}

// The largest single objects, each with the chain of references holding it
static NSArray *censusLargest( const std::vector<inat::HeapSnapshotLargest> &largest )
{
  NSMutableArray *out = [NSMutableArray arrayWithCapacity:largest.size()];
  for ( const auto &item : largest ) {
    std::string label = item.name.empty() ? item.type : item.type + " " + item.name;
    std::string heldBy;
    for ( const auto &holder : item.heldBy ) {
      if ( !heldBy.empty() ) heldBy += " < ";
      heldBy += holder;
    }
    // A name cut mid-character isn't valid UTF-8, which @( ) can't box
    [out addObject:@{
      @"name": [NSString stringWithUTF8String:label.c_str()] ?: @"?",
      @"KB": @( item.selfSize / 1024 ),
      @"heldBy": [NSString stringWithUTF8String:heldBy.c_str()] ?: @"?",
    }];
  }
  return out;
}

// Counts every object in the JS heap by type and constructor, from a heap
// snapshot summarized as it streams. The snapshot pauses JS for as long as it
// takes (about a second per 100 MB of heap), so only on backgrounding.
static bool reportJsCensus( jsi::Runtime &rt, const std::string &contextJson )
{
  double started = CACurrentMediaTime();
  HeapSnapshotSink sink;
  std::ostream stream( &sink );
  try {
    rt.instrumentation().createSnapshotToStream( stream );
  } catch ( const std::exception &e ) {
    reportError( @"js_heap_census_error", @( e.what() ) );
    return false;
  }
  stream.flush();
  double ms = ( CACurrentMediaTime() - started ) * 1000;
  inat::HeapSnapshotSummary summary = sink.summarizer.finish();
  if ( !summary.ok ) {
    reportError( @"js_heap_census_error", [NSString stringWithFormat:
      @"malformed snapshot after %llu bytes", (unsigned long long) summary.bytesRead] );
    return false;
  }
  NSMutableDictionary *fields = [@{
    @"ms": @( round( ms ) ),
    @"nodes": @( summary.nodes ),
    @"selfMB": @( round( summary.selfSize / 10485.76 ) / 100 ),
    @"snapshotMB": @( round( summary.bytesRead / 10485.76 ) / 100 ),
    @"top": censusGroups( summary.top ),
    @"byType": censusGroups( summary.byType ),
    @"largest": censusLargest( summary.largest ),
    @"footprintMB": @( footprintMB() ),
    @"screen": INatPowerCurrentScreen() ?: @"",
  } mutableCopy];
  try {
    NSMutableDictionary *heap = [NSMutableDictionary new];
    for ( const auto &entry : rt.instrumentation().getHeapInfo( false ) ) {
      heap[@( entry.first.c_str() )] = @( entry.second );
    }
    fields[@"heapInfo"] = heap;
  } catch ( ... ) {
  }
  NSDictionary *context = parseContext( contextJson );
  [fields addEntriesFromDictionary:context];
  dispatch_async( hpQueue, ^{
    hpReport( @"js_heap_census", fields );
  } );
  return true;
}

#pragma mark - Native heap

// libmalloc's hook, called after every allocation and before every free (not
// declared in the SDK's headers; WeChat's Matrix and similar tools ship it)
typedef void( malloc_logger_t )( uint32_t type, uintptr_t arg1, uintptr_t arg2, uintptr_t arg3,
                                 uintptr_t result, uint32_t num_hot_frames_to_skip );
extern "C" malloc_logger_t *malloc_logger;

static const uint32_t kTypeAlloc = 2;
static const uint32_t kTypeDealloc = 4;
static const uint32_t kTypeHasZone = 8;
static const uint32_t kTypeVmAllocate = 16;
static const uint32_t kTypeVmDeallocate = 32;
static const uint32_t kTypeMapped = 128;

// Live sampled allocations, by address: open addressing, linear probing
static const uint32_t kSlotCount = 1u << 17;
static const uint32_t kMaxLiveSamples = kSlotCount / 4 * 3;
// Distinct stacks; past this, new ones are counted as "(stack table full)".
// Stacks are only added by the hook, so compactStacks drops the ones no live
// sample uses any more: without that, after a few hours of use 50-99% of the
// live estimate in each report was "(stack table full)" (build 7d29ef6).
static const uint32_t kStackCount = 1u << 14;
static const uint32_t kStackIndexCount = 1u << 15;
// compactStacks runs once the table is this full
static const uint32_t kCompactStacksAt = kStackCount / 4 * 3;
static const int kMaxFrames = 32;
// The hook itself and its caller in libmalloc
static const int kSkipFrames = 2;
// Page-aligned allocations at least this big are always recorded, at their
// own size: they're few, and each is a lot of memory
static const uint64_t kLargeBytes = 1u << 20;

struct HpSlot {
  uintptr_t ptr;  // 0 when empty
  uint64_t bytes; // estimated bytes this sample stands for
  uint32_t stack;
  uint32_t seq;
};

struct HpStack {
  uint64_t hash;
  uint32_t depth;
  uintptr_t frames[kMaxFrames];
};

static HpSlot *hpSlots;
static HpStack *hpStacks;
static uint32_t *hpStackIndex; // stack id + 1, 0 when empty
static uint32_t *hpStackRemap; // compactStacks' old id -> new id + 1
static uint32_t hpLiveSamples;
static uint32_t hpStacksUsed = 1; // stack 0: "(stack table full)"
static uint64_t hpDroppedSamples;
static uint64_t hpFullStacks;
static os_unfair_lock hpLock = OS_UNFAIR_LOCK_INIT;
static std::atomic<uint64_t> hpLiveBytes{ 0 };
static std::atomic<uint32_t> hpNextSeq{ 1 };
static uint32_t hpSampleMask; // sampleEvery - 1, a power of two
static uint64_t hpSampleEvery;
static malloc_logger_t *hpPreviousLogger;
static bool hpNativeStarted;

static inline uint64_t mixAddress( uintptr_t ptr )
{
  uint64_t x = ptr;
  x ^= x >> 33;
  x *= 0xff51afd7ed558ccdULL;
  x ^= x >> 33;
  x *= 0xc4ceb9fe1a85ec53ULL;
  x ^= x >> 33;
  return x;
}

// Sampled by address, so a free knows without a lookup whether its block
// could have been
static inline bool isSampledAddress( uintptr_t ptr )
{
  return ( ( mixAddress( ptr ) >> 32 ) & hpSampleMask ) == 0;
}

static inline bool isPageAligned( uintptr_t ptr )
{
  return ( ptr & 0xFFF ) == 0;
}

// Under hpLock
static uint32_t internStack( const uintptr_t *frames, int depth )
{
  uint64_t hash = 1469598103934665603ULL;
  for ( int i = 0; i < depth; i++ ) {
    hash = ( hash ^ frames[i] ) * 1099511628211ULL;
  }
  hash |= 1;
  uint32_t i = (uint32_t) hash & ( kStackIndexCount - 1 );
  while ( hpStackIndex[i] ) {
    HpStack &stack = hpStacks[hpStackIndex[i] - 1];
    if ( stack.hash == hash && stack.depth == (uint32_t) depth
         && memcmp( stack.frames, frames, depth * sizeof( uintptr_t ) ) == 0 ) {
      return hpStackIndex[i] - 1;
    }
    i = ( i + 1 ) & ( kStackIndexCount - 1 );
  }
  if ( hpStacksUsed >= kStackCount ) {
    hpFullStacks++;
    return 0;
  }
  uint32_t id = hpStacksUsed++;
  HpStack &stack = hpStacks[id];
  stack.hash = hash;
  stack.depth = depth;
  memcpy( stack.frames, frames, depth * sizeof( uintptr_t ) );
  hpStackIndex[i] = id + 1;
  return id;
}

// Under hpLock
static void insertSample( uintptr_t ptr, uint64_t bytes, uint32_t stack, uint32_t seq )
{
  uint32_t i = (uint32_t) mixAddress( ptr ) & ( kSlotCount - 1 );
  while ( hpSlots[i].ptr && hpSlots[i].ptr != ptr ) i = ( i + 1 ) & ( kSlotCount - 1 );
  if ( hpSlots[i].ptr == ptr ) {
    // Its free went unseen
    hpLiveBytes -= hpSlots[i].bytes;
  } else {
    if ( hpLiveSamples >= kMaxLiveSamples ) {
      hpDroppedSamples++;
      return;
    }
    hpLiveSamples++;
  }
  hpSlots[i] = { ptr, bytes, stack, seq };
  hpLiveBytes += bytes;
}

// Under hpLock. Linear probing deletion, shifting back the entries after it.
static void removeSample( uintptr_t ptr )
{
  uint32_t i = (uint32_t) mixAddress( ptr ) & ( kSlotCount - 1 );
  while ( hpSlots[i].ptr && hpSlots[i].ptr != ptr ) i = ( i + 1 ) & ( kSlotCount - 1 );
  if ( !hpSlots[i].ptr ) return;
  hpLiveBytes -= hpSlots[i].bytes;
  hpLiveSamples--;
  uint32_t j = i;
  for ( ;; ) {
    j = ( j + 1 ) & ( kSlotCount - 1 );
    if ( !hpSlots[j].ptr ) break;
    uint32_t home = (uint32_t) mixAddress( hpSlots[j].ptr ) & ( kSlotCount - 1 );
    bool stays = i <= j
      ? ( home > i && home <= j )
      : ( home > i || home <= j );
    if ( stays ) continue;
    hpSlots[i] = hpSlots[j];
    i = j;
  }
  hpSlots[i].ptr = 0;
}

static void onAlloc( uintptr_t ptr, uint64_t size )
{
  if ( !ptr || HP_IN_HOOK() ) return;
  bool large = size >= kLargeBytes && isPageAligned( ptr );
  if ( !large && !isSampledAddress( ptr ) ) return;
  HP_ENTER_HOOK();
  uintptr_t frames[kMaxFrames + kSkipFrames];
  int depth = backtrace( (void **) frames, kMaxFrames + kSkipFrames ) - kSkipFrames;
  if ( depth < 0 ) depth = 0;
  uint64_t bytes = large ? size : size * hpSampleEvery;
  uint32_t seq = hpNextSeq++;
  os_unfair_lock_lock( &hpLock );
  HP_TAKE_LOCK();
  insertSample( ptr, bytes, internStack( frames + kSkipFrames, depth ), seq );
  HP_DROP_LOCK();
  os_unfair_lock_unlock( &hpLock );
  HP_LEAVE_HOOK();
}

static void onFree( uintptr_t ptr )
{
  if ( !ptr || HP_HOLDING_LOCK() ) return;
  if ( !isPageAligned( ptr ) && !isSampledAddress( ptr ) ) return;
  os_unfair_lock_lock( &hpLock );
  HP_TAKE_LOCK();
  removeSample( ptr );
  HP_DROP_LOCK();
  os_unfair_lock_unlock( &hpLock );
}

static void hpMallocLogger( uint32_t type, uintptr_t arg1, uintptr_t arg2, uintptr_t arg3,
                            uintptr_t result, uint32_t skip )
{
  if ( hpPreviousLogger ) hpPreviousLogger( type, arg1, arg2, arg3, result, skip );
  if ( type & ( kTypeVmAllocate | kTypeVmDeallocate | kTypeMapped ) ) return;
  // With a zone, arg1 is the zone and the rest move along one
  bool zone = ( type & kTypeHasZone ) != 0;
  uintptr_t first = zone ? arg2 : arg1;
  uintptr_t second = zone ? arg3 : arg2;
  if ( ( type & kTypeAlloc ) && ( type & kTypeDealloc ) ) {
    // realloc: the old block, then the new one and its size
    onFree( first );
    onAlloc( result, second );
  } else if ( type & kTypeDealloc ) {
    onFree( first );
  } else if ( type & kTypeAlloc ) {
    onAlloc( result, first );
  }
}

// "iNaturalistReactNative+0x1234" for the app, whose symbols are stripped (the
// script names them from the build's symbol table); "libfoo.dylib`symbol+12"
// elsewhere
static NSString *nativeFrameName( uintptr_t address,
                                  NSMutableDictionary<NSNumber *, NSString *> *cache )
{
  // A return address; the call is the instruction before it
  uintptr_t pc = address > 0 ? address - 1 : 0;
  NSString *cached = cache[@( pc )];
  if ( cached ) return cached;
  Dl_info info;
  NSString *name;
  if ( dladdr( (void *) pc, &info ) && info.dli_fname ) {
    NSString *image = [@( info.dli_fname ) lastPathComponent];
    if ( [image isEqualToString:@"iNaturalistReactNative"] || !info.dli_sname ) {
      name = [NSString stringWithFormat:@"%@+0x%llx", image,
        (unsigned long long) ( pc - (uintptr_t) info.dli_fbase )];
    } else {
      name = [NSString stringWithFormat:@"%@`%s+%llu", image, info.dli_sname,
        (unsigned long long) ( pc - (uintptr_t) info.dli_saddr )];
    }
  } else {
    name = [NSString stringWithFormat:@"0x%llx", (unsigned long long) pc];
  }
  name = foldFrame( name );
  cache[@( pc )] = name;
  return name;
}

static uint32_t hpWindowSeq = 1; // on hpQueue
static uint64_t hpLowBytes = UINT64_MAX;
static uint32_t hpLowSeq = 1;
static double hpLastJumpAt = -1;
static int hpJumps;
static uint64_t hpJumpBytes;
static const double kJumpCooldownSec = 10 * 60;
static const int kMaxJumps = 6;

// On hpQueue, so never during a report, which reads stacks unlocked: keeps
// only the stacks some live sample uses, renumbered in order, and points the
// samples at their new ids. Takes the lock for a pass over the slots and the
// stacks, a few milliseconds.
static void compactStacks( void )
{
  HP_ENTER_HOOK();
  os_unfair_lock_lock( &hpLock );
  HP_TAKE_LOCK();
  memset( hpStackRemap, 0, sizeof( uint32_t ) * kStackCount );
  for ( uint32_t i = 0; i < kSlotCount; i++ ) {
    if ( hpSlots[i].ptr ) hpStackRemap[hpSlots[i].stack] = 1;
  }
  // Stack 0 stays "(stack table full)"
  hpStackRemap[0] = 1;
  uint32_t used = 1;
  memset( hpStackIndex, 0, sizeof( uint32_t ) * kStackIndexCount );
  for ( uint32_t id = 1; id < hpStacksUsed; id++ ) {
    if ( !hpStackRemap[id] ) continue;
    // used <= id, so moving down never overwrites a stack still to come
    if ( used != id ) hpStacks[used] = hpStacks[id];
    uint32_t i = (uint32_t) hpStacks[used].hash & ( kStackIndexCount - 1 );
    while ( hpStackIndex[i] ) i = ( i + 1 ) & ( kStackIndexCount - 1 );
    hpStackIndex[i] = used + 1;
    hpStackRemap[id] = used + 1;
    used++;
  }
  for ( uint32_t i = 0; i < kSlotCount; i++ ) {
    if ( hpSlots[i].ptr && hpSlots[i].stack ) {
      hpSlots[i].stack = hpStackRemap[hpSlots[i].stack] - 1;
    }
  }
  hpStacksUsed = used;
  HP_DROP_LOCK();
  os_unfair_lock_unlock( &hpLock );
  HP_LEAVE_HOOK();
}

// On hpQueue: the sampled allocations still alive that were made after
// sinceSeq, as folded stacks
static void reportNative( NSString *scope, uint32_t sinceSeq, NSDictionary *context )
{
  HP_ENTER_HOOK();
  @autoreleasepool {
    struct Copied { uint64_t bytes; uint32_t stack; };
    std::vector<Copied> live;
    live.reserve( kMaxLiveSamples );
    os_unfair_lock_lock( &hpLock );
    HP_TAKE_LOCK();
    for ( uint32_t i = 0; i < kSlotCount; i++ ) {
      const HpSlot &slot = hpSlots[i];
      if ( slot.ptr && slot.seq > sinceSeq ) live.push_back( { slot.bytes, slot.stack } );
    }
    uint32_t liveSamples = hpLiveSamples;
    uint32_t stacksUsed = hpStacksUsed;
    uint64_t dropped = hpDroppedSamples;
    uint64_t fullStacks = hpFullStacks;
    HP_DROP_LOCK();
    os_unfair_lock_unlock( &hpLock );

    std::unordered_map<uint32_t, uint64_t> bytesByStack;
    uint64_t reported = 0;
    for ( const auto &sample : live ) {
      bytesByStack[sample.stack] += sample.bytes;
      reported += sample.bytes;
    }
    // Stacks are only ever added, so the ones seen above can be read unlocked
    NSMutableDictionary<NSNumber *, NSString *> *names = [NSMutableDictionary new];
    std::vector<std::pair<NSString *, uint64_t>> stacks;
    for ( const auto &entry : bytesByStack ) {
      if ( entry.first == 0 ) {
        stacks.push_back( { @"(stack table full)", entry.second } );
        continue;
      }
      const HpStack &stack = hpStacks[entry.first];
      NSMutableArray<NSString *> *path = [NSMutableArray new];
      // Leaf first from backtrace; libmalloc's own frames left out
      bool inMalloc = true;
      for ( int i = (int) stack.depth - 1; i >= 0; i-- ) {
        [path addObject:nativeFrameName( stack.frames[i], names )];
      }
      while ( inMalloc && path.count > 1 ) {
        NSString *leaf = path.lastObject;
        inMalloc = [leaf hasPrefix:@"libsystem_malloc.dylib"];
        if ( inMalloc ) [path removeLastObject];
      }
      stacks.push_back( { [path componentsJoinedByString:@";"], entry.second } );
    }
    NSMutableDictionary *fields = [@{
      @"scope": scope,
      @"sampleEvery": @( hpSampleEvery ),
      @"liveMB": @( round( hpLiveBytes.load() / 1048576.0 ) ),
      @"reportedMB": @( round( reported / 1048576.0 ) ),
      @"samples": @( live.size() ),
      @"liveSamples": @( liveSamples ),
      @"stacks": @( stacksUsed ),
      @"stacksOverflowed": @( fullStacks ),
      @"samplesDropped": @( dropped ),
      @"footprintMB": @( footprintMB() ),
      @"screen": INatPowerCurrentScreen() ?: @"",
    } mutableCopy];
    [fields addEntriesFromDictionary:context];
    fields[@"folded"] = foldedText( stacks, kMaxNativeFoldedChars );
    hpReport( @"native_heap_profile", fields );
  }
  HP_LEAVE_HOOK();
}

// Every few seconds: a report when the live estimate has climbed jumpMB above
// its lowest point since the last one, of what was allocated since that point
static void watchForJump( void )
{
  // Not again until a few thousand more stacks have come in, in case most of
  // them are still live
  static uint32_t usedAfterCompacting;
  if ( hpStacksUsed >= kCompactStacksAt
       && hpStacksUsed >= usedAfterCompacting + kStackCount / 8 ) {
    compactStacks();
    usedAfterCompacting = hpStacksUsed;
  }
  uint64_t live = hpLiveBytes.load();
  if ( live < hpLowBytes ) {
    hpLowBytes = live;
    hpLowSeq = hpNextSeq.load();
  }
  if ( live < hpLowBytes + hpJumpBytes || hpJumps >= kMaxJumps ) return;
  double now = CACurrentMediaTime();
  if ( hpLastJumpAt >= 0 && now - hpLastJumpAt < kJumpCooldownSec ) return;
  hpLastJumpAt = now;
  hpJumps++;
  reportNative( @"jump", hpLowSeq, @{
    @"grewMB": @( round( ( live - hpLowBytes ) / 1048576.0 ) ),
  } );
  hpLowBytes = live;
  hpLowSeq = hpNextSeq.load();
}

static bool startNativeSampling( uint64_t sampleEvery, uint64_t jumpMB )
{
  if ( hpNativeStarted ) return true;
  if ( sampleEvery < 1 ) return false;
  // A power of two, so picking addresses is a mask
  uint64_t every = 1;
  while ( every < sampleEvery && every < ( 1u << 16 ) ) every <<= 1;
  size_t slotBytes = sizeof( HpSlot ) * kSlotCount;
  size_t stackBytes = sizeof( HpStack ) * kStackCount;
  size_t indexBytes = sizeof( uint32_t ) * kStackIndexCount;
  // Outside malloc, so the tables are neither sampled nor in its zones
  void *slots = mmap( nullptr, slotBytes, PROT_READ | PROT_WRITE, MAP_ANON | MAP_PRIVATE, -1, 0 );
  void *stacks = mmap( nullptr, stackBytes, PROT_READ | PROT_WRITE, MAP_ANON | MAP_PRIVATE, -1, 0 );
  void *index = mmap( nullptr, indexBytes, PROT_READ | PROT_WRITE, MAP_ANON | MAP_PRIVATE, -1, 0 );
  void *remap = mmap( nullptr, sizeof( uint32_t ) * kStackCount, PROT_READ | PROT_WRITE,
                      MAP_ANON | MAP_PRIVATE, -1, 0 );
  if ( slots == MAP_FAILED || stacks == MAP_FAILED || index == MAP_FAILED
       || remap == MAP_FAILED ) {
    return false;
  }
  hpSlots = (HpSlot *) slots;
  hpStacks = (HpStack *) stacks;
  hpStackIndex = (uint32_t *) index;
  hpStackRemap = (uint32_t *) remap;
  hpSampleEvery = every;
  hpSampleMask = (uint32_t) ( every - 1 );
  hpJumpBytes = jumpMB * 1048576;
  hpNativeStarted = true;
  hpPreviousLogger = malloc_logger;
  malloc_logger = hpMallocLogger;
  dispatch_source_t timer = dispatch_source_create( DISPATCH_SOURCE_TYPE_TIMER, 0, 0, hpQueue );
  dispatch_source_set_timer( timer, dispatch_time( DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC ),
                             5 * NSEC_PER_SEC, NSEC_PER_SEC );
  dispatch_source_set_event_handler( timer, ^{ watchForJump(); } );
  dispatch_resume( timer );
  // Kept for the life of the app
  static dispatch_source_t keptTimer;
  keptTimer = timer;
  return true;
}

#pragma mark - Setup

void INatSetHeapProfileReporter( INatHeapReport report )
{
  if ( pthread_key_create( &hpInHookKey, nullptr ) != 0
       || pthread_key_create( &hpHoldingLockKey, nullptr ) != 0 ) {
    // Without them the hook can't guard itself, so the profiler stays off
    return;
  }
  hpReport = [report copy];
  hpQueue = dispatch_queue_create( "org.inaturalist.heapprofiler", DISPATCH_QUEUE_SERIAL );
}

static std::string stringArg( jsi::Runtime &rt, const jsi::Value *args, size_t count, size_t i )
{
  return i < count && args[i].isString() ? args[i].getString( rt ).utf8( rt ) : std::string();
}

static double numberArg( const jsi::Value *args, size_t count, size_t i )
{
  return i < count && args[i].isNumber() ? args[i].getNumber() : 0;
}

void INatInstallHeapProfiler( jsi::Runtime &runtime )
{
  if ( !hpReport ) return;
  jsi::Object profiler( runtime );
  auto add = [&]( const char *name, unsigned int argc, jsi::HostFunctionType function ) {
    profiler.setProperty( runtime, name, jsi::Function::createFromHostFunction(
      runtime, jsi::PropNameID::forAscii( runtime, name ), argc, std::move( function ) ) );
  };
  // startJs( intervalBytes ): whether sampling is on
  add( "startJs", 1, []( jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args,
                         size_t count ) -> jsi::Value {
    double interval = numberArg( args, count, 0 );
    if ( interval < 1024 ) return jsi::Value( false );
    return jsi::Value( startJsSampling( rt, (size_t) interval ) );
  } );
  // stopJs( contextJson, collectFirst ): whether a report is on its way
  add( "stopJs", 2, []( jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args,
                        size_t count ) -> jsi::Value {
    bool collect = count > 1 && args[1].isBool() && args[1].getBool();
    return jsi::Value( stopJsSampling( rt, stringArg( rt, args, count, 0 ), collect ) );
  } );
  // census( contextJson ): counts the JS heap's objects by constructor;
  // whether a report is on its way. Pauses JS for the snapshot.
  add( "census", 1, []( jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args,
                        size_t count ) -> jsi::Value {
    return jsi::Value( reportJsCensus( rt, stringArg( rt, args, count, 0 ) ) );
  } );
  add( "isJsSampling", 0, []( jsi::Runtime &, const jsi::Value &, const jsi::Value *,
                              size_t ) -> jsi::Value {
    return jsi::Value( jsSampling );
  } );
  // startNative( sampleEvery, jumpMB ): whether the malloc hook is on
  add( "startNative", 2, []( jsi::Runtime &, const jsi::Value &, const jsi::Value *args,
                             size_t count ) -> jsi::Value {
    double every = numberArg( args, count, 0 );
    double jumpMB = numberArg( args, count, 1 );
    if ( every < 1 ) return jsi::Value( false );
    __block bool started = false;
    dispatch_sync( hpQueue, ^{
      started = startNativeSampling( (uint64_t) every, (uint64_t) std::max( 50.0, jumpMB ) );
    } );
    return jsi::Value( started );
  } );
  // reportNative( contextJson, scope ): "window" reports what was allocated
  // since the last window report, "all" everything alive
  add( "reportNative", 2, []( jsi::Runtime &rt, const jsi::Value &, const jsi::Value *args,
                              size_t count ) -> jsi::Value {
    if ( !hpNativeStarted ) return jsi::Value( false );
    NSDictionary *context = parseContext( stringArg( rt, args, count, 0 ) );
    NSString *scope = @( stringArg( rt, args, count, 1 ).c_str() );
    dispatch_async( hpQueue, ^{
      if ( [scope isEqualToString:@"all"] ) {
        reportNative( @"all", 0, context );
      } else {
        uint32_t since = hpWindowSeq;
        hpWindowSeq = hpNextSeq.load();
        reportNative( @"window", since, context );
      }
    } );
    return jsi::Value( true );
  } );
  runtime.global().setProperty( runtime, "__inatHeapProfiler", std::move( profiler ) );
}
