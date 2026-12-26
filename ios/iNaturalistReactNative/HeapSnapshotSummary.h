// Sums up a JS heap snapshot (the Chrome/V8 .heapsnapshot JSON Hermes writes)
// as it streams past, without holding it: objects by type and constructor or
// function name, with their count, own size and outgoing references. Header-
// only C++ and free of React Native, so ios/tests/HeapSnapshotSummaryTest.mm
// can compile and run it on its own, on a Mac, without building the app.
//
// Why: within one process the JS heap left after collection grew from about
// 60 to 290 MB in 13 hours (build 1205.205513; the same on 1204 and 1207), and
// young-generation collection went from about 20% to over 90% of JS samples
// with it. The sampling profiler's 60 s windows (js_heap_profile) see only what
// was allocated inside them, under 1 MB of that growth each, so they can't say
// what it is. HeapProfiler.mm feeds this a snapshot once a process's heap has
// grown that far, and logs the result as js_heap_census.
//
// The format: {"snapshot":{"meta":{"node_fields":[...],"node_types":[[type
// names],...],...},...},"nodes":[ints, node_fields.size() per node],
// "edges":[...],...,"strings":[...]}. A node's name is an index into
// "strings", which comes last, so names are grouped by index while nodes
// stream and only the groups that make the summary have their names kept.
//
// "edges" lists each node's outgoing references in node order: [type,
// name_or_index, to_node (the target's offset in "nodes")]. They say what holds
// the largest single objects, which the groups can't: six of seven reports had
// the same 49 MB of JSArrayBufferData in 43-86 pieces (Dec 23-25) with nothing
// to say whose it was. That takes 18 bytes a node while the snapshot streams.

#pragma once

#include <algorithm>
#include <cstdint>
#include <cstring>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace inat {

struct HeapSnapshotGroup {
  std::string type;
  // Constructor or function name; empty for types named by their contents
  // (strings, numbers), which are grouped by type alone
  std::string name;
  uint64_t count = 0;
  uint64_t selfSize = 0;
  uint64_t edges = 0;
};

// One large object, and the chain of references that holds it
struct HeapSnapshotLargest {
  std::string type;
  std::string name; // empty for types named by their contents
  uint64_t selfSize = 0;
  // Nearest holder first, each as "type name.property" or "type name[index]"
  std::vector<std::string> heldBy;
};

struct HeapSnapshotSummary {
  // Whether a whole, well-formed snapshot arrived
  bool ok = false;
  uint64_t nodes = 0;
  uint64_t selfSize = 0;
  uint64_t bytesRead = 0;
  // The largest groups by size, then the most numerous not already among
  // them, then any group named in kNotableNames
  std::vector<HeapSnapshotGroup> top;
  std::vector<HeapSnapshotGroup> byType;
  // Single objects of kLargestMinBytes or more, largest first
  std::vector<HeapSnapshotLargest> largest;
};

class HeapSnapshotSummarizer {
 public:
  explicit HeapSnapshotSummarizer( size_t topCount = 40 ) : topCount_( topCount ) {}

  void feed( const char *s, size_t n )
  {
    bytesRead_ += n;
    for ( size_t i = 0; i < n && !bad_; ) {
      if ( state_ == kInString && !escape_ ) {
        // Most of the text is inside strings, so they're taken a run at a time
        const char *start = s + i;
        size_t len = n - i;
        const char *quote = static_cast<const char *>( memchr( start, '"', len ) );
        const char *slash = static_cast<const char *>( memchr( start, '\\', len ) );
        const char *stop = quote;
        if ( slash && ( !stop || slash < stop ) ) stop = slash;
        size_t run = stop ? static_cast<size_t>( stop - start ) : len;
        appendText( start, run );
        i += run;
        if ( i < n ) put( s[i++] );
        continue;
      }
      put( s[i++] );
    }
  }

