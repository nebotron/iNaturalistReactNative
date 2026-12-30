// The native half of the GIF trimmer (VideoGifEditor.tsx): a player that shows
// the frame under the finger while the clip is trimmed and otherwise loops the
// clip, and the strip of frames the trim handles sit on.

#import <AVFoundation/AVFoundation.h>
#import <React/RCTComponent.h>
#import <React/RCTViewManager.h>
#import <UIKit/UIKit.h>

#import "VideoAsset.h"

static CMTime trimTime( double seconds )
{
  return CMTimeMakeWithSeconds( isfinite( seconds ) ? MAX( 0, seconds ) : 0, 600 );
}

// ─── Player ──────────────────────────────────────────────────────────────────

// Only the video's picture: a player with an audio track stops music playing
// in other apps, even when it's muted. nil when there is no picture.
static AVAsset *silentVideo( AVAsset *asset )
{
  AVAssetTrack *track = [asset tracksWithMediaType:AVMediaTypeVideo].firstObject;
  if ( !track ) return nil;
  AVMutableComposition *composition = [AVMutableComposition composition];
  AVMutableCompositionTrack *picture =
    [composition addMutableTrackWithMediaType:AVMediaTypeVideo
                             preferredTrackID:kCMPersistentTrackID_Invalid];
  CMTimeRange range = track.timeRange;
  if ( ![picture insertTimeRange:range ofTrack:track atTime:range.start error:nil] ) return nil;
  picture.preferredTransform = track.preferredTransform;
  return composition;
}

@interface VideoClipPlayerView : UIView
@property ( nonatomic, copy ) NSString *uri;
// The clip to loop, in seconds of the video, and the frames a second to show
@property ( nonatomic, assign ) double clipStart;
@property ( nonatomic, assign ) double clipEnd;
@property ( nonatomic, assign ) double frameRate;
@property ( nonatomic, assign ) BOOL playing;
// The moment to show while not playing, and to start playing from
@property ( nonatomic, assign ) double seconds;
@property ( nonatomic, copy ) RCTDirectEventBlock onClipReady;
@property ( nonatomic, copy ) RCTDirectEventBlock onClipTime;
@end

@implementation VideoClipPlayerView {
  AVPlayer *_player;
  AVPlayerItem *_item;
  // The photo library's grant to read the file lasts as long as its asset
  AVAsset *_source;
  AVVideoComposition *_frames;
  double _framesRate;
  NSString *_loadedUri;
  id _timeObserver;
  BOOL _updateScheduled;
  BOOL _isPlaying;
  NSUInteger _playCount;
  BOOL _isSeeking;
  double _seekTarget;
  // The moment on screen, or NAN when that isn't known
  double _shown;
  BOOL _reportedReady;
}

+ (Class)layerClass { return [AVPlayerLayer class]; }

- (instancetype)initWithFrame:(CGRect)frame
{
  if ( ( self = [super initWithFrame:frame] ) ) {
    _shown = NAN;
    _player = [[AVPlayer alloc] init];
    _player.muted = YES;
    _player.automaticallyWaitsToMinimizeStalling = NO;
    // A clip left looping shouldn't keep the screen on
    _player.preventsDisplaySleepDuringVideoPlayback = NO;
    AVPlayerLayer *layer = (AVPlayerLayer *)self.layer;
    layer.player = _player;
    layer.videoGravity = AVLayerVideoGravityResizeAspect;
    __weak VideoClipPlayerView *weakSelf = self;
    _timeObserver = [_player addPeriodicTimeObserverForInterval:CMTimeMake( 1, 30 )
                                                          queue:dispatch_get_main_queue( )
                                                     usingBlock:^( CMTime time ) {
      [weakSelf reportTime:CMTimeGetSeconds( time )];
    }];
    // iOS pauses the player in the background
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector( resume )
                                                 name:UIApplicationDidBecomeActiveNotification
                                               object:nil];
  }
  return self;
}

- (void)dealloc
{
  [[NSNotificationCenter defaultCenter] removeObserver:self];
  [_player removeTimeObserver:_timeObserver];
  [_item removeObserver:self forKeyPath:@"status"];
  [_player pause];
}

