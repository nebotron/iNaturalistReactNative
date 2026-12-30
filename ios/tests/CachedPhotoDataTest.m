// CachedPhotoData.h: takes a photo from faster-image's cache when that's in the
// app, and downloads it when it isn't.
#import "CachedPhotoData.h"
#import <objc/runtime.h>

static int failures = 0;
#define CHECK( condition, ... ) \
  if ( !( condition ) ) { failures++; NSLog( @"FAILED: " __VA_ARGS__ ); }

// Every photo at once, as Identify asks for them, each expected to call back once
static NSArray *loadAll( NSArray<NSURL *> *urls )
{
  NSMutableArray  *results = [NSMutableArray array];
  dispatch_group_t group   = dispatch_group_create( );
  for ( NSURL *url in urls ) {
    [results addObject:[NSNull null]];
  }
  for ( NSUInteger i = 0; i < urls.count; i++ ) dispatch_group_enter( group );
  dispatch_apply( urls.count, dispatch_get_global_queue( QOS_CLASS_DEFAULT, 0 ), ^( size_t i ) {
    INatLoadPhotoData( urls[i], ^( NSData *data ) {
      @synchronized( results ) {
        results[i] = data ?: (id)@"nil";
      }
      dispatch_group_leave( group );
    } );
  } );
  long late = dispatch_group_wait( group, dispatch_time( DISPATCH_TIME_NOW, 20 * NSEC_PER_SEC ) );
  CHECK( late == 0, @"not every photo called back" );
  return results;
}

int main( void )
{
  @autoreleasepool {
    NSString *path = [NSTemporaryDirectory( ) stringByAppendingPathComponent:
      [NSUUID UUID].UUIDString];
    NSData   *bytes = [@"photo" dataUsingEncoding:NSUTF8StringEncoding];
    [bytes writeToFile:path atomically:YES];
    NSURL *there   = [NSURL fileURLWithPath:path];
    NSURL *missing = [NSURL fileURLWithPath:[path stringByAppendingString:@"-missing"]];

    // Without faster-image
    NSArray *loaded = loadAll( @[there, missing, there] );
    CHECK( [loaded[0] isEqual:bytes], @"first: %@", loaded[0] );
    CHECK( [loaded[1] isEqual:@"nil"], @"missing file: %@", loaded[1] );
    CHECK( [loaded[2] isEqual:bytes], @"third: %@", loaded[2] );

    // With it, answering from another queue as it does
    Class loader = objc_allocateClassPair( [NSObject class], "FasterImagePhotoData", 0 );
    objc_registerClassPair( loader );
    IMP load = imp_implementationWithBlock( ^( id self, NSURL *url, INatPhotoDataDone done ) {
      dispatch_async( dispatch_get_global_queue( QOS_CLASS_DEFAULT, 0 ), ^{
        done( [url isEqual:missing]
          ? nil
          : [url.lastPathComponent dataUsingEncoding:NSUTF8StringEncoding] );
      } );
    } );
    class_addMethod( object_getClass( loader ), NSSelectorFromString( @"loadURL:completion:" ),
                     load, "v@:@@?" );
    NSMutableArray<NSURL *> *urls = [NSMutableArray arrayWithObject:missing];
    for ( int i = 1; i < 200; i++ ) {
      [urls addObject:[NSURL URLWithString:
        [NSString stringWithFormat:@"https://example.com/photos/%d", i]]];
    }
    loaded = loadAll( urls );
    CHECK( [loaded[0] isEqual:@"nil"], @"cache failure: %@", loaded[0] );
    for ( NSUInteger i = 1; i < urls.count; i++ ) {
      NSData *expected = [[NSString stringWithFormat:@"%lu", (unsigned long)i]
        dataUsingEncoding:NSUTF8StringEncoding];
      CHECK( [loaded[i] isEqual:expected], @"photo %lu: %@", (unsigned long)i, loaded[i] );
    }

    [[NSFileManager defaultManager] removeItemAtPath:path error:nil];
  }
  if ( failures == 0 ) NSLog( @"CachedPhotoData: passed" );
  return failures == 0 ? 0 : 1;
}
