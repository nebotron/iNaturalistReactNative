#import <Accelerate/Accelerate.h>
#import <AVFoundation/AVFoundation.h>
#import <CommonCrypto/CommonDigest.h>
#import <AudioToolbox/AudioToolbox.h>
#import <CoreHaptics/CoreHaptics.h>
#import <mach/mach.h>
#import <malloc/malloc.h>
#import <os/lock.h>
#import <UIKit/UIKit.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>
#import <React/RCTViewManager.h>
#import <UserNotifications/UserNotifications.h>
#include "onnxruntime_c_api.h"

#import "AudioClipWriter.h"
#import "AudioModelKeeper.h"
#import "AudioModelMemory.h"
#import "AudioModelProviders.h"
#import "AudioModelTrial.h"
#import "PowerProfile.h"

// Live bird identification by sound. Taps the microphone, resamples to
// 32 kHz mono, keeps the most recent 5 s in a sliding window, and every 2.5 s
// runs the bundled audio_id.onnx on it: BirdNET v3.0 (CC BY-SA 4.0, "Powered
// by BirdNET") cut down to the species iNaturalist has sound observations of,
// built by the scripts in scripts/bird_audio/birdnet. Scores go out only for the outputs JS asks for, and of
// those only the top one and any at or above JS's minimum score. Everything
// runs offline. The model contains its own
// spectrogram frontend, so the window goes in as raw samples and one
// probability per species comes out (multi-label: several birds can score
// high at once). Scores are emitted to JS as "AudioBirdIdScores".
// Listening continues with the app in the background (the "audio" background
// mode in Info.plist) and resumes after interruptions such as phone calls or
// other audio in the app (recording or playing a sound) stopping the engine.
// Restarts and their outcomes go to JS as "AudioBirdIdStatus" for the app log.

#define AB_SR       32000
#define AB_WIN      160000  // 5 s, BirdNET v3.0's input
#define AB_HIST     512000  // 16 s kept, for 15 s clips around a window saved up to 1 s late
// Run every 2.5 s of new audio, so each moment is scored in two windows. Every
// 1 s scored it in five for 2.5x the CPU; the model can't score each second
// once and stitch the results, because its spectrogram normalization,
// squeeze-excitation blocks and attention pooling all span the whole window.
#define AB_STEP     80000
#define AB_TRIAL_DEFAULT @"audioModelCoreMLTrial"
#define AB_FRAME_RUNS 16 // runs' frame logits kept, covering a 15 s context clip
#define AB_SPEC_HOP 400     // spectrogram columns, 80 per second
#define AB_SPEC_LOG2N 10
#define AB_SPEC_N   ( 1 << AB_SPEC_LOG2N ) // samples per FFT, 31.25 Hz bins
#define AB_SPEC_LO  8       // lowest bin shown, 250 Hz
#define AB_SPEC_H   376     // bins shown, up to 12 kHz
#define AB_SPEC_W   800     // columns shown, 10 s
// Footprint above which freed malloc memory is handed back to iOS, at most
// once per AB_RELIEF_EVERY s. The footprint still climbed in a sawtooth to
// the ~3 GB kill limit in long sessions after the spectrogram fix, with or
// without the spectrogram on screen (killed Nov 5 at 2854 MB). With the ORT
// arena off each run mallocs and frees its scratch tensors, which malloc may
// keep dirty rather than return; the event's malloc used/held figures show
// whether that's where the footprint goes.
#define AB_RELIEF_MB    1200
#define AB_RELIEF_EVERY 10
// The audio model is freed once nothing has used it for this long (see
// AudioModelKeeper.h). Long enough that going from listening to the history
// and back keeps it; opening it again took 0.4-0.8 s (Dec 25-27), and it holds
// 560-740 MB meanwhile.
#define AB_MODEL_IDLE_S 60

// Raises every sound the app plays, Audio ID clips and observation sounds
// alike, to the same loud RMS level (at most 40 dB of gain), and soft-limits
// the peaks this pushes past full scale with 0.95 * tanh( x / 0.95 ):
// unchanged when quiet, never past full scale. Loudness is the RMS of the
// loudest quarter of 100 ms blocks, so silence around a call (a long
// observation sound vs. a 5 s clip) doesn't change the level it plays at.
static void ABNormalize( AVAudioPCMBuffer *buffer )
{
  AVAudioChannelCount channels = buffer.format.channelCount;
  AVAudioFrameCount frames = buffer.frameLength;
  AVAudioFrameCount block = MAX( (AVAudioFrameCount)( buffer.format.sampleRate / 10 ), 1 );
  NSUInteger blocks = MAX( ( frames + block - 1 ) / block, 1 );
  float *energy = (float *)calloc( blocks, sizeof( float ) );
  float peak = 0;
  for ( AVAudioChannelCount c = 0; c < channels; c++ ) {
    float p = 0;
    vDSP_maxmgv( buffer.floatChannelData[c], 1, &p, frames );
    peak = MAX( peak, p );
    for ( NSUInteger b = 0; b * block < frames; b++ ) {
      float e = 0;
      vDSP_measqv( buffer.floatChannelData[c] + b * block, 1, &e,
                   MIN( block, frames - b * block ) );
      energy[b] = MAX( energy[b], e );
    }
  }
  vDSP_vsort( energy, blocks, -1 );
  NSUInteger loud = MAX( blocks / 4, 1 );
  float ms = 0;
  vDSP_meanv( energy, 1, &ms, loud );
  free( energy );
  float rms = sqrtf( ms );
  const float ceiling = 0.95f;
  float gain = peak > 0 && rms > 0 ? MIN( MAX( 0.89f / peak, 0.6f / rms ), 100.0f ) / ceiling : 1;
  int n = (int)frames;
  for ( AVAudioChannelCount c = 0; c < channels; c++ ) {
    float *d = buffer.floatChannelData[c];
    vDSP_vsmul( d, 1, &gain, d, 1, frames );
    vvtanhf( d, d, &n );
    vDSP_vsmul( d, 1, &ceiling, d, 1, frames );
  }
}

// The live spectrogram, shared between the module, which adds a column for
// every AB_SPEC_HOP new samples, and AudioSpectrogram views, which draw it.
// Intensities are kept in a ring of columns.
static os_unfair_lock abSpecLock = OS_UNFAIR_LOCK_INIT;
static uint8_t  abSpecLevel[AB_SPEC_W][AB_SPEC_H]; // 0..255, low frequencies first
static float    abSpecNoise[AB_SPEC_H];            // noise floor per bin, see ABSpectrogramColumn
static NSInteger abSpecCount;                      // columns added so far
// Live spectrogram views on screen, logged with the memory footprint.
static _Atomic int abSpecViews;

static void ABSpectrogramReset( void )
{
  os_unfair_lock_lock( &abSpecLock );
  memset( abSpecLevel, 0, sizeof( abSpecLevel ) );
  for ( int b = 0; b < AB_SPEC_H; b++ ) abSpecNoise[b] = NAN;
  abSpecCount = 0;
  os_unfair_lock_unlock( &abSpecLock );
}

// One column from the AB_SPEC_N samples at `frame`: power of a Hann-windowed
// FFT in dB, shaded by how far it stands above the background noise at that
// frequency, so calls stand out on white whatever the mic's level, and steady
// hiss, hum and low rumble drop out. `noise` tracks each bin's noise floor
// across calls (NAN until the first): it falls quickly and rises over a few
// seconds, so it follows the quieter moments rather than brief calls. Levels
// up to 10 dB above it are white, 45 dB above is black. Safe to call from any
// thread with its own `noise`.
static void ABSpectrogramColumn( const float *frame, float *noise, uint8_t *col )
{
  static FFTSetup fft;
  static float hann[AB_SPEC_N];
  static dispatch_once_t once;
  dispatch_once( &once, ^{
    fft = vDSP_create_fftsetup( AB_SPEC_LOG2N, kFFTRadix2 );
    vDSP_hann_window( hann, AB_SPEC_N, vDSP_HANN_DENORM );
  } );
  float re[AB_SPEC_N / 2], im[AB_SPEC_N / 2], power[AB_SPEC_N / 2];
  float windowed[AB_SPEC_N];
  vDSP_vmul( frame, 1, hann, 1, windowed, 1, AB_SPEC_N );
  DSPSplitComplex split = { re, im };
  vDSP_ctoz( (const DSPComplex *)windowed, 2, &split, 1, AB_SPEC_N / 2 );
  vDSP_fft_zrip( fft, &split, 1, AB_SPEC_LOG2N, FFT_FORWARD );
  vDSP_zvmags( &split, 1, power, 1, AB_SPEC_N / 2 );
  for ( int b = 0; b < AB_SPEC_H; b++ ) {
    // zrip doubles the DFT, so this matches a sine's amplitude^2 / 4.
    float db = 10 * log10f( power[AB_SPEC_LO + b] / ( AB_SPEC_N * AB_SPEC_N ) + 1e-12f );
    // Digital silence leaves the floor alone.
    if ( isnan( noise[b] ) ) noise[b] = db;
    else if ( db > -110 ) noise[b] += ( db > noise[b] ? 0.004f : 0.05f ) * ( db - noise[b] );
    noise[b] = MAX( noise[b], -100 );
    float v = ( db - noise[b] - 10 ) / 35;
    col[b] = v > 0 ? (uint8_t)( 255 * powf( MIN( 1, v ), 0.8f ) ) : 0;
  }
}

static void ABSpectrogramPush( const float *frame )
{
  uint8_t col[AB_SPEC_H];
  os_unfair_lock_lock( &abSpecLock );
  ABSpectrogramColumn( frame, abSpecNoise, col );
  NSInteger x = abSpecCount % AB_SPEC_W;
  memcpy( abSpecLevel[x], col, AB_SPEC_H );
  abSpecCount++;
  os_unfair_lock_unlock( &abSpecLock );
}

// Grayscale image of `width` columns of levels, low frequencies at the bottom.
static CGImageRef ABSpectrogramImage( const uint8_t *levels, NSInteger width )
{
  uint8_t *pixels = malloc( AB_SPEC_H * width );
  for ( NSInteger x = 0; x < width; x++ ) {
    for ( int y = 0; y < AB_SPEC_H; y++ ) {
      // Top row first.
      pixels[( AB_SPEC_H - 1 - y ) * width + x] =
        255 - ( levels ? levels[x * AB_SPEC_H + y] : 0 );
    }
  }
  CGColorSpaceRef space = CGColorSpaceCreateDeviceGray( );
  CGContextRef ctx = CGBitmapContextCreate( pixels, width, AB_SPEC_H, 8, width, space,
                                            kCGImageAlphaNone );
  CGImageRef image = CGBitmapContextCreateImage( ctx );
  CGContextRelease( ctx );
  CGColorSpaceRelease( space );
  free( pixels );
  return image;
}

