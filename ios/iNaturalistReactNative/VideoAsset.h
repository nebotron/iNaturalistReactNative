// Loads videos from the photo library or a file. Shared by ImageCropper.m, which
// makes GIFs from them, and VideoTrimViews.m, which shows them being trimmed.

#import <AVFoundation/AVFoundation.h>
#import <Photos/Photos.h>

// Resolves a ph:// or file:// video URI to an AVAsset asynchronously.
static inline void InatResolveVideoAsset(
  NSString *videoUri,
  void (^completion)(AVAsset * _Nullable asset, NSError * _Nullable error)
) {
  if ( [videoUri hasPrefix:@"ph://"] ) {
    NSString *localIdentifier = [videoUri substringFromIndex:5];
    PHFetchResult<PHAsset *> *result =
      [PHAsset fetchAssetsWithLocalIdentifiers:@[localIdentifier] options:nil];
    PHAsset *phAsset = result.firstObject;
    if ( !phAsset ) {
      completion( nil, [NSError errorWithDomain:@"VideoAsset"
                                          code:-1
                                      userInfo:@{NSLocalizedDescriptionKey: @"PHAsset not found"}] );
      return;
    }
    PHVideoRequestOptions *opts = [[PHVideoRequestOptions alloc] init];
    opts.networkAccessAllowed = YES;
    opts.version = PHVideoRequestOptionsVersionOriginal;
    [[PHImageManager defaultManager]
      requestAVAssetForVideo:phAsset
      options:opts
      resultHandler:^( AVAsset *avAsset, AVAudioMix *__unused mix, NSDictionary *__unused info ) {
        if ( avAsset ) {
          completion( avAsset, nil );
        } else {
          completion( nil, [NSError errorWithDomain:@"VideoAsset"
                                              code:-1
                                          userInfo:@{NSLocalizedDescriptionKey: @"Could not load video asset"}] );
        }
      }];
  } else {
    NSString *path = [videoUri stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    NSURL *url = [NSURL fileURLWithPath:path];
    completion( [AVURLAsset URLAssetWithURL:url options:nil], nil );
  }
}
