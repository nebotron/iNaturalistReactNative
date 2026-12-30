// Adds up the bytes of the files the app's native code writes, by kind, for the
// perf_disk log line (sharedHelpers/diskWriteStats.ts).
//
// Header-only and free of React Native, so ios/tests/FileWriteStatsTest.m can
// compile and run it on a Mac. Include it from one file only: the totals are
// that file's own.

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

static NSMutableDictionary<NSString *, NSNumber *> *INatFileWrites( void )
{
  static NSMutableDictionary<NSString *, NSNumber *> *writes;
  static dispatch_once_t once;
  dispatch_once( &once, ^{ writes = [NSMutableDictionary new]; } );
  return writes;
}

// From any queue, once a file has been written
static void INatNoteFileWrite( NSString *kind, NSUInteger bytes )
{
  NSMutableDictionary<NSString *, NSNumber *> *writes = INatFileWrites( );
  @synchronized( writes ) {
    writes[kind] = @( writes[kind].unsignedLongLongValue + bytes );
  }
}

// Kind -> bytes written since launch
static NSDictionary<NSString *, NSNumber *> *INatFileWriteTotals( void )
{
  NSMutableDictionary<NSString *, NSNumber *> *writes = INatFileWrites( );
  @synchronized( writes ) {
    return [writes copy];
  }
}

NS_ASSUME_NONNULL_END
