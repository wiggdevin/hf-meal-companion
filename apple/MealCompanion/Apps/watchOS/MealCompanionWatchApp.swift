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
                    Button("+\(ml) ml") { Task { await model.logWater(Double(ml)) } }
                }
            }
            Section("Today") {
                if model.workouts.isEmpty { Text("No workouts yet") }
                ForEach(model.workouts) { workout in
                    Text("\(workout.modality.rawValue.capitalized) · \(Int(workout.minutes)) min")
                }
            }
            if let status = model.status { Text(status).font(.footnote) }
        }
        .task { await model.load() }
    }
}
