import ActivityKit
import Foundation

// Shows the progress of background work in the Dynamic Island, on the Lock
// Screen and in the notification list. Unlike the card iOS draws for a
// BGContinuedProcessingTask, it never drops down as a banner, because no update
// here carries an alert. It gives no background time of its own: see
// sharedHelpers/continuedTask.ts for what keeps the app running.
//
// Call every method from one serial queue.
@objc( INatProgressActivity )
final class ProgressActivity: NSObject {
  // Shows progress, starting the activity if there isn't one. It can only start
  // while the app is in the foreground; until it does, each call tries again.
  @objc( showWithName:title:subtitle:pausedText:fraction: )
  static func show(
    name: String,
    title: String,
    subtitle: String,
    pausedText: String,
    fraction: Double
  ) {
    guard #available( iOS 16.2, * ) else { return }
    ProgressActivities.show(
      ProgressActivityAttributes( name: name, title: title, pausedText: pausedText ),
      state: .init( subtitle: subtitle, fraction: min( max( fraction, 0 ), 1 ) )
    )
  }

  @objc( endWithName: )
  static func end( name: String ) {
    guard #available( iOS 16.2, * ) else { return }
    ProgressActivities.end( name )
  }

  // Removes what an earlier run of the app left behind when it was terminated
  @objc static func endLeftovers() {
    guard #available( iOS 16.2, * ) else { return }
    ProgressActivities.endLeftovers()
  }
}

@available( iOS 16.2, * )
private enum ProgressActivities {
  private struct Shown {
    let activity: Activity<ProgressActivityAttributes>
    var state: ProgressActivityAttributes.ContentState
    var updatedAt: Date
  }

  // With no update for this long, the app has been suspended or terminated
  private static let staleAfter: TimeInterval = 180
  // How often unchanged progress is sent anyway, to put off going stale
  private static let refreshAfter: TimeInterval = 30

  private static var shown: [String: Shown] = [:]
  // Updates are async; each waits for the last so they can't arrive out of order
  private static var lastTask: Task<Void, Never>?

  private static func enqueue( _ work: @escaping () async -> Void ) {
    let previous = lastTask
    lastTask = Task {
      await previous?.value
      await work()
    }
  }

  static func show(
    _ attributes: ProgressActivityAttributes,
    state: ProgressActivityAttributes.ContentState
  ) {
    let now = Date()
    let content = ActivityContent( state: state, staleDate: now.addingTimeInterval( staleAfter ) )
    if let current = shown[attributes.name] {
      if current.state == state && now.timeIntervalSince( current.updatedAt ) < refreshAfter {
        return
      }
      shown[attributes.name]?.state = state
      shown[attributes.name]?.updatedAt = now
      // Does nothing if the user has swiped the activity away
      enqueue { await current.activity.update( content ) }
      return
    }
    guard ActivityAuthorizationInfo().areActivitiesEnabled,
      let activity = try? Activity.request( attributes: attributes, content: content )
    else { return }
    shown[attributes.name] = Shown( activity: activity, state: state, updatedAt: now )
  }

  static func end( _ name: String ) {
    guard let activity = shown.removeValue( forKey: name )?.activity else { return }
    enqueue { await activity.end( nil, dismissalPolicy: .immediate ) }
  }

  static func endLeftovers() {
    let leftovers = Activity<ProgressActivityAttributes>.activities
    guard !leftovers.isEmpty else { return }
    enqueue {
      for activity in leftovers {
        await activity.end( nil, dismissalPolicy: .immediate )
      }
    }
  }
}
