// Tests for ios/iNaturalistReactNative/TextFileWrite.h, which writes the HTTP
// cache's files and tells whether one already holds a response. Run with
// ios/tests/run.sh.

#import <Foundation/Foundation.h>
#import "TextFileWrite.h"

static int failures = 0;

#define CHECK( cond, ... ) do { \
  if ( !( cond ) ) { \
    failures++; \
    fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
    fprintf( stderr, __VA_ARGS__ ); \
    fprintf( stderr, "\n" ); \
  } \
} while ( 0 )

int main( void )
{
  @autoreleasepool {
    NSString *root = [NSTemporaryDirectory( )
      stringByAppendingPathComponent:[NSUUID UUID].UUIDString];
    NSString *path = [root stringByAppendingPathComponent:@"cache/a.json"];
    NSString *body = @"{\"name\":\"naïve café 🐦\"}";

    CHECK( !INatTextFileHolds( path, body ), "a missing file holds a body" );
    CHECK( !INatTextFileHolds( path, @"" ), "a missing file holds an empty body" );

    NSError *error = nil;
    CHECK( INatWriteText( path, body, &error ), "%s", error.localizedDescription.UTF8String );
    CHECK( [[NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:nil]
      isEqualToString:body], "read back something else" );
    CHECK( INatTextFileHolds( path, body ), "doesn't hold what was written" );
    CHECK( !INatTextFileHolds( path, @"{\"name\":\"naïve cafe 🐦\"}" ), "holds another body" );
    // Shorter, and the start of what's there
    CHECK( !INatTextFileHolds( path, @"{\"name\"" ), "holds the start of a body" );

    CHECK( INatWriteText( path, @"", nil ), "couldn't replace the file" );
    CHECK( INatTextFileHolds( path, @"" ), "doesn't hold the empty body" );
    CHECK( !INatTextFileHolds( path, body ), "still holds the old body" );

    // Half of a surrogate pair has no UTF-8 form
    unichar half = 0xD83D;
    NSString *broken = [NSString stringWithCharacters:&half length:1];
    CHECK( !INatTextFileHolds( path, broken ), "holds text that can't be encoded" );

    // A file where the directory should be
    error = nil;
    CHECK( !INatWriteText( [path stringByAppendingPathComponent:@"b.json"], body, &error ),
      "wrote inside a file" );
    CHECK( error != nil, "no error for a failed write" );

    // The module's queue writes one at a time, but the same file may be read
    // elsewhere meanwhile: always one whole body or the other
    INatWriteText( path, body, nil );
    dispatch_apply( 200, dispatch_get_global_queue( QOS_CLASS_DEFAULT, 0 ), ^( size_t i ) {
      @autoreleasepool {
        if ( i % 2 ) INatWriteText( path, i % 4 == 1 ? body : @"other", nil );
        else INatTextFileHolds( path, body );
      }
    } );
    CHECK( INatTextFileHolds( path, body ) || INatTextFileHolds( path, @"other" ),
      "a mix of two bodies" );

    [[NSFileManager defaultManager] removeItemAtPath:root error:nil];
  }
  if ( failures == 0 ) printf( "TextFileWrite: all checks passed\n" );
  return failures == 0 ? 0 : 1;
}