// The sound in the file at `url` as AB_SR mono, as the model and spectrograms
// take it, or nil and an error.
static AVAudioPCMBuffer *ABReadMono( NSURL *url, NSError **error )
{
  AVAudioFile *file = [[AVAudioFile alloc] initForReading:url error:error];
  AVAudioPCMBuffer *buffer = file
    ? [[AVAudioPCMBuffer alloc] initWithPCMFormat:file.processingFormat
                                    frameCapacity:(AVAudioFrameCount)file.length]
    : nil;
  if ( !buffer || ![file readIntoBuffer:buffer error:error] ) return nil;
  AVAudioFormat *format = buffer.format;
  if ( format.sampleRate == AB_SR && format.channelCount == 1 ) return buffer;
  AVAudioFormat *mono = [[AVAudioFormat alloc] initWithCommonFormat:AVAudioPCMFormatFloat32
                                                         sampleRate:AB_SR channels:1
                                                        interleaved:NO];
  AVAudioConverter *converter = [[AVAudioConverter alloc] initFromFormat:format toFormat:mono];
  converter.downmix = YES;
  AVAudioPCMBuffer *out = [[AVAudioPCMBuffer alloc] initWithPCMFormat:mono
    // In doubles: frameLength * AB_SR in 32 bits wraps past about 3 s of audio.
    frameCapacity:(AVAudioFrameCount)ceil( (double)buffer.frameLength * AB_SR
                                           / format.sampleRate ) + 32];
  __block BOOL fed = NO;
  NSError *convertError = nil;
  [converter convertToBuffer:out error:&convertError
          withInputFromBlock:^AVAudioBuffer *( AVAudioPacketCount n,
                                               AVAudioConverterInputStatus *status ) {
    *status = fed ? AVAudioConverterInputStatus_EndOfStream
                  : AVAudioConverterInputStatus_HaveData;
    if ( fed ) return nil;
    fed = YES;
    return buffer;
  }];
  if ( convertError || out.frameLength == 0 ) {
    if ( error ) {
      *error = convertError ?: [NSError errorWithDomain:@"AudioBirdId" code:0
        userInfo:@{ NSLocalizedDescriptionKey: @"Could not convert the sound" }];
    }
    return nil;
  }
  return out;
}

@interface AudioBirdId : RCTEventEmitter <RCTBridgeModule, UNUserNotificationCenterDelegate>
@end

@implementation AudioBirdId {
  AVAudioEngine    *_engine;
  AVAudioConverter *_converter;
  AVAudioFormat    *_outFormat;
  float            *_window;
  float            *_modelWindow; // the last AB_WIN of _window, zeroed while muted
  NSInteger         _sinceRun;
  int64_t           _frames; // total samples received, to locate a run's window later
  NSInteger         _specPending;
  float             _level;
  BOOL              _busy;
  CFAbsoluteTime    _lastRelief; // inferQueue only
  dispatch_queue_t  _bufferQueue;
  dispatch_queue_t  _inferQueue;
  OrtEnv           *_env;
  OrtSession       *_session;
  NSArray<NSNumber *> *_outputs;
  // Bumped by start and setOutputs; each run's scores carry the one it ran
  // with, so JS can tell which outputs their indices are into.
  NSInteger         _outputsGeneration;
  // The last AB_FRAME_RUNS runs' per-frame logits, for finding a call's span:
  // @[windowFrame, float data (outputs x frames), frames per output]
  NSMutableArray<NSArray *> *_frameRuns;
  float             _minScore;
  OrtSession       *_geoSession;
  ABModelKeeper     _keeper; // inferQueue only: when _session can be freed
  BOOL              _ranSinceLoad; // inferQueue only: whether listening has run _session
  // inferQueue only: the model on CoreML, while it's compared with _session on
  // the CPU (AudioModelTrial.h). Nothing else runs it.
  OrtSession       *_trialSession;
  ABModelTrial      _trial;
  BOOL              _trialOpening;
  NSString         *_trialKey; // set while _session is one to compare with
  BOOL              _wantListening;
  dispatch_source_t _watchdog;
  CHHapticEngine   *_haptics;
  CFAbsoluteTime    _lastAudio;
  NSInteger         _restartFailures;
  BOOL              _playingClip;
  BOOL              _pausedForPlayback; // listening is stopped until playback ends
  CFAbsoluteTime    _muteUntil; // model input is zeroed until then, and while a clip plays
  AVAudioEngine    *_clipEngine;
  AVAudioPlayerNode *_clipNode;
  RCTPromiseResolveBlock _clipDone;
}

RCT_EXPORT_MODULE( );

+ (BOOL)requiresMainQueueSetup { return NO; }

- (NSArray<NSString *> *)supportedEvents { return @[@"AudioBirdIdScores", @"AudioBirdIdStatus", @"AudioBirdIdOpen"]; }

- (instancetype)init
{
  if ( ( self = [super init] ) ) {
    _window      = (float *)calloc( AB_HIST, sizeof( float ) );
    _modelWindow = (float *)calloc( AB_WIN, sizeof( float ) );
    // Both queues stay busy while listening, so their threads never idle long
    // enough to drain an autorelease pool; drain one per block instead.
    dispatch_queue_attr_t serial = dispatch_queue_attr_make_with_autorelease_frequency(
      DISPATCH_QUEUE_SERIAL, DISPATCH_AUTORELEASE_FREQUENCY_WORK_ITEM );
    _bufferQueue = dispatch_queue_create( "org.inat.audiobirdid.buffer", serial );
    _inferQueue  = dispatch_queue_create( "org.inat.audiobirdid.infer", serial );
    NSNotificationCenter *nc = [NSNotificationCenter defaultCenter];
    [nc addObserver:self selector:@selector( audioInterrupted: )
               name:AVAudioSessionInterruptionNotification object:nil];
    [nc addObserver:self selector:@selector( mediaServicesReset )
               name:AVAudioSessionMediaServicesWereResetNotification object:nil];
    [nc addObserver:self selector:@selector( willResignActive )
               name:UIApplicationWillResignActiveNotification object:nil];
    [nc addObserver:self selector:@selector( memoryWarning )
               name:UIApplicationDidReceiveMemoryWarningNotification object:nil];
  }
  return self;
}

- (void)dealloc
{
  [[NSNotificationCenter defaultCenter] removeObserver:self];
  [self stopEngine];
  const OrtApi *ort = OrtGetApiBase()->GetApi( ORT_API_VERSION );
  if ( _session ) ort->ReleaseSession( _session );
  if ( _trialSession ) ort->ReleaseSession( _trialSession );
  if ( _geoSession ) ort->ReleaseSession( _geoSession );
  if ( _env ) ort->ReleaseEnv( _env );
  free( _window );
  free( _modelWindow );
}

- (OrtSession *)openSession:(NSString *)path
{
  return [self openSession:path coreMLCache:nil error:NULL];
}

// With `coreMLCache`, a directory for what CoreML makes of the model, the parts of the model CoreML supports run there (on the
// Neural Engine, which draws far less power than two CPU cores), and the
// rest stay on the CPU. Only the NeuralNetwork format opens: MLProgram, with
// or without static input shapes, failed with an ORT initializer error on
// every build that tried it. Opening the model for the first time writes 195 MB
// to that directory; after that it opens from there. On failure, `errorMessage`
// says why.
- (OrtSession *)openSession:(NSString *)path coreMLCache:(NSString *)coreMLCache
                      error:(NSString **)errorMessage
{
  const OrtApi *ort = OrtGetApiBase()->GetApi( ORT_API_VERSION );
  OrtStatus *status = NULL;
  if ( !_env ) status = ort->CreateEnv( ORT_LOGGING_LEVEL_WARNING, "iNatAudio", &_env );
  OrtSessionOptions *opts = NULL;
  if ( !status ) status = ort->CreateSessionOptions( &opts );
  if ( status ) {
    if ( errorMessage ) *errorMessage = @( ort->GetErrorMessage( status ) );
    ort->ReleaseStatus( status );
    return NULL;
  }
  ort->SetIntraOpNumThreads( opts, 2 );
  // The arena keeps peak scratch memory for good; a smaller footprint makes
  // iOS less likely to kill the app in the background.
  ort->DisableCpuMemArena( opts );
  // KleidiAI's convolution (used where the CPU has SME) held 343-491 MB of
  // working buffers while listening (native_heap_profile, Dec 27). MLAS's own
  // runs the same model without them, as in ImageCropper.m's detector.
  status = ort->AddSessionConfigEntry( opts, "mlas.disable_kleidiai", "1" );
  if ( status ) ort->ReleaseStatus( status );
  // audio_id's encoder and audio_geo store their weights as int8
  // (scripts/onnx_weights.py). This lets ORT fold them back to fp32 while
  // loading, before CoreML takes its part of the graph; without it they'd be
  // dequantized every run. audio_id's per-species heads use their int4 weights
  // as they are (scripts/bird_audio/birdnet/compute_fp32.py).
  status = ort->AddSessionConfigEntry( opts, "session.disable_quant_qdq", "1" );
  if ( !status && coreMLCache ) {
    // Every run is one window, and a fixed batch lets the shape arithmetic
    // fold away, leaving CoreML larger static pieces of the graph.
    status = ort->AddFreeDimensionOverrideByName( opts, "batch", 1 );
    // For ABModelProviders
    if ( !status ) status = ort->AddSessionConfigEntry( opts, AB_RECORD_PROVIDERS, "1" );
    if ( !status ) {
      const char *keys[] = { "MLComputeUnits", "ModelFormat", "ModelCacheDirectory" };
      const char *values[] = { "CPUAndNeuralEngine", "NeuralNetwork",
                               coreMLCache.fileSystemRepresentation };
      status = ort->SessionOptionsAppendExecutionProvider( opts, "CoreML", keys, values, 3 );
    }
  }
  OrtSession *session = NULL;
  if ( !status ) status = ort->CreateSession( _env, [path UTF8String], opts, &session );
  ort->ReleaseSessionOptions( opts );
  if ( status ) {
    if ( errorMessage ) *errorMessage = @( ort->GetErrorMessage( status ) );
    ort->ReleaseStatus( status );
    return NULL;
  }
  return session;
}

// Where CoreML keeps what it makes of the model. ONNX Runtime doesn't check that it
// still fits, so each model and iOS version gets its own.
- (NSString *)coreMLCacheFor:(NSString *)key
{
  NSString *caches = NSSearchPathForDirectoriesInDomains( NSCachesDirectory, NSUserDomainMask, YES )
    .firstObject;
  return [[caches stringByAppendingPathComponent:@"audioModelCoreML"] stringByAppendingPathComponent:key];
}

- (void)deleteCoreMLCache
{
  [[NSFileManager defaultManager]
    removeItemAtPath:[self coreMLCacheFor:@"x"].stringByDeletingLastPathComponent error:nil];
}

// Names this model on this iOS version, for the outcome of its trial
- (NSString *)trialKeyFor:(NSString *)path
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

// The outcome of this phone's trial of CoreML, kept for one model and iOS version:
// "passed", "failed", or how many trials have started without one
- (NSString *)trialOutcome:(NSString *)key
{
  NSDictionary *saved = [[NSUserDefaults standardUserDefaults] dictionaryForKey:AB_TRIAL_DEFAULT];
  return [saved[@"key"] isEqual:key] ? saved[@"outcome"] : @"0";
}

- (void)saveTrialOutcome:(NSString *)outcome key:(NSString *)key
{
  [[NSUserDefaults standardUserDefaults] setObject:@{ @"key": key, @"outcome": outcome }
                                            forKey:AB_TRIAL_DEFAULT];
}

// inferQueue only. The model on CoreML if this phone's trial of it passed, else on
// the CPU, with a trial to come if there hasn't been one.
- (OrtSession *)openAudioModel:(NSString *)path
{
  CFAbsoluteTime t0 = CFAbsoluteTimeGetCurrent( );
  NSString *key = [self trialKeyFor:path];
  NSString *outcome = key ? [self trialOutcome:key] : @"failed";
  _trialKey = nil;
  // iOS clears caches when the phone is short of space. Making it again takes many
  // seconds, so that waits for another trial instead of holding up listening.
  if ( [outcome isEqual:@"passed"]
       && ![[NSFileManager defaultManager] fileExistsAtPath:[self coreMLCacheFor:key]] ) {
    outcome = @"0";
    [self saveTrialOutcome:outcome key:key];
  }
  if ( [outcome isEqual:@"passed"] ) {
    NSString *error = nil;
    OrtSession *session = [self openSession:path coreMLCache:[self coreMLCacheFor:key] error:&error];
    if ( session ) {
      NSString *providers = ABModelProviders( OrtGetApiBase()->GetApi( ORT_API_VERSION ), session );
      [self status:[NSString stringWithFormat:@"model provider coreml: load %.0f ms, %@",
                    ( CFAbsoluteTimeGetCurrent( ) - t0 ) * 1000, providers]];
      return session;
    }
    [self status:[NSString stringWithFormat:@"model provider cpu: CoreML failed to open: %@",
                  error ?: @"unknown"]];
    [self deleteCoreMLCache];
    [self saveTrialOutcome:@"1" key:key];
    return [self openSession:path];
  }
  OrtSession *session = [self openSession:path];
  [self status:[NSString stringWithFormat:@"model provider cpu: load %.0f ms, coreml trial %@",
                ( CFAbsoluteTimeGetCurrent( ) - t0 ) * 1000, outcome]];
  if ( session && ![outcome isEqual:@"failed"] ) _trialKey = key;
  return session;
}

