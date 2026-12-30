import ActivityKit

// What the progress Live Activity shows. Compiled into both the app, which
// starts and updates it (ProgressActivity.swift), and the widget extension,
// which draws it (iNaturalistReactNative-ProgressWidget).
@available( iOS 16.2, * )
struct ProgressActivityAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var subtitle: String
    // 0 to 1
    var fraction: Double
  }

  // The kind of work: "upload" or "usbimport"
  var name: String
  var title: String
  // Shown instead of the subtitle once updates stop coming
  var pausedText: String
}
