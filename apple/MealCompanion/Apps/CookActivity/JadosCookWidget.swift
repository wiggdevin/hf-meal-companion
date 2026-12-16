import SwiftUI
import WidgetKit
import ActivityKit

private let cyan = Color(red: 0.384, green: 0.871, blue: 1)

@main
struct JadosCookWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: CookAttributes.self) { context in
            HStack(spacing: 12) {
                Image(systemName: "timer")
                    .font(.system(size: 34, weight: .medium))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text("Cook mode").font(.headline)
                    Text("Step \(context.attributes.step) of \(context.attributes.total)")
                        .font(.footnote)
                        .foregroundStyle(.white.opacity(0.75))
                }
                Spacer()
                countdown(context).font(.system(size: 30, weight: .medium)).frame(maxWidth: 130)
            }
            .foregroundStyle(cyan)
            .padding(.horizontal, 20).padding(.vertical, 14)
            .accessibilityElement(children: .combine)
            .activityBackgroundTint(.black)
            .activitySystemActionForegroundColor(cyan)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Label("Cook mode", systemImage: "timer").foregroundStyle(cyan)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    countdown(context).foregroundStyle(cyan)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    Text("Step \(context.attributes.step) of \(context.attributes.total)").font(.subheadline)
                }
            } compactLeading: {
                Image(systemName: "timer").foregroundStyle(cyan)
                    .accessibilityLabel("Cook timer")
            } compactTrailing: {
                countdown(context).frame(width: 57).foregroundStyle(cyan)
            } minimal: {
                Image(systemName: "timer").foregroundStyle(cyan)
                    .accessibilityLabel("Cook timer, step \(context.attributes.step) of \(context.attributes.total)")
            }
            .keylineTint(cyan)
        }
    }

    @ViewBuilder
    private func countdown(_ context: ActivityViewContext<CookAttributes>) -> some View {
        if context.isStale {
            Text("Done")
                .accessibilityLabel("Timer finished")
        } else {
            Text(timerInterval: context.state.start...context.state.end, countsDown: true)
                .monospacedDigit().multilineTextAlignment(.trailing).minimumScaleFactor(0.55)
        }
    }
}