// inferQueue only. Opens the model on CoreML to compare with, off the queue, since
// the first time takes many seconds and listening goes on meanwhile.
- (void)startTrial
{
  NSString *key = _trialKey;
  NSInteger starts = [self trialOutcome:key].integerValue;
  if ( starts >= AB_TRIAL_MAX_STARTS ) {
    [self endTrial:@"failed" because:@"unfinished too often"];
    return;
  }
  // Counted while it might end the app, and taken back if it's only cut short
  [self saveTrialOutcome:[@( starts + 1 ) stringValue] key:key];
  _trialOpening = YES;
  _trial = (ABModelTrial){ 0 };
  dispatch_async( dispatch_get_global_queue( QOS_CLASS_UTILITY, 0 ), ^{
    NSString *path = [[NSBundle mainBundle] pathForResource:@"audio_id" ofType:@"onnx"];
    NSString *cache = [self coreMLCacheFor:key];
    // Another model's or iOS version's
    if ( ![[NSFileManager defaultManager] fileExistsAtPath:cache] ) [self deleteCoreMLCache];
    [[NSFileManager defaultManager] createDirectoryAtPath:cache withIntermediateDirectories:YES
                                               attributes:nil error:nil];
    CFAbsoluteTime t0 = CFAbsoluteTimeGetCurrent( );
    NSString *error = nil;
    OrtSession *session = [self openSession:path coreMLCache:cache error:&error];
    double loadMs = ( CFAbsoluteTimeGetCurrent( ) - t0 ) * 1000;
    dispatch_async( self->_inferQueue, ^{
      self->_trialOpening = NO;
      if ( !session ) {
        self->_trialKey = key;
        [self endTrial:@"failed" because:error ?: @"didn't open"];
        return;
      }
      [self status:[NSString stringWithFormat:@"coreml trial: load %.0f ms, %@", loadMs,
                    ABModelProviders( OrtGetApiBase()->GetApi( ORT_API_VERSION ), session )]];
      self->_trialSession = session;
      // The model was released while this opened
      if ( !self->_trialKey ) [self cutTrialShort:key];
    } );
  } );
}

// inferQueue only
- (void)releaseTrialSession
{
  if ( _trialSession ) OrtGetApiBase()->GetApi( ORT_API_VERSION )->ReleaseSession( _trialSession );
  _trialSession = NULL;
}

// inferQueue only. The model was let go of before the trial had enough windows, so
// this start doesn't count.
- (void)cutTrialShort:(NSString *)key
{
  if ( !_trialSession ) return;
  [self releaseTrialSession];
  [self saveTrialOutcome:[@( MAX( [self trialOutcome:key].integerValue - 1, 0 ) ) stringValue] key:key];
}

// inferQueue only
- (void)endTrial:(NSString *)outcome because:(NSString *)reason
{
  [self saveTrialOutcome:outcome key:_trialKey ?: @""];
  [self releaseTrialSession];
  _trialKey = nil;
  if ( [outcome isEqual:@"failed"] ) [self deleteCoreMLCache];
  [self status:[NSString stringWithFormat:@"coreml trial %@: %@", outcome, reason]];
}

static double ABCpuMs( void )
{
  struct timespec t;
  clock_gettime( CLOCK_PROCESS_CPUTIME_ID, &t );
  return t.tv_sec * 1000.0 + t.tv_nsec / 1e6;
}

// inferQueue only. Runs a window the CPU has scored on CoreML as well, if there's a
// trial and the window has something in it.
- (void)tryWindow:(NSData *)window scores:(NSData *)cpu ms:(double)ms usedMs:(double)usedMs
{
  size_t count = cpu.length / sizeof( float );
  if ( !_trialKey || _trialOpening || !ABModelTrialWants( (const float *)cpu.bytes, count ) ) return;
  if ( !_trialSession ) {
    [self startTrial];
    return;
  }
  NSString *error = nil;
  CFAbsoluteTime t0 = CFAbsoluteTimeGetCurrent( );
  double used0 = ABCpuMs( );
  NSData *frames = nil;
  NSInteger frameCount = 0;
  NSData *coreML = [self run:_trialSession input:(const float *)window.bytes length:AB_WIN
                   inputName:"input" outputName:"output" outputs:_outputs
                      frames:&frames frameCount:&frameCount error:&error];
  if ( coreML.length != cpu.length ) {
    [self endTrial:@"failed" because:error ?: @"no scores"];
    return;
  }
  ABModelTrialAdd( &_trial, (const float *)cpu.bytes, (const float *)coreML.bytes, count );
  _trial.cpuMs += ms;
  _trial.cpuUsedMs += usedMs;
  _trial.coreMLMs += ( CFAbsoluteTimeGetCurrent( ) - t0 ) * 1000;
  _trial.coreMLUsedMs += ABCpuMs( ) - used0;
  ABTrialResult result = ABModelTrialResult( &_trial );
  if ( result == ABTrialGoing ) return;
  int n = _trial.windows;
  [self endTrial:result == ABTrialPassed ? @"passed" : @"failed"
         because:[NSString stringWithFormat:@"%d windows, mean largest diff %.4f%@, run %.0f ms (cpu %.0f), "
                  "CPU time %.0f ms (cpu %.0f)", n, _trial.diffs / n,
                  _trial.notANumber ? @" and NaN" : @"", _trial.coreMLMs / n, _trial.cpuMs / n,
                  _trial.coreMLUsedMs / n, _trial.cpuUsedMs / n]];
}

// Opens the audio model if it isn't open, and marks it in use: by listening,
// until stopListeningWithModel, or by a recorded sound being scored, until
// relinquishModel.
- (BOOL)loadModelForListening:(BOOL)listening
{
  __block BOOL ok = NO;
  dispatch_sync( _inferQueue, ^{
    if ( !self->_session ) {
      NSString *path = [[NSBundle mainBundle] pathForResource:@"audio_id" ofType:@"onnx"];
      ABMemory before = ABMemoryNow( );
      self->_session = path ? [self openAudioModel:path] : NULL;
      self->_ranSinceLoad = NO;
      if ( self->_session ) [self logMemory:"loaded" since:before];
    }
    ok = self->_session != NULL;
    if ( !ok ) return;
    if ( listening ) {
      ABModelKeeperStartListening( &self->_keeper );
    } else {
      ABModelKeeperAcquire( &self->_keeper );
    }
  } );
  return ok;
}

// inferQueue only. Frees the audio model AB_MODEL_IDLE_S from now unless
// something uses it in the meantime.
- (void)scheduleModelRelease:(uint64_t)generation
{
  dispatch_after( dispatch_time( DISPATCH_TIME_NOW, (int64_t)AB_MODEL_IDLE_S * NSEC_PER_SEC ),
                  _inferQueue, ^{
    if ( !ABModelKeeperShouldRelease( &self->_keeper, generation ) ) return;
    [self releaseModel:[NSString stringWithFormat:@"unused for %d s", AB_MODEL_IDLE_S]];
  } );
}

- (void)logMemory:(const char *)stage since:(ABMemory)before
{
  char line[160];
  ABMemoryLine( line, sizeof( line ), stage, before, ABMemoryNow( ) );
  [self status:@( line )];
}

// inferQueue only
- (void)releaseModel:(NSString *)reason
{
  if ( !_session ) return;
  ABMemory before = ABMemoryNow( );
  OrtGetApiBase()->GetApi( ORT_API_VERSION )->ReleaseSession( _session );
  _session = NULL;
  [self logMemory:"released" since:before];
  if ( _trialKey ) [self cutTrialShort:_trialKey];
  _trialKey = nil;
  [self status:[@"model released: " stringByAppendingString:reason]];
}

- (void)stopListeningWithModel
{
  dispatch_async( _inferQueue, ^{
    [self scheduleModelRelease:ABModelKeeperStopListening( &self->_keeper )];
  } );
}

// A recorded sound has been scored, or failed to be
- (void)relinquishModel
{
  dispatch_async( _inferQueue, ^{
    [self scheduleModelRelease:ABModelKeeperRelinquish( &self->_keeper )];
  } );
}

- (void)memoryWarning
{
  dispatch_async( _inferQueue, ^{
    if ( ABModelKeeperIdle( &self->_keeper ) ) [self releaseModel:@"memory warning"];
  } );
}

// The BirdNET geomodel's occurrence score for each of its species at a place
// and week (1-48, four per month).
RCT_EXPORT_METHOD( geo:( double )lat lng:( double )lng week:( double )week
                   resolver:( RCTPromiseResolveBlock )resolve
                   rejecter:( RCTPromiseRejectBlock )reject )
{
  dispatch_async( _inferQueue, ^{
    if ( !self->_geoSession ) {
      NSString *path = [[NSBundle mainBundle] pathForResource:@"audio_geo" ofType:@"onnx"];
      self->_geoSession = path ? [self openSession:path] : NULL;
    }
    float pos[3] = { (float)lat, (float)lng, (float)week };
    NSString *error = nil;
    NSData *probs = self->_geoSession
      ? [self run:self->_geoSession input:pos length:3 inputName:"input" outputName:"probabilities"
          outputs:nil error:&error]
      : nil;
    NSMutableArray *out = probs ? [NSMutableArray array] : nil;
    const float *p = (const float *)probs.bytes;
    for ( NSUInteger i = 0; i < probs.length / sizeof( float ); i++ ) [out addObject:@( p[i] )];
    // Used once per start; free its memory until the next.
    const OrtApi *ort = OrtGetApiBase()->GetApi( ORT_API_VERSION );
    if ( self->_geoSession ) ort->ReleaseSession( self->_geoSession );
    self->_geoSession = NULL;
    if ( out ) resolve( out ); else reject( @"geo", error ?: @"Could not load the geomodel", nil );
  } );
}

RCT_EXPORT_METHOD( start:( NSArray<NSNumber *> * )outputs
                   minScore:( double )minScore
                   resolver:( RCTPromiseResolveBlock )resolve
                   rejecter:( RCTPromiseRejectBlock )reject )
{
  __block NSInteger generation = 0;
  dispatch_sync( _inferQueue, ^{
    self->_outputs = [outputs copy];
    self->_outputsGeneration += 1;
    generation = self->_outputsGeneration;
    self->_frameRuns = [NSMutableArray array];
    self->_minScore = (float)minScore;
  } );
  ABSpectrogramReset( );
  if ( ![self loadModelForListening:YES] ) {
    reject( @"model", @"Could not load the audio model", nil );
    return;
  }
  [[AVAudioSession sharedInstance] requestRecordPermission:^( BOOL granted ) {
    if ( !granted ) {
      [self stopListeningWithModel];
      reject( @"permission", @"Microphone permission denied", nil );
      return;
    }
    dispatch_async( dispatch_get_main_queue(), ^{
      NSError *error = nil;
      self->_wantListening = YES;
      self->_pausedForPlayback = NO;
      if ( ![self startEngine:&error] ) {
        self->_wantListening = NO;
        [self stopListeningWithModel];
        reject( @"engine", error.localizedDescription ?: @"Could not start the microphone", error );
        return;
      }
      [self startWatchdog];
      INatPowerSetActivity( @"AudioIdListening", YES );
      AVAudioFormat *f = [self->_engine.inputNode outputFormatForBus:0];
      resolve( @{ @"sampleRate": @( f.sampleRate ), @"channels": @( f.channelCount ),
                  @"outputsGeneration": @( generation ) } );
    } );
  }];
}

