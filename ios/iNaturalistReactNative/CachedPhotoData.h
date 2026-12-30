// Loads a web photo's own bytes through the image cache the app's photo views
// use (faster-image's), so native code that needs a photo the app is showing,
// or downloading ahead of showing it, doesn't download it again: a cached
// photo comes from disk, and one still downloading shares that download.
//
// Header-only and free of React Native, so ios/tests/CachedPhotoDataTest.m can
// compile and run it on a Mac.

#import <Foundation/Foundation.h>

#import "NetworkStats.h"

NS_ASSUME_NONNULL_BEGIN

typedef void ( ^INatPhotoDataDone )( NSData *_Nullable data );

// Calls done once, on any queue, with nil if the photo couldn't be loaded.
// faster-image's class is looked up by name, since the app can't import it;
// without it the photo is downloaded as any other file.
static void INatLoadPhotoData( NSURL *url, INatPhotoDataDone done )
{
  Class loader = NSClassFromString( @"FasterImagePhotoData" );
  SEL   load   = NSSelectorFromString( @"loadURL:completion:" );
  if ( [loader respondsToSelector:load] ) {
    void ( *loadPhoto )( id, SEL, NSURL *, INatPhotoDataDone ) =
      (void *)[loader methodForSelector:load];
    loadPhoto( loader, load, url, done );
    return;
  }
  NSURLSessionDataTask *task = [[NSURLSession sharedSession] dataTaskWithURL:url
                               completionHandler:^( NSData *data, NSURLResponse *response,
                                                    NSError *error ) {
    done( error ? nil : data );
  }];
  if ( @available( iOS 15.0, macOS 12.0, * ) ) {
    task.delegate = [INatNetworkTaskDelegate shared];
  }
  [task resume];
}

NS_ASSUME_NONNULL_END
