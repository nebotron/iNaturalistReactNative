// Opens each model with the options the app gives it (AudioBirdId.m,
// ImageCropper.m) and compares its outputs with reference.py's:
//   run_models MODELS CASES [coreml CACHE]
// "coreml" opens audio_id and subject_detector on CoreML, as a phone's trials of
// them do. Exits 1 if a model doesn't open or run, or an output differs by more
// than it may.
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#include "onnxruntime_c_api.h"

static const OrtApi *ort;

static void check( OrtStatus *status, const char *what )
{
  if ( !status ) return;
  printf( "FAILED %s: %s\n", what, ort->GetErrorMessage( status ) );
  exit( 1 );
}

static float *readFloats( const char *dir, const char *name, size_t *count )
{
  char path[2048];
  snprintf( path, sizeof path, "%s/%s", dir, name );
  FILE *file = fopen( path, "rb" );
  if ( !file ) { printf( "FAILED to open %s\n", path ); exit( 1 ); }
  fseek( file, 0, SEEK_END );
  *count = (size_t)ftell( file ) / sizeof( float );
  rewind( file );
  float *values = malloc( *count * sizeof( float ) + 1 );
  if ( fread( values, sizeof( float ), *count, file ) != *count ) exit( 1 );
  fclose( file );
  return values;
}

// How many of the model's operations CoreML took, and how many the CPU did. None
// would make the comparison below one of the CPU with itself.
static void printProviders( const OrtSession *session, const char *model )
{
  const OrtEpAssignedSubgraph *const *parts;
  size_t partCount, coreML = 0, cpu = 0;
  check( ort->Session_GetEpGraphAssignmentInfo( session, &parts, &partCount ), "providers" );
  for ( size_t p = 0; p < partCount; p++ ) {
    const char *provider;
    const OrtEpAssignedNode *const *nodes;
    size_t count;
    check( ort->EpAssignedSubgraph_GetEpName( parts[p], &provider ), "provider" );
    check( ort->EpAssignedSubgraph_GetNodes( parts[p], &nodes, &count ), "nodes" );
    *( strstr( provider, "CoreML" ) ? &coreML : &cpu ) += count;
  }
  printf( "%s: %zu operations on CoreML in %zu parts with the CPU's %zu\n", model, coreML, partCount, cpu );
}

