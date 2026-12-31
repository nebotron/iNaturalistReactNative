// Stands in for UIKit, which macOS lacks, in LocationRelaunchTest.m
#import <Foundation/Foundation.h>
typedef NS_ENUM( NSInteger, UIApplicationState ) { UIApplicationStateActive };
@interface UIApplication : NSObject
@property (class, nonatomic, readonly) UIApplication *sharedApplication;
@property (nonatomic, readonly) UIApplicationState applicationState;
@end
static NSNotificationName const UIApplicationDidBecomeActiveNotification = @"active";
static NSNotificationName const UIApplicationDidEnterBackgroundNotification = @"background";
