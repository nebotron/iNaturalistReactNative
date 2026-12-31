// Stands in for React Native in LocationRelaunchTest.m
#import <Foundation/Foundation.h>
typedef void ( ^RCTPromiseResolveBlock )( id result );
typedef void ( ^RCTPromiseRejectBlock )( NSString *code, NSString *message, NSError *error );
@protocol RCTBridgeModule <NSObject>
@end
#define RCT_EXPORT_MODULE( name ) + (NSString *)moduleName { return @""; }
#define RCT_EXPORT_METHOD( method ) - (void)method
