import RouteCore
import SwiftUI

@main
struct CraftRoutesApp: App {
    @State private var recorder = RecordingController(
        store: try? TrackStore(folder: URL.applicationSupportDirectory.appending(path: "Recordings")),
        makeSource: { PhoneLocation() })

    init() { ExportButton.clearLeftovers() }

    var body: some Scene {
        WindowGroup { HomeView(recorder: recorder).tint(.primary) }
    }
}

struct HomeView: View {
    let recorder: RecordingController
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Label("Routes stay on this iPhone until you save a file. Only import real routes into your own private account.", systemImage: "lock")
                        .font(.callout)
                        .accessibilityElement(children: .combine)
                }
                RecordSection(recorder: recorder)
                RecordingsSection(recorder: recorder)
                #if !CRAFT_RECORDER_ONLY
                HealthSection()
                #endif
                #if DEBUG
                Section {
                    ForEach(Sport.allCases, id: \.self) { sport in
                        if let route = try? SyntheticRoute.prepare(sport) { ExportButton(route: route, synthetic: true) }
                    }
                } header: {
                    Text("Synthetic test route")
                } footer: {
                    Text("Made up, in open ocean. Needs no permission and is safe for testing. The id never changes, so a second import should not add a second activity.")
                }
                #endif
            }
            .navigationTitle("Craft Routes")
            .navigationDestination(for: UUID.self) { id in
                if let track = recorder.saved.first(where: { $0.id == id }) { RecordingDetail(track: track) }
            }
            #if !CRAFT_RECORDER_ONLY
            .navigationDestination(for: HealthWorkout.self) { HealthDetail(item: $0) }
            #endif
        }
        .onChange(of: scenePhase) { if scenePhase == .active { recorder.checkDeadline() } }
    }
}

extension Color {
    /// The warm accent in the repo's DESIGN.md, for the recording mark. Actions stay black or white.
    static let clay = Color(red: 0xB5 / 255, green: 0x56 / 255, blue: 0x2F / 255)
}
