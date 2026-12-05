// Tests for ios/iNaturalistReactNative/AudioClipWriter.h, the Audio ID clip
// writer. Runs on a Mac without building the app: ios/tests/run.sh compiles
// it with clang and AddressSanitizer, and .github/workflows/native-tests-ios.yml
// runs it on every push that touches ios/.
//
// Build 2026.1204.050503 crashed while listening when two saves of one clip
// path overlapped: one writer's file failed to open and the next line
// dereferenced nil. These tests call the writer the ways the app does,
// concurrently and on its queue, and fail on a crash or a bad clip.

#import <AVFoundation/AVFoundation.h>
#import "AudioClipWriter.h"

static const double kSampleRate = 32000;
static int failures = 0;

#define CHECK( cond, ... ) do { \
  if ( !( cond ) ) { \
    failures++; \
    fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
    fprintf( stderr, __VA_ARGS__ ); \
    fprintf( stderr, "\n" ); \
  } \
} while ( 0 )

static NSString *tempDir( void )
{
  NSString *dir = [NSTemporaryDirectory( ) stringByAppendingPathComponent:
    [NSString stringWithFormat:@"clip-writer-test-%@", [NSUUID UUID].UUIDString]];
  [[NSFileManager defaultManager] createDirectoryAtPath:dir withIntermediateDirectories:YES
                                             attributes:nil error:nil];
  return dir;
}

// A 440 Hz tone, so the encoder has something real to encode
static NSData *tone( double seconds )
{
  AVAudioFrameCount frames = (AVAudioFrameCount)( seconds * kSampleRate );
  NSMutableData *data = [NSMutableData dataWithLength:frames * sizeof( float )];
  float *samples = (float *)data.mutableBytes;
  for ( AVAudioFrameCount i = 0; i < frames; i++ ) {
    samples[i] = 0.5f * sinf( 2 * (float)M_PI * 440 * i / (float)kSampleRate );
  }
  return data;
}

// The clip at `path` opens and holds about `seconds` of audio
static void checkClip( NSString *path, double seconds, const char *label )
{
  NSError *error = nil;
  AVAudioFile *file = [[AVAudioFile alloc] initForReading:[NSURL fileURLWithPath:path]
                                                    error:&error];
  CHECK( file != nil, "%s: clip doesn't open: %s", label,
         error.localizedDescription.UTF8String ?: "no error" );
  if ( !file ) return;
  double read = (double)file.length / file.fileFormat.sampleRate;
  // AAC pads to whole 1024-frame packets
  CHECK( fabs( read - seconds ) < 0.1, "%s: clip is %.3f s, expected %.3f s", label, read,
         seconds );
}

// Many saves of one path at once, as when later runs keep scoring a clip
// higher, put through ABClipQueue( ) as the app does: every one succeeds and
// the clip left behind is whole
static void testOverlappingSavesOnClipQueue( void )
{
  NSString *path = [tempDir( ) stringByAppendingPathComponent:@"clip.m4a"];
  NSData *samples = tone( 5 );
  AVAudioFrameCount frames = (AVAudioFrameCount)( samples.length / sizeof( float ) );
  dispatch_group_t group = dispatch_group_create( );
  __block int saved = 0;
  __block NSString *firstError = nil;
  NSObject *lock = [NSObject new];
  for ( int i = 0; i < 40; i++ ) {
    // Requested from many threads at once, as JS calls arrive
    dispatch_group_async( group, dispatch_get_global_queue( QOS_CLASS_USER_INITIATED, 0 ), ^{
      dispatch_group_enter( group );
      dispatch_async( ABClipQueue( ), ^{
        NSError *error = nil;
        BOOL ok = ABWriteClip( path, (const float *)samples.bytes, frames, kSampleRate, &error );
        @synchronized ( lock ) {
          if ( ok ) saved++;
          else if ( !firstError ) firstError = error.localizedDescription ?: @"no error";
        }
        dispatch_group_leave( group );
      } );
    } );
  }
  dispatch_group_wait( group, DISPATCH_TIME_FOREVER );
  CHECK( saved == 40, "overlapping saves on the clip queue: %d of 40 saved (%s)", saved,
         firstError.UTF8String ?: "" );
  checkClip( path, 5, "overlapping saves on the clip queue" );
}