// Changes which outputs the next runs score, while listening, and resolves
// with the generation their scores will carry. The runs' frames kept for
// timelines are dropped, since their rows are for the old outputs.
RCT_EXPORT_METHOD( setOutputs:( NSArray<NSNumber *> * )outputs
                   resolver:( RCTPromiseResolveBlock )resolve
                   rejecter:( RCTPromiseRejectBlock )reject )
{
  dispatch_async( _inferQueue, ^{
    self->_outputs = [outputs copy];
    self->_outputsGeneration += 1;
    self->_frameRuns = [NSMutableArray array];
    resolve( @( self->_outputsGeneration ) );
  } );
}

// Saves `seconds` (up to 16) of audio ending at sample `endFrame` (a run's
// windowFrame) as AAC at `path` (replacing any file there), for Audio ID's
// history of detections; 5 s ending at a run's windowFrame is its window.
RCT_EXPORT_METHOD( saveClip:( NSString * )path
                   seconds:( double )seconds
                   endFrame:( double )endFrame
                   resolver:( RCTPromiseResolveBlock )resolve
                   rejecter:( RCTPromiseRejectBlock )reject )
{
  dispatch_async( _bufferQueue, ^{
    NSInteger back = (NSInteger)MIN( MAX( self->_frames - (int64_t)endFrame, 0 ), AB_HIST );
    AVAudioFrameCount frames = (AVAudioFrameCount)MIN( MAX( seconds, 0 ) * AB_SR, AB_HIST - back );
    NSData *window = [NSData dataWithBytes:self->_window + AB_HIST - back - frames
                                    length:frames * sizeof( float )];
    dispatch_async( ABClipQueue( ), ^{
      NSError *error = nil;
      if ( ABWriteClip( path, (const float *)window.bytes, frames, AB_SR, &error ) ) {
        resolve( path );
        return;
      }
      reject( @"clip", error.localizedDescription ?: @"Could not save the clip", error );
    } );
  } );
}

// The mean per-frame logit of output `index` (its position in start's
// outputs) in each 1/3 s of the `seconds` before sample `endFrame`, over the
// recent runs whose windows cover it, or null where none do. The model scores
// 15 frames per 5 s window, so a call shows as a few bins above 0.
RCT_EXPORT_METHOD( timeline:( double )index
                   endFrame:( double )endFrame
                   seconds:( double )seconds
                   resolver:( RCTPromiseResolveBlock )resolve
                   rejecter:( RCTPromiseRejectBlock )reject )
{
  dispatch_async( _inferQueue, ^{
    NSInteger bins = MAX( (NSInteger)lround( seconds * 3 ), 1 );
    double binLen = AB_SR / 3.0, start = endFrame - bins * binLen;
    double *sum = (double *)calloc( bins, sizeof( double ) );
    int *count = (int *)calloc( bins, sizeof( int ) );
    for ( NSArray *r in self->_frameRuns ) {
      double end = [r[0] doubleValue];
      NSData *data = r[1];
      NSInteger t = [r[2] integerValue];
      if ( t <= 0 || ( (NSInteger)index + 1 ) * t * (NSInteger)sizeof( float ) > (NSInteger)data.length ) {
        continue;
      }
      const float *f = (const float *)data.bytes + (NSInteger)index * t;
      for ( NSInteger i = 0; i < t; i++ ) {
        double center = end - AB_WIN + ( i + 0.5 ) * AB_WIN / t;
        NSInteger b = (NSInteger)floor( ( center - start ) / binLen );
        if ( b < 0 || b >= bins ) continue;
        sum[b] += f[i];
        count[b]++;
      }
    }
    NSMutableArray *out = [NSMutableArray arrayWithCapacity:bins];
    for ( NSInteger b = 0; b < bins; b++ ) {
      [out addObject:count[b] ? @( sum[b] / count[b] ) : [NSNull null]];
    }
    free( sum );
    free( count );
    resolve( out );
  } );
}

// Saves `from` to `to` seconds of the clip at `path` as a new clip at `outPath`.
RCT_EXPORT_METHOD( trimClip:( NSString * )path
                   from:( double )from
                   to:( double )to
                   outPath:( NSString * )outPath
                   resolver:( RCTPromiseResolveBlock )resolve
                   rejecter:( RCTPromiseRejectBlock )reject )
{
  dispatch_async( ABClipQueue( ), ^{
    NSError *error = nil;
    AVAudioFile *file = [[AVAudioFile alloc] initForReading:[NSURL fileURLWithPath:path]
                                                      error:&error];
    AVAudioPCMBuffer *buffer = file
      ? [[AVAudioPCMBuffer alloc] initWithPCMFormat:file.processingFormat
                                      frameCapacity:(AVAudioFrameCount)file.length]
      : nil;
    if ( !buffer || ![file readIntoBuffer:buffer error:&error] ) {
      reject( @"clip", error.localizedDescription ?: @"Could not read the clip", error );
      return;
    }
    AVAudioFramePosition f0 = MIN( (AVAudioFramePosition)MAX( from * AB_SR, 0 ), buffer.frameLength );
    AVAudioFramePosition f1 = MAX( MIN( (AVAudioFramePosition)( to * AB_SR ), buffer.frameLength ), f0 );
    if ( f1 > f0 && ABWriteClip( outPath, buffer.floatChannelData[0] + f0,
                                 (AVAudioFrameCount)( f1 - f0 ), AB_SR, &error ) ) {
      resolve( outPath );
    } else {
      reject( @"clip", error.localizedDescription ?: @"Could not trim the clip", error );
    }
  } );
}

// Writes a copy of the sound at `uri` (a file path or URL, downloaded if
// remote), normalized by ABNormalize, and resolves its path, so other players
// play at the same level as clips. Copies are reused. They live in the image
// cache's folder (remoteImageCachePath in appConstants/paths.ts), so its size
// limit covers both and trimRemoteImageCache removes whichever was used least
// recently. Nuke only looks up its own files there, which have no extension.
RCT_EXPORT_METHOD( normalizeSound:( NSString * )uri
                   resolver:( RCTPromiseResolveBlock )resolve
                   rejecter:( RCTPromiseRejectBlock )reject )
{
  NSData *key = [uri dataUsingEncoding:NSUTF8StringEncoding];
  unsigned char digest[CC_SHA1_DIGEST_LENGTH];
  CC_SHA1( key.bytes, (CC_LONG)key.length, digest );
  NSMutableString *name = [NSMutableString string];
  for ( int i = 0; i < CC_SHA1_DIGEST_LENGTH; i++ ) [name appendFormat:@"%02x", digest[i]];
  NSString *dir = [NSSearchPathForDirectoriesInDomains( NSCachesDirectory, NSUserDomainMask, YES )
                     .firstObject stringByAppendingPathComponent:@"com.github.kean.Nuke.DataCache"];
  NSString *outPath = [[dir stringByAppendingPathComponent:name]
                         stringByAppendingPathExtension:@"caf"];
  NSFileManager *fm = [NSFileManager defaultManager];
  if ( [fm fileExistsAtPath:outPath] ) {
    // Marks it as used, as our faster-image patch does for images
    [fm setAttributes:@{ NSFileModificationDate: [NSDate date] } ofItemAtPath:outPath error:nil];
    resolve( [NSURL fileURLWithPath:outPath].absoluteString );
    return;
  }
  [self withLocalSound:uri name:name done:^( NSURL *source, NSError *error ) {
    if ( !source ) {
      reject( @"sound", error.localizedDescription ?: @"Could not load the sound", error );
      return;
    }
    AVAudioFile *file = [[AVAudioFile alloc] initForReading:source error:&error];
    AVAudioPCMBuffer *buffer = file
      ? [[AVAudioPCMBuffer alloc] initWithPCMFormat:file.processingFormat
                                      frameCapacity:(AVAudioFrameCount)file.length]
      : nil;
    if ( !buffer || ![file readIntoBuffer:buffer error:&error] ) {
      reject( @"sound", error.localizedDescription ?: @"Could not read the sound", error );
      return;
    }
    ABNormalize( buffer );
    [fm createDirectoryAtPath:dir withIntermediateDirectories:YES attributes:nil error:nil];
    // Named .caf too, as AVAudioFile picks the container by extension
    NSString *tmpPath = [dir stringByAppendingPathComponent:
      [name stringByAppendingString:@"-tmp.caf"]];
    BOOL written = ABWritePlaybackCopy( tmpPath, buffer, &error );
    if ( !written || ![fm moveItemAtPath:tmpPath toPath:outPath error:&error] ) {
      [fm removeItemAtPath:tmpPath error:nil];
      reject( @"sound", error.localizedDescription ?: @"Could not write the sound", error );
      return;
    }
    resolve( [NSURL fileURLWithPath:outPath].absoluteString );
  }];
}

// Calls `done` off the main thread with a local file URL for the sound at `uri`
// (a file path or URL, downloaded to a temporary file named `name` if remote,
// deleted when `done` returns), or nil and an error.
- (void)withLocalSound:(NSString *)uri name:(NSString *)name
                  done:(void ( ^ )( NSURL *, NSError * ))done
{
  NSFileManager *fm = [NSFileManager defaultManager];
  NSURL *url = [uri hasPrefix:@"/"] ? [NSURL fileURLWithPath:uri] : [NSURL URLWithString:uri];
  if ( !url ) {
    done( nil, [NSError errorWithDomain:@"AudioBirdId" code:0
                               userInfo:@{ NSLocalizedDescriptionKey: @"Invalid sound URI" }] );
  } else if ( url.isFileURL ) {
    dispatch_async( dispatch_get_global_queue( QOS_CLASS_USER_INITIATED, 0 ), ^{
      done( url, nil );
    } );
  } else {
    [[[NSURLSession sharedSession] downloadTaskWithURL:url
      completionHandler:^( NSURL *location, NSURLResponse *response, NSError *error ) {
      if ( !location ) {
        done( nil, error );
        return;
      }
      // Counted by NetworkStats.h
      [[NSNotificationCenter defaultCenter] postNotificationName:@"INatNetworkTaskFinished"
        object:nil
        userInfo:@{
          @"source": @"native",
          @"url": url,
          @"bytes": @( [fm attributesOfItemAtPath:location.path error:nil].fileSize ),
        }];
      // The download is deleted when this returns, and AVAudioFile reads by extension
      NSString *ext = url.pathExtension.length > 0 ? url.pathExtension : @"m4a";
      NSURL *local = [NSURL fileURLWithPath:[NSTemporaryDirectory( )
        stringByAppendingPathComponent:[name stringByAppendingPathExtension:ext]]];
      [fm removeItemAtURL:local error:nil];
      if ( ![fm moveItemAtURL:location toURL:local error:&error] ) {
        done( nil, error );
        return;
      }
      done( local, nil );
      [fm removeItemAtURL:local error:nil];
    }] resume];
  }
}