  HeapSnapshotSummary finish()
  {
    HeapSnapshotSummary out;
    out.bytesRead = bytesRead_;
    out.nodes = nodeCount_;
    out.selfSize = totalSize_;
    out.ok = !bad_ && sawRoot_ && stack_.empty() && state_ == kValue && nodesDone_
      && typeField_ >= 0 && nameField_ >= 0 && sizeField_ >= 0;
    if ( !nodesDone_ ) chooseNamed();
    std::unordered_map<uint32_t, HeapSnapshotGroup> types;
    for ( const auto &entry : groups_ ) {
      uint32_t type = static_cast<uint32_t>( entry.first >> 32 );
      HeapSnapshotGroup &t = types[type];
      t.type = typeName( type );
      t.count += entry.second.count;
      t.selfSize += entry.second.selfSize;
      t.edges += entry.second.edges;
    }
    for ( auto &entry : types ) out.byType.push_back( std::move( entry.second ) );
    std::sort( out.byType.begin(), out.byType.end(), bySize );
    for ( uint64_t key : chosen_ ) {
      const Group &g = groups_[key];
      HeapSnapshotGroup group;
      group.type = typeName( static_cast<uint32_t>( key >> 32 ) );
      uint32_t name = static_cast<uint32_t>( key );
      if ( name != kUnnamed ) group.name = nameOf( name );
      group.count = g.count;
      group.selfSize = g.selfSize;
      group.edges = g.edges;
      out.top.push_back( std::move( group ) );
    }
    for ( const Large &large : largest_ ) {
      HeapSnapshotLargest item;
      item.type = typeName( large.type );
      if ( !groupedByType( large.type ) ) item.name = nameOf( large.name );
      item.selfSize = large.selfSize;
      for ( const Holder &holder : large.heldBy ) {
        std::string label = typeName( holder.type );
        if ( !groupedByType( holder.type ) ) label += " " + nameOf( holder.name );
        label += holder.indexed
          ? "[" + std::to_string( holder.edge ) + "]" : "." + nameOf( holder.edge );
        item.heldBy.push_back( std::move( label ) );
      }
      out.largest.push_back( std::move( item ) );
    }
    for ( const auto &entry : groups_ ) {
      uint32_t name = static_cast<uint32_t>( entry.first );
      if ( !notableNameIds_.count( name ) ) continue;
      if ( std::find( chosen_.begin(), chosen_.end(), entry.first ) != chosen_.end() ) continue;
      HeapSnapshotGroup group;
      group.type = typeName( static_cast<uint32_t>( entry.first >> 32 ) );
      group.name = names_[name];
      group.count = entry.second.count;
      group.selfSize = entry.second.selfSize;
      group.edges = entry.second.edges;
      out.top.push_back( std::move( group ) );
    }
    return out;
  }

 private:
  // What the container being read holds, as far as the summary cares
  enum Context : uint8_t {
    kOther, kRoot, kSnapshot, kMeta, kNodeFields, kNodeTypes, kTypeNames, kNodes, kStrings,
    kEdgeFields, kEdgeTypes, kEdgeTypeNames, kEdges
  };
  enum State : uint8_t { kValue, kInString, kInNumber, kInLiteral };
  struct Frame {
    Context context;
    bool object;
    bool expectKey;
    uint64_t index; // elements so far, in an array
    std::string key; // the current key, in an object
  };
  struct Group {
    uint64_t count = 0, selfSize = 0, edges = 0;
  };

  // One reference on the way to a large object
  struct Holder {
    uint32_t type, name; // of the object holding it
    uint32_t edge; // the property's name, or its index
    bool indexed;
  };
  struct Large {
    uint32_t node, type, name;
    uint64_t selfSize;
    std::vector<Holder> heldBy;
  };

  static constexpr uint32_t kUnnamed = 0xFFFFFFFFu;
  static constexpr uint32_t kNoNode = 0xFFFFFFFFu;
  static constexpr uint64_t kLargestMinBytes = 1024 * 1024;
  static constexpr size_t kLargestCount = 8;
  static constexpr size_t kMaxHolders = 10;
  // Past this many nodes the holders aren't worth their memory
  static constexpr uint64_t kMaxHeldNodes = 6000000;
  // Flags beside each node's holding edge
  static constexpr uint8_t kIndexedEdge = 1, kReached = 2;
  // Names kept whatever their size, for what Hermes scans on every young
  // collection or holds outside the JS heap
  static bool isNotable( const std::string &name )
  {
    return name == "WeakMap" || name == "WeakSet" || name == "WeakRef"
      || name == "FinalizationRegistry" || name == "HostObject";
  }
  // Kept of each string while it's read: enough for a name
  static constexpr size_t kMaxNameChars = 100;

  static bool bySize( const HeapSnapshotGroup &a, const HeapSnapshotGroup &b )
  {
    return a.selfSize > b.selfSize;
  }

  // Types whose nodes are named by their contents, which would make a group
  // per value
  bool groupedByType( uint32_t type ) const
  {
    const std::string name = typeName( type );
    return name == "string" || name == "concatenated string" || name == "sliced string"
      || name == "number" || name == "bigint" || name == "regexp" || name == "symbol";
  }

