#import <Foundation/Foundation.h>
#include <fts.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>

// Every regular file under a directory with its size and dates, for the
// Storage Usage screen. react-native-fs doesn't report when a file was last
// read, and lists one directory per call. Header-only and free of React
// Native so ios/tests/StorageFilesTest.m can run it on a Mac.

static inline NSNumber *INatMilliseconds( struct timespec time )
{
  return @( (double)time.tv_sec * 1000.0 + (double)( time.tv_nsec / 1000000 ) );
}

// The folder a file is counted under: up to 4 levels of Library, which holds the
// system's own caches, and 2 of anything else
static inline NSString *INatFolderOf( const char *relative )
{
  int levels = strncmp( relative, "Library/", 8 ) == 0 ? 4 : 2;
  const char *end = relative;
  for ( const char *at = relative; *at && levels > 0; at++ ) {
    if ( *at != '/' ) continue;
    end = at;
    levels--;
  }
  return [[NSString alloc] initWithBytes:relative length:(NSUInteger)( end - relative )
                                encoding:NSUTF8StringEncoding] ?: @"?";
}

// The folders under root holding files written since `since` (ms since 1970), for
// perf_disk (sharedHelpers/diskWriteStats.ts). By folder: how many files, the bytes
// of those created since, and the size of older ones that were changed, of which any
// part may have been written. Stops after `seconds`, saying so in "cut".
static inline NSDictionary<NSString *, id> *INatChangedFolders( NSString *root, double since,
                                                                double seconds )
{
  NSMutableDictionary<NSString *, NSMutableDictionary<NSString *, NSNumber *> *> *folders =
    [NSMutableDictionary dictionary];
  long files = 0;
  BOOL cut = NO;
  uint64_t deadline = clock_gettime_nsec_np( CLOCK_UPTIME_RAW ) + (uint64_t)( seconds * 1e9 );
  char *rootPath = root.length > 0 ? strdup( root.fileSystemRepresentation ) : NULL;
  if ( rootPath ) {
    size_t rootLength = strlen( rootPath );
    char *roots[] = { rootPath, NULL };
    FTS *tree = fts_open( roots, FTS_PHYSICAL | FTS_NOCHDIR, NULL );
    FTSENT *entry;
    while ( tree && ( entry = fts_read( tree ) ) ) {
      if ( entry->fts_info != FTS_F ) continue;
      if ( ++files % 64 == 0 && clock_gettime_nsec_np( CLOCK_UPTIME_RAW ) > deadline ) {
        cut = YES;
        break;
      }
      const struct stat *info = entry->fts_statp;
      if ( (double)info->st_mtimespec.tv_sec * 1000.0
           + (double)info->st_mtimespec.tv_nsec / 1e6 < since ) continue;
      @autoreleasepool {
        const char *relative = entry->fts_path + rootLength;
        while ( *relative == '/' ) relative++;
        NSString *folder = INatFolderOf( relative );
        NSMutableDictionary<NSString *, NSNumber *> *tally = folders[folder];
        if ( !tally ) {
          tally = [@{ @"files": @0, @"newBytes": @0, @"changedBytes": @0 } mutableCopy];
          folders[folder] = tally;
        }
        BOOL isNew = (double)info->st_birthtimespec.tv_sec * 1000.0
          + (double)info->st_birthtimespec.tv_nsec / 1e6 >= since;
        NSString *bytes = isNew ? @"newBytes" : @"changedBytes";
        tally[@"files"] = @( tally[@"files"].integerValue + 1 );
        tally[bytes] = @( tally[bytes].doubleValue + (double)info->st_size );
      }
    }
    if ( tree ) fts_close( tree );
    free( rootPath );
  }
  return @{ @"folders": folders, @"cut": @( cut ) };
}

// Parallel arrays rather than a dictionary per file, since a cache holds tens
// of thousands of files and all of this crosses the bridge. Paths are relative
// to root, and empty where root is itself a file. Symbolic links aren't
// followed. Anything unreadable is left out.
static inline NSDictionary<NSString *, NSArray *> *INatListFiles( NSString *root )
{
  NSMutableArray<NSString *> *paths = [NSMutableArray array];
  NSMutableArray<NSNumber *> *sizes = [NSMutableArray array];
  NSMutableArray<NSNumber *> *created = [NSMutableArray array];
  NSMutableArray<NSNumber *> *modified = [NSMutableArray array];
  NSMutableArray<NSNumber *> *accessed = [NSMutableArray array];
  NSDictionary *result = @{
    @"paths": paths,
    @"sizes": sizes,
    @"created": created,
    @"modified": modified,
    @"accessed": accessed,
  };
  while ( root.length > 1 && [root hasSuffix:@"/"] ) {
    root = [root substringToIndex:root.length - 1];
  }
  if ( root.length == 0 ) return result;

  char *rootPath = strdup( root.fileSystemRepresentation );
  if ( !rootPath ) return result;
  size_t rootLength = strlen( rootPath );
  char *roots[] = { rootPath, NULL };
  FTS *tree = fts_open( roots, FTS_PHYSICAL | FTS_NOCHDIR, NULL );
  if ( tree ) {
    FTSENT *entry;
    while ( ( entry = fts_read( tree ) ) ) {
      if ( entry->fts_info != FTS_F ) continue;
      @autoreleasepool {
        const char *relative = entry->fts_path + rootLength;
        while ( *relative == '/' ) relative++;
        NSString *path = [NSString stringWithUTF8String:relative];
        if ( !path ) continue;
        const struct stat *info = entry->fts_statp;
        [paths addObject:path];
        [sizes addObject:@( (double)info->st_size )];
        [created addObject:INatMilliseconds( info->st_birthtimespec )];
        [modified addObject:INatMilliseconds( info->st_mtimespec )];
        [accessed addObject:INatMilliseconds( info->st_atimespec )];
      }
    }
    fts_close( tree );
  }
  free( rootPath );
  return result;
}
