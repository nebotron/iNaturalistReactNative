#import <Foundation/Foundation.h>
#include <fts.h>
#include <string.h>
#include <sys/stat.h>

// Every regular file under a directory with its size and dates, for the
// Storage Usage screen. react-native-fs doesn't report when a file was last
// read, and lists one directory per call. Header-only and free of React
// Native so ios/tests/StorageFilesTest.m can run it on a Mac.

static inline NSNumber *INatMilliseconds( struct timespec time )
{
  return @( (double)time.tv_sec * 1000.0 + (double)( time.tv_nsec / 1000000 ) );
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