int main( int argc, char **argv )
{
  if ( argc < 3 ) { printf( "run_models MODELS CASES [coreml CACHE]\n" ); return 2; }
  int coreML = argc > 4 && !strcmp( argv[3], "coreml" );
  ort = OrtGetApiBase()->GetApi( ORT_API_VERSION );
  printf( "ONNX Runtime %s\n", OrtGetApiBase()->GetVersionString() );
  OrtEnv *env;
  check( ort->CreateEnv( ORT_LOGGING_LEVEL_WARNING, "verify", &env ), "env" );
  OrtMemoryInfo *memory;
  check( ort->CreateCpuMemoryInfo( OrtArenaAllocator, OrtMemTypeDefault, &memory ), "memory" );

  char path[2048], line[2048];
  snprintf( path, sizeof path, "%s/cases.txt", argv[2] );
  FILE *cases = fopen( path, "r" );
  if ( !cases ) { printf( "FAILED to open %s\n", path ); return 1; }
  int failed = 0, compared = 0;
  while ( fgets( line, sizeof line, cases ) ) {
    char *model = strtok( line, " \n" );
    if ( !model ) continue;
    char *inputName = strtok( NULL, " \n" ), *dims = strtok( NULL, " \n" );
    char *inputFile = strtok( NULL, " \n" );
    int isAudio = !strncmp( model, "audio", 5 );
    if ( coreML && !strcmp( model, "audio_geo" ) ) continue;
    const char *names[4];
    char *files[4];
    size_t outputs = 0;
    for ( char *pair; outputs < 4 && ( pair = strtok( NULL, " \n" ) ); outputs++ ) {
      names[outputs] = pair;
      files[outputs] = strchr( pair, '=' ) + 1;
      files[outputs][-1] = 0;
    }
    int64_t shape[8];
    size_t rank = 0;
    for ( char *d = dims; d && rank < 8; d = strchr( d, 'x' ) ? strchr( d, 'x' ) + 1 : NULL ) {
      shape[rank++] = atoll( d );
    }

    OrtSessionOptions *options;
    check( ort->CreateSessionOptions( &options ), "options" );
    check( ort->SetIntraOpNumThreads( options, 2 ), "threads" );
    check( ort->DisableCpuMemArena( options ), "arena" );
    check( ort->AddSessionConfigEntry( options, "mlas.disable_kleidiai", "1" ), "kleidiai" );
    if ( isAudio ) {
      check( ort->AddSessionConfigEntry( options, "session.disable_quant_qdq", "1" ), "qdq" );
    }
    if ( coreML ) {
      const char *keys[] = { "MLComputeUnits", "ModelFormat", "ModelCacheDirectory" };
      // What's cached is for one model at one size
      char cache[2048];
      snprintf( cache, sizeof cache, "%s/%s-%s", argv[4], model, dims );
      mkdir( cache, 0700 );
      const char *values[] = { "CPUAndNeuralEngine", "NeuralNetwork", cache };
      check( ort->AddSessionConfigEntry( options, "session.record_ep_graph_assignment_info", "1" ),
             "recording" );
      check( ort->AddFreeDimensionOverrideByName( options, "batch", 1 ), "batch" );
      if ( !isAudio ) {
        check( ort->AddFreeDimensionOverrideByName( options, "height", shape[2] ), "height" );
        check( ort->AddFreeDimensionOverrideByName( options, "width", shape[3] ), "width" );
      }
      check( ort->SessionOptionsAppendExecutionProvider( options, "CoreML", keys, values, 3 ),
             "CoreML" );
    }
    snprintf( path, sizeof path, "%s/%s.onnx", argv[1], model );
    OrtSession *session;
    check( ort->CreateSession( env, path, options, &session ), model );
    ort->ReleaseSessionOptions( options );
    if ( coreML ) printProviders( session, model );

    size_t count;
    float *input = readFloats( argv[2], inputFile, &count );
    OrtValue *value, *results[4] = { NULL };
    check( ort->CreateTensorWithDataAsOrtValue( memory, input, count * sizeof( float ), shape, rank,
             ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &value ), "input" );
    const char *inputNames[] = { inputName };
    check( ort->Run( session, NULL, inputNames, (const OrtValue *const *)&value, 1, names, outputs,
                     results ), model );
    for ( size_t o = 0; o < outputs; o++ ) {
      size_t expectedCount, actualCount;
      float *expected = readFloats( argv[2], files[o], &expectedCount ), *actual;
      OrtTensorTypeAndShapeInfo *info;
      check( ort->GetTensorTypeAndShape( results[o], &info ), "shape" );
      check( ort->GetTensorShapeElementCount( info, &actualCount ), "count" );
      ort->ReleaseTensorTypeAndShapeInfo( info );
      check( ort->GetTensorMutableData( results[o], (void **)&actual ), "data" );
      // The detector's first four rows are boxes, in pixels; all else is scores
      size_t boxes = isAudio ? 0 : expectedCount / 5 * 4;
      double score = 0, box = 0;
      int bad = actualCount != expectedCount;
      for ( size_t i = 0; i < expectedCount && !bad; i++ ) {
        double difference = fabs( (double)actual[i] - expected[i] );
        if ( isnan( actual[i] ) != isnan( expected[i] ) ) bad = 1;
        else if ( isnan( actual[i] ) ) continue;
        // On CoreML, only the boxes the app would use
        else if ( i < boxes && coreML && expected[boxes + i % ( boxes / 4 )] < 0.05 ) continue;
        else if ( i < boxes ) box = fmax( box, difference );
        else score = fmax( score, difference );
      }
      // CoreML's own arithmetic differs more; the app compares it on each phone
      bad = bad || score > ( coreML ? 0.05 : 0.005 ) || box > ( coreML ? 4 : 0.5 );
      printf( "%s %s %s %s: scores within %.6f, boxes within %.4f px\n", bad ? "FAILED" : "ok",
              model, dims, names[o], score, box );
      failed += bad;
      compared++;
      free( expected );
      ort->ReleaseValue( results[o] );
    }
    ort->ReleaseValue( value );
    ort->ReleaseSession( session );
    free( input );
  }
  printf( "%d outputs compared, %d failed\n", compared, failed );
  return failed || !compared;
}