- (void)setUri:(NSString *)uri { _uri = [uri copy]; [self scheduleUpdate]; }
- (void)setClipStart:(double)clipStart { _clipStart = clipStart; [self scheduleUpdate]; }
- (void)setClipEnd:(double)clipEnd { _clipEnd = clipEnd; [self scheduleUpdate]; }
- (void)setFrameRate:(double)frameRate { _frameRate = frameRate; [self scheduleUpdate]; }
- (void)setPlaying:(BOOL)playing { _playing = playing; [self scheduleUpdate]; }
- (void)setSeconds:(double)seconds { _seconds = seconds; [self scheduleUpdate]; }

- (void)didMoveToWindow
{
  [super didMoveToWindow];
  [self scheduleUpdate];
}

// The props arrive one at a time; act once they've all been set.
- (void)scheduleUpdate
{
  if ( _updateScheduled ) return;
  _updateScheduled = YES;
  __weak VideoClipPlayerView *weakSelf = self;
  dispatch_async( dispatch_get_main_queue( ), ^{
    VideoClipPlayerView *view = weakSelf;
    if ( !view ) return;
    view->_updateScheduled = NO;
    [view update];
  } );
}

- (void)update
{
  if ( _uri.length > 0 && ![_uri isEqualToString:_loadedUri] ) [self load];
  // Seeking an item that isn't ready raises an exception
  if ( _item.status != AVPlayerItemStatusReadyToPlay ) return;

  if ( !_playing || !self.window ) {
    if ( _isPlaying ) {
      _isPlaying = NO;
      [_player pause];
      _item.forwardPlaybackEndTime = kCMTimeInvalid;
      // Paused, any frame of the video can be shown, not only the clip's
      _item.videoComposition = nil;
    }
    [self showSeconds:_seconds];
    return;
  }

  _item.forwardPlaybackEndTime = trimTime( _clipEnd );
  [self useFrameRate];
  double from = _isPlaying ? CMTimeGetSeconds( _item.currentTime ) : _seconds;
  BOOL isInClip = from >= _clipStart - 0.01 && from < _clipEnd - 0.1;
  if ( !_isPlaying || !isInClip ) {
    _isPlaying = YES;
    [self playFrom:isInClip ? from : _clipStart];
  }
}

- (void)load
{
  NSString *uri = _uri;
  _loadedUri = uri;
  _isPlaying = NO;
  _isSeeking = NO;
  _shown = NAN;
  _frames = nil;
  _framesRate = 0;
  [self replaceItem:nil];
  __weak VideoClipPlayerView *weakSelf = self;
  InatResolveVideoAsset( uri, ^( AVAsset *asset, NSError *__unused error ) {
    // Reading the tracks can block, so that's done off the main thread
    dispatch_async( dispatch_get_global_queue( QOS_CLASS_USER_INITIATED, 0 ), ^{
      AVAsset *video = asset ? silentVideo( asset ) : nil;
      AVVideoComposition *frames = video
        ? [AVVideoComposition videoCompositionWithPropertiesOfAsset:video]
        : nil;
      dispatch_async( dispatch_get_main_queue( ), ^{
        VideoClipPlayerView *view = weakSelf;
        if ( !view || !video || ![uri isEqualToString:view->_loadedUri] ) return;
        view->_source = asset;
        view->_frames = frames;
        [view replaceItem:[AVPlayerItem playerItemWithAsset:video]];
      } );
    } );
  } );
}

- (void)replaceItem:(AVPlayerItem *)item
{
  NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
  if ( _item ) {
    [_item removeObserver:self forKeyPath:@"status"];
    [center removeObserver:self name:AVPlayerItemDidPlayToEndTimeNotification object:_item];
  }
  _item = item;
  if ( item ) {
    [item addObserver:self forKeyPath:@"status" options:0 context:NULL];
    [center addObserver:self
               selector:@selector( didReachEnd )
                   name:AVPlayerItemDidPlayToEndTimeNotification
                 object:item];
  }
  [_player replaceCurrentItemWithPlayerItem:item];
}

- (void)observeValueForKeyPath:(NSString *)keyPath
                      ofObject:(id)object
                        change:(NSDictionary *)change
                       context:(void *)context
{
  __weak VideoClipPlayerView *weakSelf = self;
  dispatch_async( dispatch_get_main_queue( ), ^{ [weakSelf update]; } );
}