  std::string nameOf( uint32_t name ) const
  {
    auto found = names_.find( name );
    return found != names_.end() ? found->second : "#" + std::to_string( name );
  }

  std::string typeName( uint32_t type ) const
  {
    return type < typeNames_.size() ? typeNames_[type] : "type " + std::to_string( type );
  }

  void put( char c )
  {
    switch ( state_ ) {
      case kInString:
        putInString( c );
        return;
      case kInNumber:
        if ( c >= '0' && c <= '9' ) {
          number_ = number_ * 10 + static_cast<uint64_t>( c - '0' );
          return;
        }
        if ( c == '-' || c == '+' || c == '.' || c == 'e' || c == 'E' ) {
          numberIsInt_ = false;
          return;
        }
        state_ = kValue;
        endNumber();
        put( c );
        return;
      case kInLiteral:
        if ( c >= 'a' && c <= 'z' ) return;
        state_ = kValue;
        endScalar();
        put( c );
        return;
      case kValue:
        break;
    }
    switch ( c ) {
      case ' ': case '\n': case '\r': case '\t': case ':':
        return;
      case ',':
        if ( !stack_.empty() && stack_.back().object ) stack_.back().expectKey = true;
        return;
      case '{': case '[':
        open( c == '{' );
        return;
      case '}': case ']':
        close( c == '}' );
        return;
      case '"':
        state_ = kInString;
        text_.clear();
        textChars_ = 0;
        return;
      default:
        if ( ( c >= '0' && c <= '9' ) || c == '-' ) {
          state_ = kInNumber;
          number_ = c == '-' ? 0 : static_cast<uint64_t>( c - '0' );
          numberIsInt_ = c != '-';
          return;
        }
        if ( c >= 'a' && c <= 'z' ) {
          state_ = kInLiteral;
          return;
        }
        bad_ = true;
    }
  }

  void putInString( char c )
  {
    if ( escape_ ) {
      if ( unicodeDigits_ > 0 ) {
        int digit = c >= '0' && c <= '9' ? c - '0'
          : c >= 'a' && c <= 'f' ? c - 'a' + 10
          : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
        if ( digit < 0 ) {
          bad_ = true;
          return;
        }
        codeUnit_ = codeUnit_ * 16 + static_cast<uint32_t>( digit );
        if ( --unicodeDigits_ == 0 ) {
          escape_ = false;
          appendCodeUnit( codeUnit_ );
        }
        return;
      }
      switch ( c ) {
        case 'u':
          unicodeDigits_ = 4;
          codeUnit_ = 0;
          return;
        case 'n': appendText( "\n", 1 ); break;
        case 't': appendText( "\t", 1 ); break;
        case 'r': appendText( "\r", 1 ); break;
        case 'b': case 'f': break;
        default: appendText( &c, 1 ); break;
      }
      escape_ = false;
      return;
    }
    if ( c == '\\' ) {
      escape_ = true;
      return;
    }
    if ( c == '"' ) {
      state_ = kValue;
      endString();
      return;
    }
    appendText( &c, 1 );
  }

  void appendText( const char *s, size_t n )
  {
    textChars_ += n;
    if ( text_.size() < kMaxNameChars ) {
      text_.append( s, std::min( n, kMaxNameChars - text_.size() ) );
    }
  }

  void appendCodeUnit( uint32_t u )
  {
    char out[3];
    size_t len;
    if ( u < 0x80 ) {
      out[0] = static_cast<char>( u );
      len = 1;
    } else if ( u < 0x800 ) {
      out[0] = static_cast<char>( 0xC0 | ( u >> 6 ) );
      out[1] = static_cast<char>( 0x80 | ( u & 0x3F ) );
      len = 2;
    } else if ( u >= 0xD800 && u < 0xE000 ) {
      // Half of a surrogate pair; a name doesn't need it exact
      out[0] = '?';
      len = 1;
    } else {
      out[0] = static_cast<char>( 0xE0 | ( u >> 12 ) );
      out[1] = static_cast<char>( 0x80 | ( ( u >> 6 ) & 0x3F ) );
      out[2] = static_cast<char>( 0x80 | ( u & 0x3F ) );
      len = 3;
    }
    appendText( out, len );
  }