// Saves of one path that do overlap, called straight from concurrent threads
// as the app did before: some may fail, but none may crash the process
static void testOverlappingSavesWithoutQueueDontCrash( void )
{
  NSString *dir = tempDir( );
  NSData *samples = tone( 5 );
  AVAudioFrameCount frames = (AVAudioFrameCount)( samples.length / sizeof( float ) );
  dispatch_group_t group = dispatch_group_create( );
  __block int saved = 0;
  __block int failed = 0;
  NSObject *lock = [NSObject new];
  for ( int round = 0; round < 10; round++ ) {
    NSString *path = [dir stringByAppendingPathComponent:
      [NSString stringWithFormat:@"clip-%d.m4a", round % 2]];
    for ( int i = 0; i < 16; i++ ) {
      dispatch_group_async( group, dispatch_get_global_queue( QOS_CLASS_UTILITY, 0 ), ^{
        NSError *error = nil;
        BOOL ok = ABWriteClip( path, (const float *)samples.bytes, frames, kSampleRate, &error );
        @synchronized ( lock ) {
          if ( ok ) saved++;
          else failed++;
        }
      } );
    }
  }
  dispatch_group_wait( group, DISPATCH_TIME_FOREVER );
  printf( "  unserialized overlapping saves: %d saved, %d failed, no crash\n", saved, failed );
  CHECK( saved + failed == 160, "unserialized overlapping saves: %d returned of 160",
         saved + failed );
}

// A file that can't be opened is reported, not a crash
static void testUnopenablePathFails( void )
{
  NSData *samples = tone( 1 );
  NSError *error = nil;
  BOOL ok = ABWriteClip( @"/dev/null/not-a-dir/clip.m4a", (const float *)samples.bytes,
                         (AVAudioFrameCount)( samples.length / sizeof( float ) ), kSampleRate,
                         &error );
  CHECK( !ok, "a clip at an unopenable path reported success" );
}

// Nothing to write is a failure or an empty clip, not a crash
static void testNoFrames( void )
{
  NSString *path = [tempDir( ) stringByAppendingPathComponent:@"empty.m4a"];
  float sample = 0;
  NSError *error = nil;
  ABWriteClip( path, &sample, 0, kSampleRate, &error );
}

// The clip saved is the audio passed in, at its length
static void testSavesWholeClip( void )
{
  NSString *path = [tempDir( ) stringByAppendingPathComponent:@"nested/dir/clip.m4a"];
  NSData *samples = tone( 15 );
  NSError *error = nil;
  BOOL ok = ABWriteClip( path, (const float *)samples.bytes,
                         (AVAudioFrameCount)( samples.length / sizeof( float ) ), kSampleRate,
                         &error );
  CHECK( ok, "saving a 15 s clip failed: %s", error.localizedDescription.UTF8String ?: "" );
  checkClip( path, 15, "a 15 s clip" );
}

int main( void )
{
  @autoreleasepool {
    struct { const char *name; void ( *run )( void ); } tests[] = {
      { "saves a whole clip, creating its folder", testSavesWholeClip },
      { "reports a path it can't open", testUnopenablePathFails },
      { "survives a clip with no frames", testNoFrames },
      { "saves every overlapping save on the clip queue", testOverlappingSavesOnClipQueue },
      { "doesn't crash on unserialized overlapping saves",
        testOverlappingSavesWithoutQueueDontCrash },
    };
    for ( size_t i = 0; i < sizeof( tests ) / sizeof( tests[0] ); i++ ) {
      int before = failures;
      printf( "%s\n", tests[i].name );
      tests[i].run( );
      printf( "  %s\n", failures == before ? "ok" : "FAILED" );
    }
  }
  printf( failures ? "%d check(s) failed\n" : "all passed\n", failures );
  return failures ? 1 : 0;
}
