#import <Foundation/Foundation.h>

// What TextFile.m writes with, kept free of React Native so that
// ios/tests/TextFileWriteTest.m can run it.

// Writes contents to path as UTF-8, replacing any file there, and creates the
// directory holding it if it doesn't exist yet
static inline BOOL INatWriteText( NSString *path, NSString *contents, NSError **error )
{
  NSString *directory = [path stringByDeletingLastPathComponent];
  return [[NSFileManager defaultManager] createDirectoryAtPath:directory
                                   withIntermediateDirectories:YES
                                                    attributes:nil
                                                         error:error]
    && [contents writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:error];
}

// Whether the file at path holds exactly these contents as UTF-8. No if there is
// no such file, or if the contents can't be encoded.
static inline BOOL INatTextFileHolds( NSString *path, NSString *contents )
{
  NSData *wanted = [contents dataUsingEncoding:NSUTF8StringEncoding];
  if ( !wanted ) return NO;
  NSData *saved = [NSData dataWithContentsOfFile:path
                                         options:NSDataReadingMappedIfSafe
                                           error:nil];
  return saved && [saved isEqualToData:wanted];
}