  Context childContext( bool object ) const
  {
    if ( stack_.empty() ) return object ? kRoot : kOther;
    const Frame &parent = stack_.back();
    switch ( parent.context ) {
      case kRoot:
        if ( parent.key == "snapshot" && object ) return kSnapshot;
        if ( parent.key == "nodes" && !object ) return kNodes;
        if ( parent.key == "edges" && !object ) return kEdges;
        if ( parent.key == "strings" && !object ) return kStrings;
        return kOther;
      case kSnapshot:
        return parent.key == "meta" && object ? kMeta : kOther;
      case kMeta:
        if ( parent.key == "node_fields" && !object ) return kNodeFields;
        if ( parent.key == "node_types" && !object ) return kNodeTypes;
        if ( parent.key == "edge_fields" && !object ) return kEdgeFields;
        if ( parent.key == "edge_types" && !object ) return kEdgeTypes;
        return kOther;
      case kNodeTypes:
        return parent.index == 0 && !object ? kTypeNames : kOther;
      case kEdgeTypes:
        return parent.index == 0 && !object ? kEdgeTypeNames : kOther;
      default:
        return kOther;
    }
  }

  void open( bool object )
  {
    if ( !stack_.empty() && stack_.back().object && stack_.back().expectKey ) {
      bad_ = true;
      return;
    }
    if ( stack_.empty() ) {
      if ( sawRoot_ ) {
        bad_ = true;
        return;
      }
      sawRoot_ = true;
    }
    stack_.push_back( Frame{ childContext( object ), object, object, 0, std::string() } );
  }

  void close( bool object )
  {
    if ( stack_.empty() || stack_.back().object != object ) {
      bad_ = true;
      return;
    }
    Context context = stack_.back().context;
    stack_.pop_back();
    if ( context == kNodeFields ) {
      typeField_ = fieldAt( nodeFields_, "type" );
      nameField_ = fieldAt( nodeFields_, "name" );
      sizeField_ = fieldAt( nodeFields_, "self_size" );
      edgeField_ = fieldAt( nodeFields_, "edge_count" );
      node_.assign( nodeFields_.size(), 0 );
    } else if ( context == kEdgeFields ) {
      edgeTypeField_ = fieldAt( edgeFields_, "type" );
      edgeNameField_ = fieldAt( edgeFields_, "name_or_index" );
      edgeToField_ = fieldAt( edgeFields_, "to_node" );
      edge_.assign( edgeFields_.size(), 0 );
    } else if ( context == kNodes ) {
      if ( nodeFieldIndex_ != 0 ) bad_ = true;
      nodesDone_ = true;
      chooseNamed();
      startHolders();
    } else if ( context == kEdges ) {
      findHolders();
    }
    endScalar();
  }

  static int fieldAt( const std::vector<std::string> &fields, const char *name )
  {
    auto found = std::find( fields.begin(), fields.end(), name );
    return found == fields.end() ? -1 : static_cast<int>( found - fields.begin() );
  }

  // A value ended, so the container it was in has one more
  void endScalar()
  {
    if ( stack_.empty() ) return;
    Frame &frame = stack_.back();
    if ( !frame.object ) frame.index++;
  }

  void endString()
  {
    if ( !stack_.empty() && stack_.back().object && stack_.back().expectKey ) {
      stack_.back().key = text_;
      stack_.back().expectKey = false;
      return;
    }
    if ( !stack_.empty() ) {
      Frame &frame = stack_.back();
      if ( frame.context == kNodeFields ) {
        nodeFields_.push_back( text_ );
      } else if ( frame.context == kTypeNames ) {
        typeNames_.push_back( text_ );
      } else if ( frame.context == kEdgeFields ) {
        edgeFields_.push_back( text_ );
      } else if ( frame.context == kEdgeTypeNames ) {
        edgeTypeNames_.push_back( text_ );
      } else if ( frame.context == kStrings ) {
        uint32_t index = static_cast<uint32_t>( frame.index );
        bool notable = textChars_ <= kMaxNameChars && isNotable( text_ );
        if ( namedIds_.count( index ) || notable ) names_[index] = text_;
        if ( notable ) notableNameIds_.insert( index );
      }
    }
    endScalar();
  }