// Scores a recorded sound (as normalizeSound takes it) with the Audio ID model
// for `outputs` (as start takes them): each output's best score over 5 s
// windows every 2.5 s, the last ending at the sound's end, and a sound shorter
// than a window padded with silence.
RCT_EXPORT_METHOD( scoreSound:( NSString * )uri
                   outputs:( NSArray<NSNumber *> * )outputs
                   resolver:( RCTPromiseResolveBlock )resolve
                   rejecter:( RCTPromiseRejectBlock )reject )
{
  if ( ![self loadModelForListening:NO] ) {
    reject( @"model", @"Could not load the audio model", nil );
    return;
  }
  // The model stays loaded until this settles, one way or the other
  RCTPromiseResolveBlock outerResolve = resolve;
  RCTPromiseRejectBlock outerReject = reject;
  resolve = ^( id result ) {
    [self relinquishModel];
    outerResolve( result );
  };
  reject = ^( NSString *code, NSString *message, NSError *error ) {
    [self relinquishModel];
    outerReject( code, message, error );
  };
  NSString *name = [NSUUID UUID].UUIDString;
  [self withLocalSound:uri name:name done:^( NSURL *source, NSError *error ) {
    AVAudioPCMBuffer *out = source ? ABReadMono( source, &error ) : nil;
    if ( !out ) {
      reject( @"sound", error.localizedDescription ?: @"Could not read the sound", error );
      return;
    }
    NSInteger n = out.frameLength;
    NSInteger length = MAX( n, (NSInteger)AB_WIN );
    float *samples = (float *)calloc( length, sizeof( float ) );
    memcpy( samples, out.floatChannelData[0], n * sizeof( float ) );
    float *best = (float *)calloc( outputs.count, sizeof( float ) );
    NSString *inferError = nil;
    BOOL ran = NO;
    for ( NSInteger start = 0; ; start += AB_WIN / 2 ) {
      BOOL last = start + AB_WIN >= length;
      if ( last ) start = length - AB_WIN;
      // ONNX Runtime sessions can run on several threads at once, so live
      // listening carries on meanwhile.
      NSData *probs = [self run:self->_session input:samples + start length:AB_WIN
                      inputName:"input" outputName:"output" outputs:outputs
                          error:&inferError];
      if ( !probs ) break;
      ran = YES;
      const float *p = (const float *)probs.bytes;
      for ( NSUInteger i = 0; i < outputs.count; i++ ) best[i] = MAX( best[i], p[i] );
      if ( last ) break;
    }
    NSMutableArray *scores = [NSMutableArray arrayWithCapacity:outputs.count];
    for ( NSUInteger i = 0; i < outputs.count; i++ ) [scores addObject:@( best[i] )];
    free( samples );
    free( best );
    if ( ran && !inferError ) resolve( scores );
    else reject( @"model", inferError ?: @"Could not score the sound", nil );
  }];
}

// What timeline gives, for a clip or any recorded sound at `uri` (as
// normalizeSound takes it): in each 1/3 s, the highest mean per-frame logit
// any of `outputs` (as start takes them) reaches there, so for one output its
// timeline, and for many, how sure the model is of the likeliest of them at
// each moment. Windows are 5 s every 2.5 s, the last ending at the sound's
// end, and a sound shorter than a window is padded with silence. A 15 s clip
// takes 5 runs.
RCT_EXPORT_METHOD( clipTimeline:( NSString * )uri
                   outputs:( NSArray<NSNumber *> * )outputs
                   resolver:( RCTPromiseResolveBlock )resolve
                   rejecter:( RCTPromiseRejectBlock )reject )
{
  if ( ![self loadModelForListening:NO] ) {
    reject( @"model", @"Could not load the audio model", nil );
    return;
  }
  // The model stays loaded until this settles, one way or the other
  RCTPromiseResolveBlock outerResolve = resolve;
  RCTPromiseRejectBlock outerReject = reject;
  resolve = ^( id result ) {
    [self relinquishModel];
    outerResolve( result );
  };
  reject = ^( NSString *code, NSString *message, NSError *error ) {
    [self relinquishModel];
    outerReject( code, message, error );
  };
  if ( outputs.count == 0 ) {
    resolve( @[] );
    return;
  }
  NSString *name = [NSUUID UUID].UUIDString;
  [self withLocalSound:uri name:name done:^( NSURL *source, NSError *error ) {
    AVAudioPCMBuffer *buffer = source ? ABReadMono( source, &error ) : nil;
    if ( !buffer || buffer.frameLength == 0 ) {
      reject( @"clip", error.localizedDescription ?: @"Could not read the clip", error );
      return;
    }
    NSInteger n = buffer.frameLength, length = MAX( n, (NSInteger)AB_WIN );
    float *samples = (float *)calloc( length, sizeof( float ) );
    memcpy( samples, buffer.floatChannelData[0], n * sizeof( float ) );
    double binLen = AB_SR / 3.0;
    NSInteger bins = MAX( (NSInteger)lround( n / binLen ), 1 );
    NSInteger rows = (NSInteger)outputs.count;
    // Sums per output for the bins a window can still reach, in a ring of
    // `slots`, so a long sound needs no more than a short one: a bin is done
    // once a window starts past it, since no later window starts earlier.
    NSInteger slots = (NSInteger)ceil( AB_WIN / binLen ) + 3;
    float *sum = (float *)calloc( rows * slots, sizeof( float ) );
    int *count = (int *)calloc( slots, sizeof( int ) );
    __block NSInteger done = 0;
    NSMutableArray *logits = [NSMutableArray arrayWithCapacity:bins];
    void ( ^finish )( NSInteger ) = ^( NSInteger upTo ) {
      for ( ; done < MIN( upTo, bins ); done++ ) {
        NSInteger slot = done % slots;
        if ( !count[slot] ) {
          [logits addObject:[NSNull null]];
          continue;
        }
        float top = -INFINITY;
        for ( NSInteger k = 0; k < rows; k++ ) {
          top = MAX( top, sum[k * slots + slot] );
          sum[k * slots + slot] = 0;
        }
        [logits addObject:@( top / count[slot] )];
        count[slot] = 0;
      }
    };
    NSString *inferError = nil;
    BOOL ran = NO;
    for ( NSInteger start = 0; ; start += AB_WIN / 2 ) {
      BOOL last = start + AB_WIN >= length;
      if ( last ) start = length - AB_WIN;
      finish( (NSInteger)floor( start / binLen ) );
      NSData *frames = nil;
      NSInteger t = 0;
      NSData *probs = [self run:self->_session input:samples + start length:AB_WIN
                      inputName:"input" outputName:"output" outputs:outputs
                         frames:&frames frameCount:&t error:&inferError];
      if ( !probs || !frames || t <= 0
           || (NSInteger)frames.length < rows * t * (NSInteger)sizeof( float ) ) {
        break;
      }
      ran = YES;
      const float *f = (const float *)frames.bytes;
      for ( NSInteger i = 0; i < t; i++ ) {
        NSInteger bin = (NSInteger)floor( ( start + ( i + 0.5 ) * AB_WIN / t ) / binLen );
        if ( bin < done || bin >= bins ) continue;
        NSInteger slot = bin % slots;
        for ( NSInteger k = 0; k < rows; k++ ) sum[k * slots + slot] += f[k * t + i];
        count[slot]++;
      }
      if ( last ) break;
    }
    finish( bins );
    free( samples );
    free( sum );
    free( count );
    if ( ran && !inferError ) resolve( logits );
    else reject( @"model", inferError ?: @"Could not score the clip", nil );
  }];
}

// Plays a clip, resolving when it ends or is stopped. Measurement mode records
// without gain control, so clips are quiet; this raises them in memory with
// ABNormalize, leaving the file untouched.
RCT_EXPORT_METHOD( playClip:( NSString * )path
                   resolver:( RCTPromiseResolveBlock )resolve
                   rejecter:( RCTPromiseRejectBlock )reject )
{
  [self playClip:path from:0 to:-1 resolve:resolve reject:reject];
}

// Plays the clip from `from` to `to` seconds in; a negative `to` plays to the end.
RCT_EXPORT_METHOD( playClipRange:( NSString * )path
                   from:( double )from
                   to:( double )to
                   resolver:( RCTPromiseResolveBlock )resolve
                   rejecter:( RCTPromiseRejectBlock )reject )
{
  [self playClip:path from:from to:to resolve:resolve reject:reject];
}

- (void)playClip:(NSString *)path from:(double)from to:(double)to
         resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  dispatch_async( dispatch_get_main_queue(), ^{
    [self stopClipPlayback];
    NSError *error = nil;
    AVAudioFile *file = [[AVAudioFile alloc] initForReading:[NSURL fileURLWithPath:path]
                                                      error:&error];
    AVAudioPCMBuffer *buffer = file
      ? [[AVAudioPCMBuffer alloc] initWithPCMFormat:file.processingFormat
                                      frameCapacity:(AVAudioFrameCount)file.length]
      : nil;
    if ( !buffer || ![file readIntoBuffer:buffer error:&error] ) {
      reject( @"clip", error.localizedDescription ?: @"Could not read the clip", error );
      return;
    }
    AVAudioChannelCount channels = buffer.format.channelCount;
    double rate = buffer.format.sampleRate;
    AVAudioFramePosition f0 = MIN( (AVAudioFramePosition)MAX( from * rate, 0 ), buffer.frameLength );
    AVAudioFramePosition f1 = to < 0
      ? buffer.frameLength
      : MAX( MIN( (AVAudioFramePosition)( to * rate ), buffer.frameLength ), f0 );
    if ( f0 > 0 || f1 < buffer.frameLength ) {
      AVAudioPCMBuffer *range = [[AVAudioPCMBuffer alloc]
        initWithPCMFormat:buffer.format frameCapacity:(AVAudioFrameCount)MAX( f1 - f0, 1 )];
      range.frameLength = (AVAudioFrameCount)( f1 - f0 );
      for ( AVAudioChannelCount c = 0; c < channels; c++ ) {
        memcpy( range.floatChannelData[c], buffer.floatChannelData[c] + f0,
                ( f1 - f0 ) * sizeof( float ) );
      }
      buffer = range;
    }
    ABNormalize( buffer );
    [self usePlaybackSession];
    [[AVAudioSession sharedInstance] setActive:YES error:nil];
    AVAudioEngine *engine = [AVAudioEngine new];
    AVAudioPlayerNode *node = [AVAudioPlayerNode new];
    [engine attachNode:node];
    [engine connect:node to:engine.mainMixerNode format:buffer.format];
    if ( ![engine startAndReturnError:&error] ) {
      reject( @"clip", error.localizedDescription ?: @"Could not play the clip", error );
      [self resumeAfterPlayback];
      return;
    }
    self->_clipEngine = engine;
    self->_clipNode = node;
    self->_clipDone = resolve;
    [node scheduleBuffer:buffer atTime:nil options:0
      completionCallbackType:AVAudioPlayerNodeCompletionDataPlayedBack
           completionHandler:^( AVAudioPlayerNodeCompletionCallbackType type ) {
      dispatch_async( dispatch_get_main_queue(), ^{
        if ( self->_clipNode == node ) [self stopClipPlayback];
      } );
    }];
    // A change of output (e.g. unplugged headphones) stops the engine, and the
    // buffer may then never report completing, which would leave listening paused.
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector( clipConfigurationChanged: )
                                                 name:AVAudioEngineConfigurationChangeNotification
                                               object:engine];
    [node play];
    double limit = buffer.frameLength / rate + 2;
    dispatch_after( dispatch_time( DISPATCH_TIME_NOW, (int64_t)( limit * NSEC_PER_SEC ) ),
                    dispatch_get_main_queue(), ^{
      if ( self->_clipNode == node ) [self stopClipPlayback];
    } );
    AVAudioSessionPortDescription *port =
      [AVAudioSession sharedInstance].currentRoute.outputs.firstObject;
    [self status:[NSString stringWithFormat:@"clip playing through %@, category %@",
                  port.portType ?: @"nothing", [AVAudioSession sharedInstance].category]];
  } );
}

