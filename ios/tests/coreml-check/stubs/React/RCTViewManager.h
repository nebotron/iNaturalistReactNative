#import <React/RCTBridgeModule.h>
#import <UIKit/UIKit.h>
@interface RCTViewManager : NSObject <RCTBridgeModule>
- (UIView *)view;
@end
#define RCT_EXPORT_VIEW_PROPERTY( name, type ) + (NSArray *)propConfig_##name { return @[@#type]; }
