import ActivityKit
import SwiftUI
import WidgetKit

// Draws the Live Activity started by ProgressActivity.swift

private let inatGreen = Color( red: 116 / 255, green: 172 / 255, blue: 0 )

private struct ProgressIcon: View {
  let name: String

  var body: some View {
    Image( systemName: name == "usbimport" ? "square.and.arrow.down" : "arrow.up.circle.fill" )
      .foregroundColor( inatGreen )
      .accessibilityHidden( true )
  }
}

private struct ProgressRing: View {
  let context: ActivityViewContext<ProgressActivityAttributes>

  var body: some View {
    if context.isStale {
      Image( systemName: "pause.fill" )
        .foregroundColor( inatGreen )
        .accessibilityLabel( context.attributes.pausedText )
    } else {
      ProgressView( value: context.state.fraction )
        .progressViewStyle( .circular )
        .tint( inatGreen )
        .frame( width: 20, height: 20 )
        .accessibilityLabel( context.state.subtitle )
    }
  }
}

private struct ProgressDetails: View {
  let context: ActivityViewContext<ProgressActivityAttributes>

  var body: some View {
    VStack( alignment: .leading, spacing: 6 ) {
      HStack {
        ProgressIcon( name: context.attributes.name )
        Text( context.attributes.title ).font( .headline )
      }
      Text( context.isStale ? context.attributes.pausedText : context.state.subtitle )
        .font( .subheadline )
        .monospacedDigit()
      ProgressView( value: context.state.fraction ).tint( inatGreen )
    }
  }
}

struct ProgressLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration( for: ProgressActivityAttributes.self ) { context in
      ProgressDetails( context: context ).padding()
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion( .bottom ) {
          ProgressDetails( context: context )
        }
      } compactLeading: {
        ProgressIcon( name: context.attributes.name )
      } compactTrailing: {
        ProgressRing( context: context )
      } minimal: {
        ProgressRing( context: context )
      }
    }
  }
}

@main
struct ProgressWidgetBundle: WidgetBundle {
  var body: some Widget {
    ProgressLiveActivity()
  }
}