- (void)clipConfigurationChanged:(NSNotification *)note
{
  dispatch_async( dispatch_get_main_queue(), ^{
    if ( note.object != self->_clipEngine || self->_clipEngine.isRunning ) return;
    if ( [self->_clipEngine startAndReturnError:nil] ) {
      [self->_clipNode play];
      return;
    }
    [self stopClipPlayback];
  } );
}

// The record category listening needs prefers the phone's speaker and offers
// fewer outputs, so sounds could skip connected headphones. The Playback
// category always follows the output the user chose. It can't record, so
// listening pauses; the model ignores the mic during playback anyway.
- (void)usePlaybackSession
{
  // The mic can't be restarted from the background, so don't stop it there.
  if ( _engine
       && [UIApplication sharedApplication].applicationState != UIApplicationStateActive ) return;
  if ( _engine ) {
    _pausedForPlayback = YES;
    [self teardownEngine];
  }
  AVAudioSession *session = [AVAudioSession sharedInstance];
  if ( ![session.category isEqualToString:AVAudioSessionCategoryPlayback] ) {
    [session setCategory:AVAudioSessionCategoryPlayback mode:AVAudioSessionModeDefault
                 options:0 error:nil];
  }
}

// Goes back to listening once nothing is playing. The short wait lets a
// player library release the audio session first, which would stop the mic,
// and avoids restarting it between two sounds.
- (void)resumeAfterPlayback
{
  if ( !_pausedForPlayback ) return;
  dispatch_after( dispatch_time( DISPATCH_TIME_NOW, NSEC_PER_SEC * 3 / 10 ),
                  dispatch_get_main_queue(), ^{
    if ( self->_pausedForPlayback && !self->_playingClip && !self->_clipNode ) {
      [self resumeListeningNow:@"playback"];
    }
  } );
}

- (void)resumeListeningNow:(NSString *)reason
{
  _pausedForPlayback = NO;
  [self restart:reason];
}

// Take the mic back while iOS still allows it: it can't be started once the
// app is in the background, where listening is meant to continue.
- (void)willResignActive
{
  dispatch_block_t resume = ^{
    if ( !self->_pausedForPlayback ) return;
    [self stopClipPlayback];
    [self resumeListeningNow:@"leaving the app during playback"];
  };
  if ( NSThread.isMainThread ) resume( );
  else dispatch_async( dispatch_get_main_queue(), resume );
}

RCT_EXPORT_METHOD( stopClip )
{
  dispatch_async( dispatch_get_main_queue(), ^{ [self stopClipPlayback]; } );
}

- ( void )stopClipPlayback
{
  AVAudioPlayerNode *node = _clipNode;
  AVAudioEngine *engine = _clipEngine;
  RCTPromiseResolveBlock done = _clipDone;
  _clipNode = nil;
  _clipEngine = nil;
  _clipDone = nil;
  if ( engine ) {
    [[NSNotificationCenter defaultCenter] removeObserver:self
                                                    name:AVAudioEngineConfigurationChangeNotification
                                                  object:engine];
  }
  [node stop];
  [engine stop];
  if ( done ) done( nil );
  [self resumeAfterPlayback];
}

RCT_EXPORT_METHOD( stop )
{
  dispatch_async( dispatch_get_main_queue(), ^{
    self->_wantListening = NO;
    self->_pausedForPlayback = NO;
    if ( self->_watchdog ) dispatch_source_cancel( self->_watchdog );
    self->_watchdog = nil;
    [self stopEngine];
    INatPowerSetActivity( @"AudioIdListening", NO );
    [self stopListeningWithModel];
  } );
}

// The phone's own vibration and sound playback reach the mic and get
// identified as birds, so the model's input is zeroed while they play. Echo
// cancellation would need iOS voice processing, which also applies speech
// noise suppression and gain control that distort bird calls.
- (void)muteFor:(double)seconds
{
  CFAbsoluteTime until = CFAbsoluteTimeGetCurrent( ) + seconds;
  dispatch_async( _bufferQueue, ^{ self->_muteUntil = MAX( self->_muteUntil, until ); } );
}

// Tells the module when any player in the app starts and stops, so listening
// pauses meanwhile. Where the mic has to stay on (in the background), sounds
// play in the record category's default mode, since measurement mode is far
// quieter through the speaker.
RCT_EXPORT_METHOD( setPlayingClip:( BOOL )playing )
{
  dispatch_async( dispatch_get_main_queue(), ^{
    // The tail covers speaker latency and the playback listener reporting the end late.
    if ( self->_playingClip && !playing ) [self muteFor:1];
    self->_playingClip = playing;
    AVAudioSession *session = [AVAudioSession sharedInstance];
    if ( playing ) [self usePlaybackSession];
    else [self resumeAfterPlayback];
    if ( [session.category isEqualToString:AVAudioSessionCategoryPlayAndRecord] ) {
      [session setMode:playing ? AVAudioSessionModeDefault : AVAudioSessionModeMeasurement
                 error:nil];
    }
  } );
}

// Vibrates for a detection. Core Haptics ignores the silent switch but iOS
// stops it once the app leaves the foreground, so the background uses the
// system vibration, which plays with the screen off while recording keeps the
// app running. Mode "core" or "system" forces one, anything else picks by app state.
RCT_EXPORT_METHOD( vibrate:( NSString * )mode
                   resolve:( RCTPromiseResolveBlock )resolve
                   reject:( RCTPromiseRejectBlock )reject )
{
  dispatch_async( dispatch_get_main_queue(), ^{
    AVAudioSession *session = [AVAudioSession sharedInstance];
    NSError *error = nil;
    [session setAllowHapticsAndSystemSoundsDuringRecording:YES error:nil];
    UIApplicationState state = UIApplication.sharedApplication.applicationState;
    BOOL core = [mode isEqualToString:@"core"]
      || ( ![mode isEqualToString:@"system"] && state == UIApplicationStateActive );
    [self muteFor:0.7];
    if ( core ) {
      [self playCoreHaptics:session error:&error];
    } else {
      AudioServicesPlayAlertSound( kSystemSoundID_Vibrate );
    }
    resolve( @{
      @"allowed": @( session.allowHapticsAndSystemSoundsDuringRecording ),
      @"error": error ? error.localizedDescription : [NSNull null],
      @"method": core ? @"core" : @"system",
      @"appState": @( state ),
    } );
  } );
}

- (void)playCoreHaptics:(AVAudioSession *)session error:(NSError **)error
{
  if ( !_haptics ) {
    _haptics = [[CHHapticEngine alloc] initWithAudioSession:session error:error];
    if ( !_haptics ) return;
    _haptics.playsHapticsOnly = YES;
    _haptics.autoShutdownEnabled = YES;
    __weak AudioBirdId *weakSelf = self;
    _haptics.resetHandler = ^{
      AudioBirdId *me = weakSelf;
      if ( me ) me->_haptics = nil;
    };
    _haptics.stoppedHandler = ^( CHHapticEngineStoppedReason reason ) {
      // Idle auto shutdown is routine; anything else explains a missed buzz.
      if ( reason != CHHapticEngineStoppedReasonIdleTimeout ) {
        [weakSelf status:[NSString stringWithFormat:@"haptics stopped, reason %ld",
                          (long)reason]];
      }
    };
  }
  CHHapticEvent *buzz = [[CHHapticEvent alloc]
    initWithEventType:CHHapticEventTypeHapticContinuous
           parameters:@[
             [[CHHapticEventParameter alloc]
               initWithParameterID:CHHapticEventParameterIDHapticIntensity value:1]
           ]
         relativeTime:0
             duration:0.4];
  CHHapticPattern *pattern = [[CHHapticPattern alloc]
    initWithEvents:@[buzz] parameters:@[] error:error];
  id<CHHapticPatternPlayer> player = pattern
    ? [_haptics createPlayerWithPattern:pattern error:error]
    : nil;
  if ( player && [_haptics startAndReturnError:error] ) {
    [player startAtTime:CHHapticTimeImmediate error:error];
  }
}

// Posts a local notification for a detection, shown as a banner even with the
// app in the foreground. Asks for permission on first use.
RCT_EXPORT_METHOD( notify:( NSString * )title body:( NSString * )body )
{
  UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
  // Replaces UsbStorage's delegate, if set: this one also presents its
  // banners, and adds tap-to-open for detections.
  center.delegate = self;
  [center requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound
                        completionHandler:^( BOOL granted, NSError *error ) {
    if ( !granted ) return;
    UNMutableNotificationContent *content = [UNMutableNotificationContent new];
    content.title = title;
    content.body = body;
    [center addNotificationRequest:[UNNotificationRequest
      requestWithIdentifier:[NSUUID UUID].UUIDString content:content trigger:nil]
             withCompletionHandler:nil];
  }];
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void ( ^ )( UNNotificationPresentationOptions ))completionHandler
{
  completionHandler( UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList );
}

// Tapping a detection notification opens Audio ID.
- (void)userNotificationCenter:(UNUserNotificationCenter *)center
didReceiveNotificationResponse:(UNNotificationResponse *)response
         withCompletionHandler:(void ( ^ )( void ))completionHandler
{
  if ( ![response.notification.request.content.userInfo[@"source"] isEqual:@"usbImport"] ) {
    [self sendEventWithName:@"AudioBirdIdOpen" body:nil];
  }
  completionHandler( );
}

- (void)status:(NSString *)message
{
  [self sendEventWithName:@"AudioBirdIdStatus" body:message];
}

// Other audio in the app, or another app taking the microphone while this one
// is in the background, can stop audio without a notification reaching us,
// sometimes with the engine still reporting itself running. So check every
// few seconds that audio is still arriving.
- (void)startWatchdog
{
  if ( _watchdog ) return;
  _watchdog = dispatch_source_create( DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue() );
  dispatch_source_set_timer( _watchdog, dispatch_time( DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC ),
                             3 * NSEC_PER_SEC, NSEC_PER_SEC );
  __weak AudioBirdId *weakSelf = self;
  dispatch_source_set_event_handler( _watchdog, ^{
    AudioBirdId *me = weakSelf;
    if ( !me || !me->_wantListening ) return;
    double silentFor = CFAbsoluteTimeGetCurrent( ) - me->_lastAudio;
    if ( !me->_engine.isRunning || silentFor > 5 ) {
      [me restart:[NSString stringWithFormat:@"no audio for %.0f s, engine %@", silentFor,
                   me->_engine.isRunning ? @"running" : @"stopped"]];
    }
  } );
  dispatch_resume( _watchdog );
}

// A phone call, Siri, or another app's recording stops the engine; pick
// listening back up when the interruption ends.
- (void)audioInterrupted:(NSNotification *)note
{
  NSUInteger type = [note.userInfo[AVAudioSessionInterruptionTypeKey] unsignedIntegerValue];
  dispatch_async( dispatch_get_main_queue(), ^{
    if ( type == AVAudioSessionInterruptionTypeBegan ) {
      [self status:[NSString stringWithFormat:@"interrupted, reason %@",
                    note.userInfo[AVAudioSessionInterruptionReasonKey] ?: @"none"]];
      [self teardownEngine];
      // An interrupted player may never report its end.
      if ( self->_clipNode ) [self stopClipPlayback];
    } else {
      [self resumeListeningNow:@"interruption ended"];
    }
  } );
}

- (void)mediaServicesReset
{
  dispatch_async( dispatch_get_main_queue(), ^{
    [self stopClipPlayback];
    [self resumeListeningNow:@"media services reset"];
  } );
}

