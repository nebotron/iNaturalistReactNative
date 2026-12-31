// Which of a model's operations ONNX Runtime gave to CoreML, for the app log.
// "model provider coreml" only says that CoreML opened: it takes the
// operations it supports, and the rest run on the CPU. A heap profile (build
// 1230.021054) had 471 MB of the audio model's weights prepared for the CPU,
// so most of it may never have reached CoreML. Header-only and free of React
// Native, like AudioModelKeeper.h.
//
// Needs the session config entry AB_RECORD_PROVIDERS = "1" when the session is
// created. Counts are of the graph after ONNX Runtime's basic optimizations,
// when it hands out the operations.

#import <Foundation/Foundation.h>
#include "onnxruntime_c_api.h"

#define AB_RECORD_PROVIDERS "session.record_ep_graph_assignment_info"
// Enough for every type that does real work (Conv, Gemm, MatMul)
#define AB_PROVIDER_TYPES 12

// Like "coreml 410 of 520 nodes in 7 parts, cpu: Cast 40, STFT 1", with the CPU's
// most frequent operation types, or why it isn't known
static NSString *ABModelProviders( const OrtApi *ort, const OrtSession *session )
{
  const OrtEpAssignedSubgraph *const *parts = NULL;
  size_t partCount = 0;
  OrtStatus *status = ort->Session_GetEpGraphAssignmentInfo( session, &parts, &partCount );
  size_t total = 0, coreML = 0, coreMLParts = 0;
  NSCountedSet<NSString *> *onCPU = [NSCountedSet set];
  for ( size_t p = 0; !status && p < partCount; p++ ) {
    const char *provider = NULL;
    const OrtEpAssignedNode *const *nodes = NULL;
    size_t nodeCount = 0;
    status = ort->EpAssignedSubgraph_GetEpName( parts[p], &provider );
    if ( !status ) status = ort->EpAssignedSubgraph_GetNodes( parts[p], &nodes, &nodeCount );
    if ( status ) break;
    total += nodeCount;
    if ( provider && strstr( provider, "CoreML" ) ) {
      coreML += nodeCount;
      coreMLParts++;
      continue;
    }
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
  return [NSString stringWithFormat:@"coreml %zu of %zu nodes in %zu parts, cpu: %@",
          coreML, total, coreMLParts, [counts componentsJoinedByString:@", "]];
}