// Plays at the GIF's frame rate rather than the video's.
- (void)useFrameRate
{
  int32_t rate = (int32_t)MAX( 1, round( _frameRate ) );
  if ( !_frames || ( _item.videoComposition && _framesRate == rate ) ) return;
  AVMutableVideoComposition *frames = [_frames mutableCopy];
  frames.frameDuration = CMTimeMake( 1, rate );
  // Else the frame duration is ignored in favor of the track's own
  frames.sourceTrackIDForFrameTiming = kCMPersistentTrackID_Invalid;
  _item.videoComposition = frames;
  _framesRate = rate;
}

- (void)playFrom:(double)seconds
{
  _shown = NAN;
  NSUInteger count = ++_playCount;
  __weak VideoClipPlayerView *weakSelf = self;
  [_player seekToTime:trimTime( seconds )
      toleranceBefore:kCMTimeZero
       toleranceAfter:kCMTimeZero
    completionHandler:^( BOOL __unused finished ) {
    dispatch_async( dispatch_get_main_queue( ), ^{
      VideoClipPlayerView *view = weakSelf;
      if ( !view || !view->_isPlaying || view->_playCount != count ) return;
      [view->_player play];
      [view reportReady];
    } );
  }];
}

- (void)didReachEnd
{
  __weak VideoClipPlayerView *weakSelf = self;
  dispatch_async( dispatch_get_main_queue( ), ^{
    VideoClipPlayerView *view = weakSelf;
    if ( view && view->_isPlaying ) [view playFrom:view->_clipStart];
  } );
}

- (void)resume
{
  if ( _isPlaying ) [_player play];
}

// Shows one frame. One seek at a time: starting another cancels the one under
// way, so during a drag nothing would be drawn until the finger stopped.
// Moments that arrive meanwhile wait, and only the last counts.
- (void)showSeconds:(double)seconds
{
  _seekTarget = seconds;
  if ( _isSeeking || _shown == seconds ) return;
  _isSeeking = YES;
  AVPlayerItem *item = _item;
  __weak VideoClipPlayerView *weakSelf = self;
  [_player seekToTime:trimTime( seconds )
      toleranceBefore:kCMTimeZero
       toleranceAfter:kCMTimeZero
    completionHandler:^( BOOL finished ) {
    dispatch_async( dispatch_get_main_queue( ), ^{
      VideoClipPlayerView *view = weakSelf;
      if ( !view || view->_item != item ) return;
      view->_isSeeking = NO;
      if ( view->_isPlaying || item.status != AVPlayerItemStatusReadyToPlay ) return;
      if ( finished ) {
        view->_shown = seconds;
        [view reportReady];
      }
      [view showSeconds:view->_seekTarget];
    } );
  }];
}

- (void)reportReady
{
  if ( _reportedReady || !_onClipReady ) return;
  _reportedReady = YES;
  _onClipReady( @{} );
}

- (void)reportTime:(double)seconds
{
  if ( !_isPlaying || _player.rate == 0 || !_onClipTime || !isfinite( seconds ) ) return;
  _onClipTime( @{ @"seconds": @( seconds ) } );
}

@end

@interface VideoClipPlayerManager : RCTViewManager
@end

@implementation VideoClipPlayerManager

RCT_EXPORT_MODULE( )

RCT_EXPORT_VIEW_PROPERTY( uri, NSString )
RCT_EXPORT_VIEW_PROPERTY( clipStart, double )
RCT_EXPORT_VIEW_PROPERTY( clipEnd, double )
RCT_EXPORT_VIEW_PROPERTY( frameRate, double )
RCT_EXPORT_VIEW_PROPERTY( playing, BOOL )
RCT_EXPORT_VIEW_PROPERTY( seconds, double )
RCT_EXPORT_VIEW_PROPERTY( onClipReady, RCTDirectEventBlock )
RCT_EXPORT_VIEW_PROPERTY( onClipTime, RCTDirectEventBlock )

- (UIView *)view { return [VideoClipPlayerView new]; }

@end

// ─── Filmstrip ───────────────────────────────────────────────────────────────