// Starting the microphone can fail while the app is in the background; the
// watchdog keeps retrying, so only the first failure in a row is reported.
- (void)restart:(NSString *)reason
{
  dispatch_async( dispatch_get_main_queue(), ^{
    if ( !self->_wantListening || self->_pausedForPlayback ) return;
    [self teardownEngine];
    NSError *error = nil;
    BOOL ok = [self startEngine:&error];
    NSInteger failures = self->_restartFailures;
    self->_restartFailures = ok ? 0 : failures + 1;
    if ( ok || failures == 0 ) {
      BOOL background = [UIApplication sharedApplication].applicationState
        == UIApplicationStateBackground;
      [self status:[NSString stringWithFormat:@"restart after %@ in %@: %@", reason,
                    background ? @"background" : @"foreground",
                    ok ? [NSString stringWithFormat:@"ok after %ld failures", (long)failures]
                       : error.localizedDescription ?: @"failed"]];
    }
  } );
}

// Also restarts when the engine's configuration changes (e.g. a headset
// microphone is plugged in or removed), which stops it.
- (void)engineConfigurationChanged:(NSNotification *)note
{
  [self restart:@"configuration change"];
}

- (BOOL)startEngine:(NSError **)error
{
  if ( _engine.isRunning ) return YES;
  AVAudioSession *session = [AVAudioSession sharedInstance];
  // Measurement mode turns off voice processing and gain control, which
  // would otherwise suppress exactly the quiet, tonal sounds we want.
  // A2DP lets Bluetooth headphones play sounds while the built-in mic
  // keeps recording; the HFP option would also switch to the headset mic.
  if ( ![session setCategory:AVAudioSessionCategoryPlayAndRecord
                        mode:_playingClip ? AVAudioSessionModeDefault
                                          : AVAudioSessionModeMeasurement
                     options:AVAudioSessionCategoryOptionMixWithOthers
                           | AVAudioSessionCategoryOptionDefaultToSpeaker
                           | AVAudioSessionCategoryOptionAllowBluetoothA2DP
                       error:error] ) return NO;
  // iOS silences vibration while recording unless we opt in.
  [session setAllowHapticsAndSystemSoundsDuringRecording:YES error:nil];
  if ( ![session setActive:YES error:error] ) return NO;

  _engine = [[AVAudioEngine alloc] init];
  AVAudioInputNode *input = _engine.inputNode;
  AVAudioFormat *inFormat = [input outputFormatForBus:0];
  _outFormat = [[AVAudioFormat alloc] initWithCommonFormat:AVAudioPCMFormatFloat32
                                                sampleRate:AB_SR
                                                  channels:1
                                               interleaved:NO];
  _converter = [[AVAudioConverter alloc] initFromFormat:inFormat toFormat:_outFormat];
  dispatch_sync( _bufferQueue, ^{
    // Start with silence so the first run happens right away, before 5 s of
    // audio have arrived.
    memset( self->_window, 0, AB_HIST * sizeof( float ) );
    memset( self->_modelWindow, 0, AB_WIN * sizeof( float ) );
    self->_sinceRun = AB_STEP;
    self->_specPending = 0;
  } );
  _lastAudio = CFAbsoluteTimeGetCurrent( );

  [[NSNotificationCenter defaultCenter] addObserver:self
                                           selector:@selector( engineConfigurationChanged: )
                                               name:AVAudioEngineConfigurationChangeNotification
                                             object:_engine];
  __weak AudioBirdId *weakSelf = self;
  [input installTapOnBus:0 bufferSize:4096 format:inFormat
                   block:^( AVAudioPCMBuffer *buffer, AVAudioTime *when ) {
    // The tap's thread has no autorelease pool that drains while listening.
    @autoreleasepool {
      [weakSelf handleBuffer:buffer inRate:inFormat.sampleRate];
    }
  }];
  [_engine prepare];
  if ( ![_engine startAndReturnError:error] ) {
    [input removeTapOnBus:0];
    _engine = nil;
    return NO;
  }
  return YES;
}

- (void)teardownEngine
{
  if ( !_engine ) return;
  [[NSNotificationCenter defaultCenter] removeObserver:self
                                                  name:AVAudioEngineConfigurationChangeNotification
                                                object:_engine];
  [_engine.inputNode removeTapOnBus:0];
  [_engine stop];
  _engine = nil;
}

- (void)stopEngine
{
  if ( !_engine ) return;
  [self teardownEngine];
  [[AVAudioSession sharedInstance] setActive:NO
                                 withOptions:AVAudioSessionSetActiveOptionNotifyOthersOnDeactivation
                                       error:nil];
}

- (void)handleBuffer:(AVAudioPCMBuffer *)buffer inRate:(double)inRate
{
  AVAudioFrameCount cap = (AVAudioFrameCount)ceil( buffer.frameLength * AB_SR / inRate ) + 32;
  AVAudioPCMBuffer *out = [[AVAudioPCMBuffer alloc] initWithPCMFormat:_outFormat frameCapacity:cap];
  __block BOOL fed = NO;
  NSError *error = nil;
  [_converter convertToBuffer:out error:&error
           withInputFromBlock:^AVAudioBuffer *( AVAudioPacketCount n,
                                                AVAudioConverterInputStatus *status ) {
    if ( fed ) { *status = AVAudioConverterInputStatus_NoDataNow; return nil; }
    fed = YES;
    *status = AVAudioConverterInputStatus_HaveData;
    return buffer;
  }];
  NSInteger n = out.frameLength;
  if ( error || n == 0 ) return;
  _lastAudio = CFAbsoluteTimeGetCurrent( );
  NSData *samples = [NSData dataWithBytes:out.floatChannelData[0] length:n * sizeof( float )];

  dispatch_async( _bufferQueue, ^{
    const float *s = (const float *)samples.bytes;
    NSInteger count = MIN( n, (NSInteger)AB_HIST );
    s += n - count;
    memmove( self->_window, self->_window + count, ( AB_HIST - count ) * sizeof( float ) );
    memcpy( self->_window + AB_HIST - count, s, count * sizeof( float ) );
    // Muted audio is kept for clips and the spectrogram, but not identified.
    NSInteger m = MIN( count, (NSInteger)AB_WIN );
    memmove( self->_modelWindow, self->_modelWindow + m, ( AB_WIN - m ) * sizeof( float ) );
    if ( self->_playingClip || CFAbsoluteTimeGetCurrent( ) < self->_muteUntil ) {
      memset( self->_modelWindow + AB_WIN - m, 0, m * sizeof( float ) );
    } else {
      memcpy( self->_modelWindow + AB_WIN - m, s + count - m, m * sizeof( float ) );
    }
    self->_sinceRun += count;
    self->_frames += n;
    self->_specPending += count;
    while ( self->_specPending >= AB_SPEC_HOP ) {
      self->_specPending -= AB_SPEC_HOP;
      ABSpectrogramPush( self->_window + AB_HIST - self->_specPending - AB_SPEC_N );
    }

    float sumSq = 0;
    for ( NSInteger i = 0; i < count; i++ ) sumSq += s[i] * s[i];
    self->_level = sqrtf( sumSq / MAX( count, 1 ) );

    // Drop a step rather than queue up if the previous inference is still
    // running.
    if ( self->_sinceRun < AB_STEP || self->_busy ) return;
    self->_sinceRun = 0;
    self->_busy = YES;
    NSData *window = [NSData dataWithBytes:self->_modelWindow
                                    length:AB_WIN * sizeof( float )];
    float level = self->_level;
    int64_t windowFrame = self->_frames;
    dispatch_async( self->_inferQueue, ^{
      NSString *inferError = nil;
      NSData *frames = nil;
      NSInteger frameCount = 0;
      NSInteger generation = self->_outputsGeneration;
      BOOL firstRun = self->_session && !self->_ranSinceLoad;
      ABMemory before = firstRun ? ABMemoryNow( ) : (ABMemory){ 0 };
      CFAbsoluteTime t0 = CFAbsoluteTimeGetCurrent( );
      double used0 = ABCpuMs( );
      NSData *probs = [self run:self->_session input:(const float *)window.bytes length:AB_WIN
                      inputName:"input" outputName:"output" outputs:self->_outputs
                         frames:&frames frameCount:&frameCount error:&inferError];
      if ( frames ) {
        [self->_frameRuns addObject:@[@( windowFrame ), frames, @( frameCount )]];
        if ( self->_frameRuns.count > AB_FRAME_RUNS ) [self->_frameRuns removeObjectAtIndex:0];
      }
      double ms = ( CFAbsoluteTimeGetCurrent( ) - t0 ) * 1000;
      if ( firstRun ) {
        self->_ranSinceLoad = YES;
        [self logMemory:"first run" since:before];
      }
      if ( probs ) [self tryWindow:window scores:probs ms:ms usedMs:ABCpuMs( ) - used0];
      dispatch_async( self->_bufferQueue, ^{ self->_busy = NO; } );
      double memMB = [self footprintMB];
      malloc_statistics_t heap = { 0 };
      malloc_zone_statistics( NULL, &heap );
      double reliefMB = 0;
      CFAbsoluteTime now = CFAbsoluteTimeGetCurrent( );
      if ( memMB > AB_RELIEF_MB && now - self->_lastRelief > AB_RELIEF_EVERY ) {
        self->_lastRelief = now;
        malloc_zone_pressure_relief( NULL, 0 );
        reliefMB = MAX( memMB - [self footprintMB], 0 );
      }
      // By output index. Scores below the minimum can't count as heard, so
      // only the top one goes along with them, rather than one per species.
      const float *p = (const float *)probs.bytes;
      NSUInteger n = probs.length / sizeof( float ), top = 0;
      NSMutableDictionary<NSString *, NSNumber *> *scores = [NSMutableDictionary dictionary];
      for ( NSUInteger i = 0; i < n; i++ ) {
        if ( p[i] > p[top] ) top = i;
        if ( p[i] >= self->_minScore ) scores[[@( i ) stringValue]] = @( p[i] );
      }
      if ( n > 0 ) scores[[@( top ) stringValue]] = @( p[top] );
      [self sendEventWithName:@"AudioBirdIdScores"
                         body:@{ @"scores": scores,
                                 @"level": @( level ),
                                 @"windowFrame": @( windowFrame ),
                                 @"outputsGeneration": @( generation ),
                                 @"inferMs": @( ms ),
                                 @"memMB": @( memMB ),
                                 @"heapUsedMB": @( heap.size_in_use / 1048576.0 ),
                                 @"heapHeldMB": @( heap.size_allocated / 1048576.0 ),
                                 @"reliefMB": @( reliefMB ),
                                 @"spectrogramViews": @( abSpecViews ),
                                 @"error": inferError ?: [NSNull null] }];
    } );
  } );
}

// What iOS counts against the app when deciding what to kill.
- (double)footprintMB
{
  task_vm_info_data_t info;
  mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  if ( task_info( mach_task_self( ), TASK_VM_INFO, (task_info_t)&info, &count ) != KERN_SUCCESS ) {
    return 0;
  }
  return info.phys_footprint / 1048576.0;
}

- (NSData *)run:(OrtSession *)session input:(const float *)samples
         length:(int64_t)length inputName:(const char *)inputName
     outputName:(const char *)outputName outputs:(NSArray<NSNumber *> *)outputs
          error:(NSString **)errorMessage
{
  return [self run:session input:samples length:length inputName:inputName
        outputName:outputName outputs:outputs frames:NULL frameCount:NULL error:errorMessage];
}

