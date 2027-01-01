// Tests for ios/iNaturalistReactNative/StorageFiles.h, which lists the files
// behind each category of the Storage Usage screen. Run with ios/tests/run.sh.

#import <Foundation/Foundation.h>
#import "StorageFiles.h"

static int failures = 0;

#define CHECK( cond, ... ) do { \
  if ( !( cond ) ) { \
    failures++; \
    fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
    fprintf( stderr, __VA_ARGS__ ); \
    fprintf( stderr, "\n" ); \
  } \
} while ( 0 )

static void makeFile( NSString *path, NSUInteger length )
{
  [[NSMutableData dataWithLength:length] writeToFile:path atomically:NO];
}

static void testChangedFolders( void )
{
  NSFileManager *files = [NSFileManager defaultManager];
  NSString *root = [NSTemporaryDirectory( )
    stringByAppendingPathComponent:[NSUUID UUID].UUIDString];
  void ( ^make )( NSString *, NSUInteger ) = ^( NSString *name, NSUInteger length ) {
    NSString *path = [root stringByAppendingPathComponent:name];
    [files createDirectoryAtPath:path.stringByDeletingLastPathComponent
     withIntermediateDirectories:YES attributes:nil error:nil];
    makeFile( path, length );
  };
  make( @"Library/Caches/maps/tiles/deep/old", 5 );
  make( @"Library/Caches/maps/tiles/deep/edited", 100 );
  make( @"Documents/untouched", 7 );
  [NSThread sleepForTimeInterval:0.05];
  double since = [NSDate date].timeIntervalSince1970 * 1000;
  [NSThread sleepForTimeInterval:0.05];
  make( @"Library/Caches/maps/tiles/deep/new", 30 );
  make( @"Library/Caches/maps/tiles/new", 4 );
  make( @"Documents/photos/a/b.jpg", 9 );
  make( @"top", 2 );
  NSFileHandle *edited = [NSFileHandle fileHandleForWritingAtPath:
    [root stringByAppendingPathComponent:@"Library/Caches/maps/tiles/deep/edited"]];
  [edited writeData:[@"x" dataUsingEncoding:NSUTF8StringEncoding]];
  [edited closeFile];

  NSDictionary *found = INatChangedFolders( root, since, 10 );
  NSDictionary *expected = @{
    @"Library/Caches/maps/tiles": @{ @"files": @3, @"newBytes": @34, @"changedBytes": @100 },
    @"Documents/photos": @{ @"files": @1, @"newBytes": @9, @"changedBytes": @0 },
    @"": @{ @"files": @1, @"newBytes": @2, @"changedBytes": @0 },
  };
  CHECK( [found[@"folders"] isEqual:expected], "changed folders: %s",
         [found[@"folders"] description].UTF8String );
  CHECK( ![found[@"cut"] boolValue], "cut short" );

  for ( int i = 0; i < 70; i++ ) make( [NSString stringWithFormat:@"many/%d", i], 1 );
  CHECK( [INatChangedFolders( root, since, 0 )[@"cut"] boolValue], "not cut short" );
  CHECK( [INatChangedFolders( @"", since, 1 )[@"folders"] count] == 0, "no root" );
  [files removeItemAtPath:root error:nil];
}

int main( void )
{
  @autoreleasepool {
    testChangedFolders( );
    NSFileManager *files = [NSFileManager defaultManager];
    NSString *root = [NSTemporaryDirectory( )
      stringByAppendingPathComponent:[NSUUID UUID].UUIDString];
    [files createDirectoryAtPath:[root stringByAppendingPathComponent:@"nested/é"]
     withIntermediateDirectories:YES attributes:nil error:nil];
    makeFile( [root stringByAppendingPathComponent:@"a.jpg"], 1000 );
    makeFile( [root stringByAppendingPathComponent:@".hidden"], 3 );
    makeFile( [root stringByAppendingPathComponent:@"nested/é/b c.jpg"], 20 );
    [files createSymbolicLinkAtPath:[root stringByAppendingPathComponent:@"loop"]
                withDestinationPath:root error:nil];
    NSDate *used = [NSDate dateWithTimeIntervalSince1970:1900000000];
    [files setAttributes:@{ NSFileModificationDate: used }
            ofItemAtPath:[root stringByAppendingPathComponent:@"a.jpg"] error:nil];

    for ( NSString *path in @[root, [root stringByAppendingString:@"/"]] ) {
      NSDictionary<NSString *, NSArray *> *list = INatListFiles( path );
      NSArray *paths = list[@"paths"];
      CHECK( paths.count == 3, "listed %lu files, not 3", (unsigned long)paths.count );
      for ( NSString *key in list ) {
        CHECK( list[key].count == paths.count, "%s has another length", key.UTF8String );
      }
      NSUInteger a = [paths indexOfObject:@"a.jpg"];
      CHECK( a != NSNotFound, "a.jpg is missing" );
      if ( a != NSNotFound ) {
        CHECK( [list[@"sizes"][a] doubleValue] == 1000, "wrong size" );
        CHECK( [list[@"modified"][a] doubleValue] == 1900000000000.0, "wrong modified date" );
        CHECK( [list[@"created"][a] doubleValue] > 0, "no created date" );
        CHECK( [list[@"accessed"][a] doubleValue] > 0, "no accessed date" );
      }
      NSUInteger nested = [paths indexOfObjectPassingTest:
        ^BOOL( NSString *name, __unused NSUInteger index, __unused BOOL *stop ) {
          return [name hasSuffix:@"/b c.jpg"];
        }];
      CHECK( nested != NSNotFound, "the nested file is missing" );
    }

    NSArray *single = INatListFiles( [root stringByAppendingPathComponent:@"a.jpg"] )[@"paths"];
    CHECK( [single isEqualToArray:@[@""]], "a file as root isn't listed as itself" );
    CHECK( [INatListFiles( [root stringByAppendingPathComponent:@"none"] )[@"paths"] count] == 0,
           "a missing root lists files" );
    CHECK( [INatListFiles( @"" )[@"paths"] count] == 0, "an empty root lists files" );

    [files removeItemAtPath:root error:nil];
  }
  if ( failures == 0 ) printf( "StorageFilesTest passed\n" );
  return failures == 0 ? 0 : 1;
}
