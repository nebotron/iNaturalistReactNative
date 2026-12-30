// Temporary: opens Audio ID models with the app's ONNX Runtime and settings
#import <Foundation/Foundation.h>
#include <mach/mach.h>
#include <onnxruntime_c_api.h>
#include <coreml_provider_factory.h>
static const OrtApi *ort;
#define OK( e ) do { OrtStatus *st_ = ( e ); if ( st_ ) { printf( "ORT ERROR %s: %s\n", #e, ort->GetErrorMessage( st_ ) ); exit( 1 ); } } while ( 0 )
static double mb( BOOL peak ) { task_vm_info_data_t i; mach_msg_type_number_t c = TASK_VM_INFO_COUNT;
  task_info( mach_task_self( ), TASK_VM_INFO, (task_info_t)&i, &c ); return ( peak ? i.ledger_phys_footprint_peak : i.phys_footprint ) / 1e6; }
int main( int argc, char **argv ) { @autoreleasepool {
  ort = OrtGetApiBase( )->GetApi( ORT_API_VERSION ); BOOL coreML = argv[2][0] == 'c';
  OrtEnv *env; OrtSessionOptions *o; OrtSession *s;
  OK( ort->CreateEnv( ORT_LOGGING_LEVEL_WARNING, "t", &env ) ); OK( ort->CreateSessionOptions( &o ) );
  OK( ort->SetIntraOpNumThreads( o, 2 ) ); OK( ort->DisableCpuMemArena( o ) );
  OK( ort->AddSessionConfigEntry( o, "mlas.disable_kleidiai", "1" ) );
  OK( ort->AddSessionConfigEntry( o, "session.disable_quant_qdq", "1" ) );
  if ( coreML ) { OK( ort->AddFreeDimensionOverrideByName( o, "batch", 1 ) );
    const char *k[] = { "MLComputeUnits", "ModelFormat" }, *v[] = { "CPUAndNeuralEngine", "NeuralNetwork" };
    OK( ort->SessionOptionsAppendExecutionProvider( o, "CoreML", k, v, 2 ) ); }
  double t = CFAbsoluteTimeGetCurrent( ); OK( ort->CreateSession( env, argv[1], o, &s ) );
  double load = CFAbsoluteTimeGetCurrent( ) - t, after = mb( NO ), peak = mb( YES );
  NSData *in = [NSData dataWithContentsOfFile:@( argv[3] )]; size_t n = in.length / 4, windows = n / 160000;
  OrtMemoryInfo *mi; OK( ort->CreateCpuMemoryInfo( OrtArenaAllocator, OrtMemTypeDefault, &mi ) );
  NSMutableData *out = [NSMutableData data]; double run = 0;
  for ( size_t w = 0; w < windows; w++ ) {
    int64_t shape[] = { 1, 160000 }; OrtValue *x, *y = NULL; const char *i[] = { "input" }, *u[] = { "output" };
    OK( ort->CreateTensorWithDataAsOrtValue( mi, (float *)in.bytes + w * 160000, 640000, shape, 2, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &x ) );
    t = CFAbsoluteTimeGetCurrent( ); OK( ort->Run( s, NULL, i, (const OrtValue *const *)&x, 1, u, 1, &y ) ); run += CFAbsoluteTimeGetCurrent( ) - t;
    float *p; OK( ort->GetTensorMutableData( y, (void **)&p ) ); [out appendBytes:p length:8436 * 4]; }
  [out writeToFile:@( argv[4] ) atomically:YES];
  printf( "RESULT %s %s ort %s load %.2fs footprint %.0f MB peak %.0f MB run %.0f ms\n", argv[1], argv[2], OrtGetApiBase( )->GetVersionString( ), load, after, peak, run / windows * 1000 );
} return 0; }