  void endNumber()
  {
    if ( !stack_.empty() && stack_.back().context == kNodes ) {
      if ( !numberIsInt_ || node_.empty() ) {
        bad_ = true;
        return;
      }
      node_[nodeFieldIndex_] = number_;
      if ( ++nodeFieldIndex_ == node_.size() ) {
        nodeFieldIndex_ = 0;
        addNode();
      }
    } else if ( trackHolders_ && !stack_.empty() && stack_.back().context == kEdges ) {
      edge_[edgeFieldIndex_] = number_;
      if ( ++edgeFieldIndex_ == edge_.size() ) {
        edgeFieldIndex_ = 0;
        addEdge();
      }
    } else if ( !stack_.empty() && stack_.back().context == kSnapshot
                && stack_.back().key == "node_count" && number_ <= kMaxHeldNodes ) {
      // Sized once, so growing doesn't hold two copies
      nodeInfo_.reserve( static_cast<size_t>( number_ ) );
      nodeTypes_.reserve( static_cast<size_t>( number_ ) );
    }
    endScalar();
  }

  void addNode()
  {
    if ( typeField_ < 0 || nameField_ < 0 || sizeField_ < 0 ) {
      bad_ = true;
      return;
    }
    uint32_t type = static_cast<uint32_t>( node_[typeField_] );
    uint32_t name = groupedByType( type ) ? kUnnamed : static_cast<uint32_t>( node_[nameField_] );
    Group &g = groups_[( static_cast<uint64_t>( type ) << 32 ) | name];
    g.count++;
    g.selfSize += node_[sizeField_];
    if ( edgeField_ >= 0 ) g.edges += node_[edgeField_];
    if ( edgeField_ >= 0 && nodeCount_ < kMaxHeldNodes ) {
      nodeInfo_.push_back( NodeInfo{
        static_cast<uint32_t>( node_[nameField_] ),
        static_cast<uint32_t>( node_[edgeField_] ),
      } );
      nodeTypes_.push_back( static_cast<uint8_t>( type ) );
      addLargest( type );
    }
    nodeCount_++;
    totalSize_ += node_[sizeField_];
  }

  void addLargest( uint32_t type )
  {
    uint64_t size = node_[sizeField_];
    if ( size < kLargestMinBytes ) return;
    if ( largest_.size() == kLargestCount && size <= largest_.back().selfSize ) return;
    if ( largest_.size() == kLargestCount ) largest_.pop_back();
    auto at = std::find_if( largest_.begin(), largest_.end(), [&]( const Large &other ) {
      return other.selfSize < size;
    } );
    largest_.insert( at, Large{
      static_cast<uint32_t>( nodeCount_ ), type,
      static_cast<uint32_t>( node_[nameField_] ), size, {}
    } );
  }

  void startHolders()
  {
    trackHolders_ = !largest_.empty() && nodeCount_ == nodeInfo_.size()
      && edgeTypeField_ >= 0 && edgeNameField_ >= 0 && edgeToField_ >= 0;
    if ( !trackHolders_ ) {
      releaseHolders();
      return;
    }
    holders_.assign( nodeInfo_.size(), HeldBy{ kNoNode, 0 } );
    holderFlags_.assign( nodeInfo_.size(), 0 );
    // The first node is the root everything alive hangs from
    holderFlags_[0] = kReached;
    edgeSource_ = 0;
    edgesLeft_ = nodeInfo_[0].edges;
  }

  // Keeps one holder a node: the first seen, unless a later one is already
  // known to lead back to the root and that one isn't. A chain of reached
  // nodes can't loop, as each was reached before what it holds.
  void addEdge()
  {
    while ( edgesLeft_ == 0 ) {
      if ( ++edgeSource_ >= nodeInfo_.size() ) return;
      edgesLeft_ = nodeInfo_[edgeSource_].edges;
    }
    edgesLeft_--;
    uint64_t target = edge_[edgeToField_] / nodeFields_.size();
    if ( target >= holders_.size() || target == edgeSource_ ) return;
    const uint64_t type = edge_[edgeTypeField_];
    const std::string *name = type < edgeTypeNames_.size() ? &edgeTypeNames_[type] : nullptr;
    // Weak references hold nothing
    if ( name && *name == "weak" ) return;
    uint8_t &flags = holderFlags_[target];
    const bool reached = holderFlags_[edgeSource_] & kReached;
    if ( flags & kReached || ( holders_[target].node != kNoNode && !reached ) ) return;
    holders_[target] = HeldBy{
      static_cast<uint32_t>( edgeSource_ ), static_cast<uint32_t>( edge_[edgeNameField_] )
    };
    flags = ( reached ? kReached : 0 )
      | ( name && ( *name == "element" || *name == "hidden" ) ? kIndexedEdge : 0 );
  }