// Frames of a video side by side, from windowStart at the left edge to
// windowEnd at the right.
@interface VideoFilmstripView : UIView
@property ( nonatomic, copy ) NSString *uri;
@property ( nonatomic, assign ) double windowStart;
@property ( nonatomic, assign ) double windowEnd;
@end

@implementation VideoFilmstripView {
  AVAsset *_asset;
  // Width over height of the video as it's shown
  CGFloat _aspect;
  double _videoSeconds;
  NSString *_loadedUri;
  NSString *_drawnKey;
  BOOL _updateScheduled;
  AVAssetImageGenerator *_generator;
  NSUInteger _generation;
  NSMutableArray<CALayer *> *_tiles;
  // The frames of the whole video, by their time: drawn straight away when the
  // window changes, until sharper-timed ones are ready
  NSMutableDictionary<NSNumber *, id> *_wholeVideoFrames;
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if ( ( self = [super initWithFrame:frame] ) ) {
    self.clipsToBounds = YES;
    _tiles = [NSMutableArray new];
    _wholeVideoFrames = [NSMutableDictionary new];
  }
  return self;
}

- (void)dealloc { [_generator cancelAllCGImageGeneration]; }

- (void)setUri:(NSString *)uri { _uri = [uri copy]; [self scheduleUpdate]; }
- (void)setWindowStart:(double)windowStart { _windowStart = windowStart; [self scheduleUpdate]; }
- (void)setWindowEnd:(double)windowEnd { _windowEnd = windowEnd; [self scheduleUpdate]; }

- (void)layoutSubviews
{
  [super layoutSubviews];
  [self update];
}

- (void)scheduleUpdate
{
  if ( _updateScheduled ) return;
  _updateScheduled = YES;
  __weak VideoFilmstripView *weakSelf = self;
  dispatch_async( dispatch_get_main_queue( ), ^{
    VideoFilmstripView *view = weakSelf;
    if ( !view ) return;
    view->_updateScheduled = NO;
    [view update];
  } );
}

- (void)load
{
  NSString *uri = _uri;
  _loadedUri = uri;
  _asset = nil;
  _drawnKey = nil;
  [_wholeVideoFrames removeAllObjects];
  __weak VideoFilmstripView *weakSelf = self;
  InatResolveVideoAsset( uri, ^( AVAsset *asset, NSError *__unused error ) {
    // Reading the tracks can block, so that's done off the main thread
    dispatch_async( dispatch_get_global_queue( QOS_CLASS_USER_INITIATED, 0 ), ^{
      AVAssetTrack *track = [asset tracksWithMediaType:AVMediaTypeVideo].firstObject;
      if ( !track ) return;
      CGSize natural = track.naturalSize;
      CGRect shown = CGRectApplyAffineTransform(
        CGRectMake( 0, 0, natural.width, natural.height ), track.preferredTransform );
      CGFloat aspect = shown.size.width > 0 && shown.size.height > 0
        ? shown.size.width / shown.size.height
        : 1;
      double seconds = CMTimeGetSeconds( asset.duration );
      dispatch_async( dispatch_get_main_queue( ), ^{
        VideoFilmstripView *view = weakSelf;
        if ( !view || ![uri isEqualToString:view->_loadedUri] ) return;
        view->_asset = asset;
        view->_aspect = aspect;
        view->_videoSeconds = seconds;
        [view update];
      } );
    } );
  } );
}

// The whole video's frame nearest `seconds`, or nil.
- (id)nearestFrame:(double)seconds
{
  NSNumber *nearest = nil;
  for ( NSNumber *time in _wholeVideoFrames ) {
    if ( !nearest
      || fabs( time.doubleValue - seconds ) < fabs( nearest.doubleValue - seconds ) ) {
      nearest = time;
    }
  }
  return nearest ? _wholeVideoFrames[nearest] : nil;
}

