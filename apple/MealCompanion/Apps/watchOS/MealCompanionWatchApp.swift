import SwiftUI
import MealCore
import HealthKitBridge

/// Apple Watch: quick water logging into Apple Health and today's workouts. Workouts and sleep
/// recorded on the Watch reach the account through the iPhone app's HealthKit sync.
@main
struct MealCompanionWatchApp: App {
    var body: some Scene {
        WindowGroup { WatchHome() }
    }
}

@MainActor
@Observable
final class WatchModel {
    let health = HealthProviders.platformDefault()
    var workouts: [WorkoutRecord] = []
    var status: String?

    func load() async {
        do {
            try await health.requestAuthorization()
            workouts = try await health.recentWorkouts(days: 1)
        } catch {
            status = String(describing: error)
        }
    }

    func logWater(_ ml: Double) async {
        do {
            try await health.write(NutritionEntry(date: Date(), waterMl: ml))
            status = "Logged \(Int(ml)) ml"
        } catch {
            status = String(describing: error)
        }
    }
}

struct WatchHome: View {
    @State private var model = WatchModel()

    var body: some View {
        List {
            Section("Water") {
                ForEach([250, 500], id: \.self) { ml in
                    Button {
                        Task { await model.logWater(Double(ml)) }
                    } label: {
                        Text("+\(ml) ml")
                            .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                            .contentShape(Rectangle())
                    }
                    .accessibilityLabel("Log \(ml) milliliters of water")
                    .accessibilityHint("Saves water to Apple Health")
                }
            }
            Section("Today") {
                if model.workouts.isEmpty { Text("No workouts yet") }
                ForEach(model.workouts) { workout in
                    Text("\(workout.modality.rawValue.capitalized) · \(Int(workout.minutes)) min")
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("\(workout.modality.rawValue.capitalized) workout, \(Int(workout.minutes)) minutes")
                }
            }
            if let status = model.status {
                Text(status)
                    .font(.footnote)
                    .accessibilityLabel("Status: \(status)")
            }
        }
        .task { await model.load() }
    }
}
