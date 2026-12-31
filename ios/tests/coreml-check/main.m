#import <Foundation/Foundation.h>
#include <mach/mach.h>
#include <sys/resource.h>
extern int proc_pid_rusage( int, int, rusage_info_t * );
#import "AudioModelProviders.h"
static double footprint( void ) {
  task_vm_info_data_t i; mach_msg_type_number_t c = TASK_VM_INFO_COUNT;
  task_info( mach_task_self( ), TASK_VM_INFO, (task_info_t)&i, &c );
  return i.phys_footprint / 1048576.0;
}
static double peak( void ) {
  struct rusage_info_v4 r; proc_pid_rusage( getpid( ), RUSAGE_INFO_V4, (rusage_info_t *)&r ); return r.ri_lifetime_max_phys_footprint / 1048576.0;
}
static double written( void ) {
  struct rusage_info_v4 r; proc_pid_rusage( getpid( ), RUSAGE_INFO_V4, (rusage_info_t *)&r ); return r.ri_logical_writes / 1048576.0;
}
static double cpu( void ) {
  struct rusage u; getrusage( RUSAGE_SELF, &u );
  return u.ru_utime.tv_sec + u.ru_stime.tv_sec + ( u.ru_utime.tv_usec + u.ru_stime.tv_usec ) / 1e6;
}
#define CHECK( e ) do { OrtStatus *st_ = ( e ); if ( st_ ) { printf( "FAILED %s\n", ort->GetErrorMessage( st_ ) ); return 1; } } while ( 0 )
// main <model> <coreml 0/1> <input.f32> <out.f32>
int main( int argc, char **argv ) { @autoreleasepool {
  setbuf( stdout, NULL );
  const OrtApi *ort = OrtGetApiBase( )->GetApi( ORT_API_VERSION );
  OrtEnv *env = NULL; OrtSessionOptions *o = NULL; OrtSession *s = NULL;
  CHECK( ort->CreateEnv( ORT_LOGGING_LEVEL_WARNING, "t", &env ) );
  CHECK( ort->CreateSessionOptions( &o ) );
  ort->SetIntraOpNumThreads( o, 2 ); ort->DisableCpuMemArena( o );
  CHECK( ort->AddSessionConfigEntry( o, "mlas.disable_kleidiai", "1" ) );
  CHECK( ort->AddSessionConfigEntry( o, "session.disable_quant_qdq", "1" ) );
  CHECK( ort->AddFreeDimensionOverrideByName( o, "batch", 1 ) );
  CHECK( ort->AddSessionConfigEntry( o, AB_RECORD_PROVIDERS, "1" ) );
  if ( atoi( argv[2] ) ) {
    const char *k[] = { "MLComputeUnits", "ModelFormat", "ModelCacheDirectory" }, *v[] = { "CPUAndNeuralEngine", "NeuralNetwork", argc > 5 ? argv[5] : "" };
    CHECK( ort->SessionOptionsAppendExecutionProvider( o, "CoreML", k, v, argc > 5 ? 3 : 2 ) );
  }
  CFAbsoluteTime t = CFAbsoluteTimeGetCurrent( );
  CHECK( ort->CreateSession( env, argv[1], o, &s ) );
  printf( "load %.0f ms, %s\n", ( CFAbsoluteTimeGetCurrent( ) - t ) * 1000, ABModelProviders( ort, s ).UTF8String );
  printf( "load peak %.0f MB, now %.0f MB, wrote %.0f MB, %.0f CPU ms\n", peak( ), footprint( ), written( ), cpu( ) * 1000 );
  NSData *in = [NSData dataWithContentsOfFile:@( argv[3] )]; int windows = (int)( in.length / 4 / 160000 );
  OrtMemoryInfo *mi = NULL; CHECK( ort->CreateCpuMemoryInfo( OrtArenaAllocator, OrtMemTypeDefault, &mi ) );
  FILE *f = fopen( argv[4], "wb" ); int64_t dims[] = { 1, 160000 }; const char *ins[] = { "input" }, *outs[] = { "output", "frames" };
  double wall = 0, c0 = 0;
  for ( int w = 0; w < windows; w++ ) {
    if ( w == 1 ) { wall = CFAbsoluteTimeGetCurrent( ); c0 = cpu( ); }
    OrtValue *x = NULL, *y[2] = { NULL, NULL }; float *p = NULL;
    CHECK( ort->CreateTensorWithDataAsOrtValue( mi, (float *)in.bytes + w * 160000, 640000, dims, 2, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &x ) );
    CHECK( ort->Run( s, NULL, ins, (const OrtValue *const *)&x, 1, outs, 2, y ) );
    CHECK( ort->GetTensorMutableData( y[0], (void **)&p ) );
    fwrite( p, 4, 8436, f ); ort->ReleaseValue( x ); ort->ReleaseValue( y[0] ); ort->ReleaseValue( y[1] );
  }
  fclose( f );
  printf( "per run: %.0f ms, %.0f ms CPU; footprint %.0f MB\n", ( CFAbsoluteTimeGetCurrent( ) - wall ) * 1000 / ( windows - 1 ), ( cpu( ) - c0 ) * 1000 / ( windows - 1 ), footprint( ) );
} return 0; }