// One run of a [1, length] -> [1, n] model; returns the outputs listed in
// `outputs`, in that order, or all of them when it is nil, as floats. With
// `frames`, also sets it to those outputs' rows of the model's [1, n, T]
// "frames" output, and `frameCount` to T.
- (NSData *)run:(OrtSession *)session input:(const float *)samples
         length:(int64_t)length inputName:(const char *)inputName
     outputName:(const char *)outputName outputs:(NSArray<NSNumber *> *)outputs
         frames:(NSData **)frames frameCount:(NSInteger *)frameCount
          error:(NSString **)errorMessage
{
  if ( !session ) return nil;
  const OrtApi *ort = OrtGetApiBase()->GetApi( ORT_API_VERSION );
  OrtMemoryInfo *memInfo;
  ort->CreateCpuMemoryInfo( OrtArenaAllocator, OrtMemTypeDefault, &memInfo );
  int64_t shape[] = { 1, length };
  OrtValue *input = NULL;
  OrtStatus *status = ort->CreateTensorWithDataAsOrtValue(
    memInfo, (void *)samples, length * sizeof( float ), shape, 2,
    ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &input );
  ort->ReleaseMemoryInfo( memInfo );
  if ( status ) {
    *errorMessage = @( ort->GetErrorMessage( status ) );
    ort->ReleaseStatus( status );
    return nil;
  }

  const char *inputNames[]  = { inputName };
  const char *outputNames[] = { outputName, "frames" };
  OrtValue *values[2] = { NULL, NULL };
  status = ort->Run( session, NULL, inputNames, (const OrtValue *const *)&input, 1,
                     outputNames, frames ? 2 : 1, values );
  ort->ReleaseValue( input );
  OrtValue *output = values[0];
  if ( status || !output ) {
    if ( status ) {
      *errorMessage = @( ort->GetErrorMessage( status ) );
      ort->ReleaseStatus( status );
    }
    if ( output ) ort->ReleaseValue( output );
    if ( values[1] ) ort->ReleaseValue( values[1] );
    return nil;
  }
  if ( values[1] ) {
    OrtTensorTypeAndShapeInfo *frameInfo;
    ort->GetTensorTypeAndShape( values[1], &frameInfo );
    int64_t dims[3] = { 0, 0, 0 };
    size_t ndims = 0;
    ort->GetDimensionsCount( frameInfo, &ndims );
    if ( ndims == 3 ) ort->GetDimensions( frameInfo, dims, 3 );
    ort->ReleaseTensorTypeAndShapeInfo( frameInfo );
    float *f;
    ort->GetTensorMutableData( values[1], (void **)&f );
    int64_t n = dims[1], t = dims[2];
    NSUInteger rows = outputs ? outputs.count : (NSUInteger)n;
    NSMutableData *rowsData = [NSMutableData dataWithLength:rows * t * sizeof( float )];
    float *dst = (float *)rowsData.mutableBytes;
    for ( NSUInteger r = 0; r < rows; r++ ) {
      int64_t k = outputs ? outputs[r].longLongValue : (int64_t)r;
      if ( k < n ) memcpy( dst + r * t, f + k * t, t * sizeof( float ) );
    }
    *frames = rowsData;
    *frameCount = (NSInteger)t;
    ort->ReleaseValue( values[1] );
  }

  OrtTensorTypeAndShapeInfo *info;
  ort->GetTensorTypeAndShape( output, &info );
  size_t count = 0;
  ort->GetTensorShapeElementCount( info, &count );
  ort->ReleaseTensorTypeAndShapeInfo( info );
  float *probs;
  ort->GetTensorMutableData( output, (void **)&probs );
  NSMutableData *scores = [NSMutableData dataWithLength:( outputs ? outputs.count : count )
                                                        * sizeof( float )];
  float *dst = (float *)scores.mutableBytes;
  if ( outputs ) {
    for ( NSNumber *i in outputs ) {
      size_t k = i.unsignedIntegerValue;
      *dst++ = k < count ? probs[k] : 0;
    }
  } else {
    memcpy( dst, probs, count * sizeof( float ) );
  }
  ort->ReleaseValue( output );
  return scores;
}

@end

// Draws the live spectrogram: the last 10 s, dark marks on white, low
// frequencies at the bottom, redrawn each frame that new columns arrive.
@interface AudioSpectrogramView : UIView
@end

@implementation AudioSpectrogramView {
  CADisplayLink *_link;
  NSInteger      _drawnCount; // columns drawn into strips, -1 for none
  NSInteger      _base;       // the column at x = 0 in _strips
  CALayer       *_strips;     // one sublayer per batch of new columns, oldest first
  NSMutableArray<CALayer *> *_spare; // strips that scrolled off, for reuse
  CGSize         _stripSize;  // the bounds the strips were laid out for
}

// Each batch of new columns is drawn once, into a strip a few columns wide,
// and the strips scroll left until they leave the view. This used to redraw
// the whole 10 s into a new full-size image on every frame, and the app's
// footprint climbed in a sawtooth to the 3.4GB limit within half an hour of
// listening -- seven times on Oct 15-17 -- and the app was killed there.
- (instancetype)initWithFrame:(CGRect)frame
{
  if ( ( self = [super initWithFrame:frame] ) ) {
    self.backgroundColor = UIColor.whiteColor;
    self.clipsToBounds = YES;
    _strips = [CALayer layer];
    [self.layer addSublayer:_strips];
    _spare = [NSMutableArray array];
    _drawnCount = -1;
  }
  return self;
}

- (void)layoutSubviews
{
  [super layoutSubviews];
  if ( CGSizeEqualToSize( self.bounds.size, _stripSize ) ) return;
  _stripSize = self.bounds.size;
  [self restart];
}

// Drops every strip, so the next tick redraws the last 10 s from the ring.
- (void)restart
{
  while ( _strips.sublayers.count ) [self recycle:_strips.sublayers.firstObject];
  _drawnCount = -1;
}

// Takes a strip off screen and keeps it, without its image, for the next
// batch of columns, so a long session reuses the same few dozen layers.
- (void)recycle:(CALayer *)strip
{
  [strip removeFromSuperlayer];
  strip.contents = nil;
  [_spare addObject:strip];
}

- (void)didMoveToWindow
{
  [super didMoveToWindow];
  if ( _link ) abSpecViews -= 1;
  [_link invalidate];
  _link = nil;
  if ( !self.window ) return;
  [self restart];
  _link = [CADisplayLink displayLinkWithTarget:self selector:@selector( tick )];
  // 30 fps scrolls the spectrogram smoothly enough at its ~40 pt/s, and
  // compared with 60 it halves the strips on screen and the frames composited
  // for the hours a listening session can run.
  _link.preferredFrameRateRange = CAFrameRateRangeMake( 15, 30, 30 );
  abSpecViews += 1;
  [_link addToRunLoop:[NSRunLoop mainRunLoop] forMode:NSRunLoopCommonModes];
}

- (void)tick
{
  CGFloat colW = _stripSize.width / AB_SPEC_W;
  CGFloat h    = _stripSize.height;
  if ( colW <= 0 || h <= 0 ) return;

  os_unfair_lock_lock( &abSpecLock );
  NSInteger count = abSpecCount;
  // Listening restarted, and the ring with it.
  if ( count < _drawnCount ) [self restart];
  if ( count == _drawnCount ) {
    os_unfair_lock_unlock( &abSpecLock );
    return;
  }
  if ( _drawnCount < 0 ) _base = count - AB_SPEC_W;
  // From one column before the new ones, so neighbouring strips overlap
  // rather than leave a hairline gap where their edges round to pixels.
  NSInteger first = MAX( MAX( _drawnCount - 1, count - AB_SPEC_W ), 0 );
  NSInteger width = count - first;
  uint8_t  *levels = width > 0 ? malloc( width * AB_SPEC_H ) : NULL;
  for ( NSInteger x = 0; x < width; x++ ) {
    memcpy( levels + x * AB_SPEC_H, abSpecLevel[( first + x ) % AB_SPEC_W], AB_SPEC_H );
  }
  os_unfair_lock_unlock( &abSpecLock );
  _drawnCount = count;

  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  // Keep coordinates small over a long session.
  NSInteger shift = count - AB_SPEC_W - _base;
  if ( shift > AB_SPEC_W * 10 ) {
    for ( CALayer *strip in _strips.sublayers ) {
      strip.frame = CGRectOffset( strip.frame, -shift * colW, 0 );
    }
    _base += shift;
  }
  // Newest column at the right edge; strips that scrolled off the left are
  // recycled, oldest first, to draw the new columns at the right.
  CGFloat left = ( count - AB_SPEC_W - _base ) * colW;
  while ( _strips.sublayers.count
          && CGRectGetMaxX( _strips.sublayers.firstObject.frame ) <= left ) {
    [self recycle:_strips.sublayers.firstObject];
  }
  if ( levels ) {
    CGImageRef image = ABSpectrogramImage( levels, width );
    free( levels );
    CALayer *strip = _spare.lastObject ?: [CALayer layer];
    [_spare removeLastObject];
    strip.magnificationFilter = kCAFilterLinear;
    strip.contents = (__bridge id)image;
    strip.frame = CGRectMake( ( first - _base ) * colW, 0, width * colW, h );
    CGImageRelease( image );
    [_strips addSublayer:strip];
  }
  _strips.frame = CGRectMake( -left, 0, left + _stripSize.width, h );
  [CATransaction commit];
}

@end

@interface AudioSpectrogramManager : RCTViewManager
@end

@implementation AudioSpectrogramManager

RCT_EXPORT_MODULE( )

- (UIView *)view { return [AudioSpectrogramView new]; }

@end

// Draws the whole of the sound at `path`, at 32 kHz mono like Audio ID clips,
// as a spectrogram stretched to the view's width.
@interface AudioClipSpectrogramView : UIView
@property ( nonatomic, copy ) NSString *path;
@end

@implementation AudioClipSpectrogramView

- (void)setPath:(NSString *)path
{
  if ( [path isEqualToString:_path] ) return;
  _path = [path copy];
  self.layer.magnificationFilter = kCAFilterLinear;
  self.layer.contents = nil;
  __weak AudioClipSpectrogramView *weakSelf = self;
  dispatch_async( dispatch_get_global_queue( QOS_CLASS_USER_INITIATED, 0 ), ^{
    // Observation sounds are usually 44.1 or 48 kHz; at their own rate the
    // bins and columns would cover other frequencies and times than a clip's.
    AVAudioPCMBuffer *buffer = ABReadMono( [NSURL fileURLWithPath:path], nil );
    if ( !buffer || buffer.frameLength < AB_SPEC_N ) return;
    NSInteger width = ( buffer.frameLength - AB_SPEC_N ) / AB_SPEC_HOP + 1;
    uint8_t *levels = malloc( width * AB_SPEC_H );
    float noise[AB_SPEC_H];
    for ( int b = 0; b < AB_SPEC_H; b++ ) noise[b] = NAN;
    // Twice through, so the noise floor has settled from the first column.
    for ( int pass = 0; pass < 2; pass++ ) {
      for ( NSInteger x = 0; x < width; x++ ) {
        ABSpectrogramColumn( buffer.floatChannelData[0] + x * AB_SPEC_HOP, noise,
                             levels + x * AB_SPEC_H );
      }
    }
    CGImageRef image = ABSpectrogramImage( levels, width );
    free( levels );
    dispatch_async( dispatch_get_main_queue( ), ^{
      AudioClipSpectrogramView *view = weakSelf;
      if ( view && [view.path isEqualToString:path] ) view.layer.contents = (__bridge id)image;
      CGImageRelease( image );
    } );
  } );
}

@end

@interface AudioClipSpectrogramManager : RCTViewManager
@end

@implementation AudioClipSpectrogramManager

RCT_EXPORT_MODULE( )

RCT_EXPORT_VIEW_PROPERTY( path, NSString )

- (UIView *)view { return [AudioClipSpectrogramView new]; }

@end