  // Once every edge is in: what holds each large object, so the names on the
  // way are kept as the strings stream past
  void findHolders()
  {
    for ( Large &large : largest_ ) {
      if ( !trackHolders_ ) break;
      uint32_t node = large.node;
      std::vector<uint32_t> seen{ node };
      while ( large.heldBy.size() < kMaxHolders && holders_[node].node != kNoNode ) {
        const HeldBy held = holders_[node];
        const bool indexed = holderFlags_[node] & kIndexedEdge;
        if ( std::find( seen.begin(), seen.end(), held.node ) != seen.end() ) break;
        seen.push_back( held.node );
        const uint32_t type = nodeTypes_[held.node];
        large.heldBy.push_back( Holder{ type, nodeInfo_[held.node].name, held.edge, indexed } );
        if ( !groupedByType( type ) ) namedIds_.insert( nodeInfo_[held.node].name );
        if ( !indexed ) namedIds_.insert( held.edge );
        node = held.node;
      }
    }
    releaseHolders();
  }

  void releaseHolders()
  {
    trackHolders_ = false;
    std::vector<NodeInfo>().swap( nodeInfo_ );
    std::vector<uint8_t>().swap( nodeTypes_ );
    std::vector<HeldBy>().swap( holders_ );
    std::vector<uint8_t>().swap( holderFlags_ );
  }

  // Once every node is in: the groups the summary names, so their names are
  // kept as the strings stream past
  void chooseNamed()
  {
    if ( !chosen_.empty() ) return;
    std::vector<std::pair<uint64_t, Group>> all( groups_.begin(), groups_.end() );
    std::sort( all.begin(), all.end(), []( const auto &a, const auto &b ) {
      return a.second.selfSize > b.second.selfSize;
    } );
    for ( size_t i = 0; i < all.size() && i < topCount_; i++ ) chosen_.push_back( all[i].first );
    std::sort( all.begin(), all.end(), []( const auto &a, const auto &b ) {
      return a.second.count > b.second.count;
    } );
    size_t added = 0;
    for ( size_t i = 0; i < all.size() && added < topCount_ / 2; i++ ) {
      if ( std::find( chosen_.begin(), chosen_.end(), all[i].first ) != chosen_.end() ) continue;
      chosen_.push_back( all[i].first );
      added++;
    }
    for ( uint64_t key : chosen_ ) {
      uint32_t name = static_cast<uint32_t>( key );
      if ( name != kUnnamed ) namedIds_.insert( name );
    }
    for ( const Large &large : largest_ ) {
      if ( !groupedByType( large.type ) ) namedIds_.insert( large.name );
    }
  }

  size_t topCount_;
  State state_ = kValue;
  bool bad_ = false;
  bool sawRoot_ = false;
  bool escape_ = false;
  int unicodeDigits_ = 0;
  uint32_t codeUnit_ = 0;
  uint64_t number_ = 0;
  bool numberIsInt_ = true;
  std::string text_;
  size_t textChars_ = 0;
  std::vector<Frame> stack_;
  uint64_t bytesRead_ = 0;

  std::vector<std::string> nodeFields_;
  std::vector<std::string> typeNames_;
  int typeField_ = -1, nameField_ = -1, sizeField_ = -1, edgeField_ = -1;
  std::vector<uint64_t> node_;
  size_t nodeFieldIndex_ = 0;
  bool nodesDone_ = false;
  uint64_t nodeCount_ = 0;
  uint64_t totalSize_ = 0;
  std::unordered_map<uint64_t, Group> groups_;
  std::vector<uint64_t> chosen_;

  struct NodeInfo {
    uint32_t name, edges;
  };
  struct HeldBy {
    uint32_t node, edge;
  };
  std::vector<std::string> edgeFields_;
  std::vector<std::string> edgeTypeNames_;
  int edgeTypeField_ = -1, edgeNameField_ = -1, edgeToField_ = -1;
  std::vector<uint64_t> edge_;
  size_t edgeFieldIndex_ = 0;
  bool trackHolders_ = false;
  uint64_t edgeSource_ = 0;
  uint64_t edgesLeft_ = 0;
  std::vector<Large> largest_;
  std::vector<NodeInfo> nodeInfo_;
  std::vector<uint8_t> nodeTypes_;
  std::vector<HeldBy> holders_;
  std::vector<uint8_t> holderFlags_;
  std::unordered_set<uint32_t> namedIds_;
  std::unordered_set<uint32_t> notableNameIds_;
  std::unordered_map<uint32_t, std::string> names_;
};

}  // namespace inat
