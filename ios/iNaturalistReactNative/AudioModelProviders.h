// Which of a model's operations ONNX Runtime gave to CoreML, for the app log.
// "model provider coreml" only says that CoreML opened: it takes the
// operations it supports, and the rest run on the CPU. On Intel Macs (Dec 31)
// it took none of the fp16 audio model's, which fits the 471 MB of its weights
// that a heap profile found prepared for the CPU (build 1230.021054). An fp32
// version had 565 of 582 taken. Header-only and free of React Native, like
// AudioModelKeeper.h.
//
// Needs the session config entry AB_RECORD_PROVIDERS = "1" when the session is
// created. Counts are of the graph after ONNX Runtime's basic optimizations,
// when it hands out the operations. An fp16 operation that nothing took yet (the
// CPU's is fp32, and gets casts around it afterwards) is in neither count, so
// there is no total to compare with.

#import <CommonCrypto/CommonDigest.h>
#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#include "onnxruntime_c_api.h"

#define AB_RECORD_PROVIDERS "session.record_ep_graph_assignment_info"
// Enough for every type that does real work (Conv, Gemm, MatMul)
#define AB_PROVIDER_TYPES 12

// Names a model file on this iOS version, for what its trial on CoreML found and
// for what CoreML made of it. Nil when it can't be read.
static NSString *ABModelKey( NSString *path )
{
  NSData *model = [NSData dataWithContentsOfFile:path options:NSDataReadingMappedAlways error:nil];
  if ( !model ) return nil;
  unsigned char hash[CC_SHA256_DIGEST_LENGTH];
  CC_SHA256( model.bytes, (CC_LONG)model.length, hash );
  NSMutableString *key = [NSMutableString string];
  for ( int i = 0; i < 6; i++ ) [key appendFormat:@"%02x", hash[i]];
  [key appendFormat:@"-%@", [UIDevice currentDevice].systemVersion];
  return key;
}

// Like "coreml 565 nodes in 8 parts, cpu 17: Cast 2, MaxPool 2", with the CPU's
// most frequent operation types, or why it isn't known
static NSString *ABModelProviders( const OrtApi *ort, const OrtSession *session )
{
  const OrtEpAssignedSubgraph *const *parts = NULL;
  size_t partCount = 0;
  OrtStatus *status = ort->Session_GetEpGraphAssignmentInfo( session, &parts, &partCount );
  size_t coreML = 0, coreMLParts = 0, cpu = 0;
  NSCountedSet<NSString *> *onCPU = [NSCountedSet set];
  for ( size_t p = 0; !status && p < partCount; p++ ) {
    const char *provider = NULL;
    const OrtEpAssignedNode *const *nodes = NULL;
    size_t nodeCount = 0;
    status = ort->EpAssignedSubgraph_GetEpName( parts[p], &provider );
    if ( !status ) status = ort->EpAssignedSubgraph_GetNodes( parts[p], &nodes, &nodeCount );
    if ( status ) break;
    if ( provider && strstr( provider, "CoreML" ) ) {
      coreML += nodeCount;
      coreMLParts++;
      continue;
    }
    cpu += nodeCount;
    for ( size_t n = 0; !status && n < nodeCount; n++ ) {
      const char *type = NULL;
      status = ort->EpAssignedNode_GetOperatorType( nodes[n], &type );
      if ( !status && type ) [onCPU addObject:@( type )];
    }
  }
  if ( status ) {
    NSString *message = [NSString stringWithFormat:@"unknown: %s", ort->GetErrorMessage( status )];
    ort->ReleaseStatus( status );
    return message;
  }
  NSArray<NSString *> *types = [onCPU.allObjects sortedArrayUsingComparator:^( NSString *a, NSString *b ) {
    NSUInteger countA = [onCPU countForObject:a], countB = [onCPU countForObject:b];
    if ( countA != countB ) return countA > countB ? NSOrderedAscending : NSOrderedDescending;
    return [a compare:b];
  }];
  NSMutableArray<NSString *> *counts = [NSMutableArray array];
  for ( NSString *type in types ) {
    if ( counts.count == AB_PROVIDER_TYPES ) break;
    [counts addObject:[NSString stringWithFormat:@"%@ %lu", type,
                       (unsigned long)[onCPU countForObject:type]]];
  }
  return [NSString stringWithFormat:@"coreml %zu nodes in %zu parts, cpu %zu: %@",
          coreML, coreMLParts, cpu, [counts componentsJoinedByString:@", "]];
}