- (void)update
{
  if ( _uri.length > 0 && ![_uri isEqualToString:_loadedUri] ) [self load];
  CGSize size = self.bounds.size;
  double length = _windowEnd - _windowStart;
  if ( !_asset || size.width <= 0 || size.height <= 0 || !( length > 0 ) ) return;
  NSString *key = [NSString stringWithFormat:@"%f|%f|%f|%f",
                   _windowStart, _windowEnd, size.width, size.height];
  if ( [key isEqualToString:_drawnKey] ) return;
  _drawnKey = key;

  // No narrower than half the height, so a tall video doesn't need dozens
  CGFloat tileWidth = size.height * MIN( MAX( _aspect, 0.5 ), 2 );
  NSUInteger count = (NSUInteger)ceil( size.width / tileWidth );
  double tileSeconds = length * tileWidth / size.width;
  while ( _tiles.count > count ) {
    [_tiles.lastObject removeFromSuperlayer];
    [_tiles removeLastObject];
  }
  while ( _tiles.count < count ) {
    CALayer *tile = [CALayer layer];
    tile.contentsGravity = kCAGravityResizeAspectFill;
    tile.masksToBounds = YES;
    [self.layer addSublayer:tile];
    [_tiles addObject:tile];
  }

  NSMutableArray<NSNumber *> *tileTimes = [NSMutableArray new];
  NSMutableArray<NSValue *> *missing = [NSMutableArray new];
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  for ( NSUInteger i = 0; i < count; i++ ) {
    double seconds = MIN( _windowStart + ( i + 0.5 ) * tileSeconds, _windowEnd );
    [tileTimes addObject:@( seconds )];
    _tiles[i].frame = CGRectMake( i * tileWidth, 0, tileWidth, size.height );
    id frame = _wholeVideoFrames[@( seconds )];
    if ( !frame ) [missing addObject:[NSValue valueWithCMTime:trimTime( seconds )]];
    _tiles[i].contents = frame ?: [self nearestFrame:seconds];
  }
  [CATransaction commit];

  [_generator cancelAllCGImageGeneration];
  _generator = nil;
  NSUInteger generation = ++_generation;
  if ( missing.count == 0 ) return;

  BOOL isWholeVideo = length >= _videoSeconds - 0.01;
  CGFloat scale = self.window.screen.scale ?: UIScreen.mainScreen.scale;
  CGFloat side = MAX( tileWidth, size.height ) * scale;
  AVAssetImageGenerator *generator = [[AVAssetImageGenerator alloc] initWithAsset:_asset];
  generator.appliesPreferredTrackTransform = YES;
  generator.maximumSize = CGSizeMake( side, side );
  // Any frame within the tile's share of the video will do, which is quicker
  // than decoding up to an exact one
  generator.requestedTimeToleranceBefore = trimTime( tileSeconds / 2 );
  generator.requestedTimeToleranceAfter = trimTime( tileSeconds / 2 );
  _generator = generator;
  __weak VideoFilmstripView *weakSelf = self;
  [generator generateCGImagesAsynchronouslyForTimes:missing
                                  completionHandler:^( CMTime requested, CGImageRef image,
                                                       CMTime __unused actual,
                                                       AVAssetImageGeneratorResult result,
                                                       NSError *__unused error ) {
    if ( result != AVAssetImageGeneratorSucceeded || !image ) return;
    id frame = (__bridge id)image;
    dispatch_async( dispatch_get_main_queue( ), ^{
      VideoFilmstripView *view = weakSelf;
      if ( !view || view->_generation != generation ) return;
      [CATransaction begin];
      [CATransaction setDisableActions:YES];
      for ( NSUInteger i = 0; i < tileTimes.count && i < view->_tiles.count; i++ ) {
        if ( CMTimeCompare( trimTime( tileTimes[i].doubleValue ), requested ) != 0 ) continue;
        view->_tiles[i].contents = frame;
        if ( isWholeVideo ) view->_wholeVideoFrames[tileTimes[i]] = frame;
      }
      [CATransaction commit];
    } );
  }];
}

@end

@interface VideoFilmstripManager : RCTViewManager
@end

@implementation VideoFilmstripManager

RCT_EXPORT_MODULE( )

RCT_EXPORT_VIEW_PROPERTY( uri, NSString )
RCT_EXPORT_VIEW_PROPERTY( windowStart, double )
RCT_EXPORT_VIEW_PROPERTY( windowEnd, double )

- (UIView *)view { return [VideoFilmstripView new]; }

@end
