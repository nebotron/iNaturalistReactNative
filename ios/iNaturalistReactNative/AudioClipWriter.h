// Writing Audio ID clips, and playback copies of other sounds. Header-only and
// free of React Native, so ios/tests/AudioClipWriterTest.m can compile and run it on its own, on a
// Mac, without building the app (see .github/workflows/native-tests-ios.yml).
//
// Clips are written one at a time on ABClipQueue( ): a clip is saved again
// under the same path when a later run scores higher, and two writers
// removing and creating one file at once fail to open it. Build 2026.1204.050503
// crashed three times in ten minutes from exactly that, when writes ran on the
// concurrent global queue and a failed open went on to dereference nil.

#import <AVFoundation/AVFoundation.h>

// The queue every clip write and trim runs on
static inline dispatch_queue_t ABClipQueue( void )
{
  static dispatch_queue_t queue;
  static dispatch_once_t once;
  dispatch_once( &once, ^{
    dispatch_queue_attr_t attr = dispatch_queue_attr_make_with_autorelease_frequency(
      DISPATCH_QUEUE_SERIAL, DISPATCH_AUTORELEASE_FREQUENCY_WORK_ITEM );
    queue = dispatch_queue_create( "org.inat.audiobirdid.clip",
      dispatch_queue_attr_make_with_qos_class( attr, QOS_CLASS_UTILITY, 0 ) );
  } );
  return queue;
}

// Writes mono samples at `sampleRate` as AAC at `path`, replacing any file
// there. Returns NO, with `error` set where AVFoundation gave one, rather than
// crashing when the file can't be opened. Run it on ABClipQueue( ).
static BOOL ABWriteClip( NSString *path, const float *samples, AVAudioFrameCount frames,
                         double sampleRate, NSError **error )
{
  NSFileManager *fm = [NSFileManager defaultManager];
  [fm createDirectoryAtPath:[path stringByDeletingLastPathComponent]
withIntermediateDirectories:YES attributes:nil error:nil];
  [fm removeItemAtPath:path error:nil];
  AVAudioFile *file = [[AVAudioFile alloc]
    initForWriting:[NSURL fileURLWithPath:path]
          settings:@{ AVFormatIDKey: @( kAudioFormatMPEG4AAC ), AVSampleRateKey: @( sampleRate ),
                      AVNumberOfChannelsKey: @1, AVEncoderBitRateKey: @64000 }
      commonFormat:AVAudioPCMFormatFloat32 interleaved:NO error:error];
  // A nil format crashes AVAudioPCMBuffer's init
  if ( !file ) return NO;
  AVAudioPCMBuffer *buffer = [[AVAudioPCMBuffer alloc] initWithPCMFormat:file.processingFormat
                                                          frameCapacity:frames];
  if ( !buffer ) return NO;
  buffer.frameLength = frames;
  memcpy( buffer.floatChannelData[0], samples, frames * sizeof( float ) );
  return [file writeFromBuffer:buffer error:error];
}

static BOOL ABWriteBuffer( NSString *path, AVAudioPCMBuffer *buffer, NSDictionary *settings,
                           NSError **error )
{
  [[NSFileManager defaultManager] removeItemAtPath:path error:nil];
  AVAudioFile *file = [[AVAudioFile alloc]
    initForWriting:[NSURL fileURLWithPath:path] settings:settings
      commonFormat:AVAudioPCMFormatFloat32 interleaved:NO error:error];
  return file && [file writeFromBuffer:buffer error:error];
}

// Writes `buffer` (deinterleaved float) at `path`, a .caf file, for playback:
// as AAC, about 1 MB a minute per channel, or as 16-bit PCM where AAC can't
// hold the sound. AAC stops at 48 kHz, so it would drop the calls from a bat
// detector's recording, and sounds below 32 kHz are small as they are. Returns
// NO, with `error` set where AVFoundation gave one, when neither can be written.
static BOOL ABWritePlaybackCopy( NSString *path, AVAudioPCMBuffer *buffer, NSError **error )
{
  double sampleRate = buffer.format.sampleRate;
  AVAudioChannelCount channels = buffer.format.channelCount;
  if ( sampleRate >= 32000 && sampleRate <= 48000 && channels <= 2 ) {
    // The encoder refuses 128 kbps a channel at 32 kHz
    int bitRate = sampleRate >= 44100 ? 128000 : 96000;
    NSDictionary *aac = @{ AVFormatIDKey: @( kAudioFormatMPEG4AAC ),
                           AVSampleRateKey: @( sampleRate ),
                           AVNumberOfChannelsKey: @( channels ),
                           AVEncoderBitRateKey: @( bitRate * channels ) };
    if ( ABWriteBuffer( path, buffer, aac, nil ) ) return YES;
  }
  NSDictionary *pcm = @{ AVFormatIDKey: @( kAudioFormatLinearPCM ),
                         AVSampleRateKey: @( sampleRate ),
                         AVNumberOfChannelsKey: @( channels ),
                         AVLinearPCMBitDepthKey: @16, AVLinearPCMIsFloatKey: @NO };
  return ABWriteBuffer( path, buffer, pcm, error );
}
