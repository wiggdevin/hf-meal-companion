import RouteCore
import SwiftUI

struct RecordSection: View {
    let recorder: RecordingController
    @Environment(\.openURL) private var openURL
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var discarding = false

    var body: some View {
        Section {
            if let track = recorder.active {
                active(track)
            } else if recorder.isWaiting {
                waiting
            } else {
                ForEach(Sport.allCases, id: \.self) { sport in
                    Button {
                        withAnimation(reduceMotion ? nil : .snappy(duration: 0.2)) {
                            recorder.start(sport)
                        }
                    } label: {
                        Label("Start \(sport.rawValue)", systemImage: sport.symbol)
                            .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                            .contentShape(Rectangle())
                    }
                    .accessibilityHint("Starts recording a GPS \(sport.rawValue) route on this iPhone")
                }
            }
            if let notice = recorder.notice { message(notice) }
        } header: {
            Text("Record")
                .accessibilityAddTraits(.isHeader)
        } footer: {
            Text("Recording goes on with the screen locked, and iOS shows its location indicator. Location is off when you pause, end or discard.")
        }
        .confirmationDialog("Discard this recording?", isPresented: $discarding, titleVisibility: .visible) {
            Button("Discard", role: .destructive) { recorder.discard() }
            Button("Keep recording", role: .cancel) {}
        } message: {
            Text("Its points are deleted from this iPhone.")
        }
    }

    @ViewBuilder private func active(_ track: RecordedTrack) -> some View {
        let paused = track.phase == .paused
        let statusText = status(track)
        VStack(alignment: .leading, spacing: 4) {
            Label {
                Text(paused ? "Paused" : "Recording \(track.sport.rawValue)")
            } icon: {
                Image(systemName: paused ? "pause.circle" : "record.circle")
                    .foregroundStyle(paused ? Color.primary : Color.clay)
                    .accessibilityHidden(true)
            }
            .font(.headline)
            Text("\(track.pointCount) points").font(.title2.weight(.semibold)).monospacedDigit()
            Text(statusText).note()
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
            RouteAccessibility.activeRecordingSummary(
                sportName: track.sport.rawValue,
                paused: paused,
                pointCount: track.pointCount,
                statusText: statusText
            )
        )
        if recorder.isWaiting {
            waiting
        } else if paused {
            Button {
                withAnimation(reduceMotion ? nil : .snappy(duration: 0.2)) { recorder.resume() }
            } label: {
                Label("Resume", systemImage: "play.fill")
                    .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .accessibilityHint("Resumes GPS route recording")
        } else {
            Button {
                withAnimation(reduceMotion ? nil : .snappy(duration: 0.2)) { recorder.pause() }
            } label: {
                Label("Pause", systemImage: "pause.fill")
                    .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .accessibilityHint("Pauses GPS location tracking")
        }
        Button {
            withAnimation(reduceMotion ? nil : .snappy(duration: 0.2)) { recorder.end() }
        } label: {
            Label("End and keep", systemImage: "stop.fill")
                .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
        }
        .accessibilityHint("Stops recording and saves this route on this iPhone")
        Button(role: .destructive) {
            discarding = true
        } label: {
            Label("Discard", systemImage: "trash")
                .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
        }
        .accessibilityHint("Asks for confirmation before deleting this recording")
    }

    private func status(_ track: RecordedTrack) -> String {
        let begun = "Started \(track.start.date.formatted(date: .omitted, time: .shortened))"
        let refused = recorder.refused > 0 ? " · \(recorder.refused) poor or old points skipped" : ""
        if track.phase == .recording, track.segments.last?.isEmpty ?? true { return begun + " · Waiting for GPS" + refused }
        return begun + refused
    }

    @ViewBuilder private var waiting: some View {
        Group {
            if dynamicTypeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 6) {
                    ProgressView().accessibilityHidden(true)
                    Text("Waiting for location access")
                }
            } else {
                HStack {
                    ProgressView().accessibilityHidden(true)
                    Text("Waiting for location access")
                }
            }
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Waiting for location access")
        Button {
            recorder.cancelWaiting()
        } label: {
            Text("Cancel")
                .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
        }
        .accessibilityHint("Cancels waiting for location access")
    }

    @ViewBuilder private func message(_ notice: RecordingController.Notice) -> some View {
        Label(notice.text, systemImage: "exclamationmark.triangle")
            .font(.callout)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Alert: \(notice.text)")
        if notice.opensSettings {
            Button {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            } label: {
                Label("Open Settings", systemImage: "gear")
                    .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .accessibilityHint("Opens iOS Settings for Craft Routes")
        }
    }
}

private extension RecordingController.Notice {
    var text: String {
        switch self {
        case .denied: "Location is off for Craft Routes. Turn it on in Settings to record."
        case .restricted: "This iPhone does not allow location for apps. Recording is unavailable."
        case .approximate: "Recording needs Precise Location. You can turn it on in Settings."
        case .accessLost: "Location access changed, so the recording stopped. The points until then are saved."
        case .locationFailed: "The iPhone stopped giving locations, so the recording stopped. The points until then are saved."
        case .storageFailed: "The iPhone could not save or read recordings. Check the free space, then open the app again."
        case .tooManySegments: "A recording can have 128 parts. End this one and start another."
        case .dayLimit: "The recording reached 24 hours and was ended and saved."
        }
    }

    var opensSettings: Bool { [.denied, .approximate, .accessLost].contains(self) }
}

struct RecordingsSection: View {
    let recorder: RecordingController
    @State private var deleting: RecordedTrack?

    var body: some View {
        if !recorder.saved.isEmpty {
            Section("Recordings on this iPhone") {
                ForEach(recorder.saved) { track in
                    let dayText = Format.day(track.start.date)
                    NavigationLink(value: track.id) {
                        Label {
                            VStack(alignment: .leading) {
                                Text("\(track.sport.title), \(dayText)")
                                Text(track.phase == .ended ? "\(track.pointCount) points" : "\(track.pointCount) points · interrupted").note()
                            }
                        } icon: {
                            Image(systemName: track.sport.symbol)
                                .accessibilityHidden(true)
                        }
                        .frame(minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel(
                        RouteAccessibility.savedRecordingSummary(
                            sportTitle: track.sport.title,
                            dateText: dayText,
                            pointCount: track.pointCount,
                            ended: track.phase == .ended
                        )
                    )
                    .accessibilityHint("Opens route summary and export")
                    .accessibilityAddTraits(.isButton)
                    .swipeActions { Button("Delete", role: .destructive) { deleting = track } }
                }
            }
            .confirmationDialog("Delete this recording?", isPresented: Binding(present: $deleting), titleVisibility: .visible, presenting: deleting) { track in
                Button("Delete", role: .destructive) { recorder.delete(track.id) }
                Button("Cancel", role: .cancel) {}
            } message: { _ in
                Text("The route is removed from this iPhone. Files you exported stay where you saved them.")
            }
        }
    }
}

struct RecordingDetail: View {
    let track: RecordedTrack

    var body: some View {
        List {
            switch Result(catching: { try track.prepare() }) {
            case let .success(route):
                Section { RouteSummary(route: route) }
                Section { ExportButton(route: route) }
            case let .failure(error):
                Text(error.localizedDescription)
            }
            if track.phase != .ended {
                Text("The app closed before you ended this recording. It stops at the last saved moment.").note()
            }
        }
        .navigationTitle(track.sport.title)
        .navigationBarTitleDisplayMode(.inline)
    }
}
