import SwiftUI
import UIKit
import MealCore
import MealAPI
import MealPersistence
import HealthKitBridge
import HarvestUI

/// iPhone app: five tabs over the shared `CompanionModel`, with HealthKit observer queries that
/// wake the app in the background and send new data to the account's server.
@main
struct MealCompanionIOSApp: App {
    @UIApplicationDelegateAdaptor(HealthLaunchDelegate.self) private var delegate
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            CompanionTabs(model: delegate.model)
                .task { await delegate.model.load() }
        }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active else { return }
            Task {
                await delegate.model.refresh()
                await delegate.model.syncHealth()
            }
        }
    }
}

/// Observer queries must be registered at launch, including a background launch HealthKit
/// starts for background delivery, so they live in the app delegate, not in a view.
@MainActor
final class HealthLaunchDelegate: NSObject, UIApplicationDelegate {
    let model = CompanionModel(secrets: KeychainStore(), health: HealthProviders.platformDefault())

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let model = self.model
        Task {
            try? await model.health.startObserving { @Sendable in
                Task { @MainActor in await model.syncHealth() }
            }
        }
        return true
    }
}

struct CompanionTabs: View {
    @Bindable var model: CompanionModel

    var body: some View {
        TabView {
            Tab("Today", systemImage: "sun.max") { NavigationStack { TodayView(model: model) } }
            Tab("Shopping", systemImage: "cart") { NavigationStack { ShoppingView(model: model) } }
            Tab("Activity", systemImage: "figure.run") { NavigationStack { ExerciseSleepView(model: model) } }
            Tab("Coach", systemImage: "bubble.left.and.bubble.right") { NavigationStack { CoachView(model: model) } }
            Tab("Settings", systemImage: "gearshape") { NavigationStack { SettingsView(model: model) } }
        }
    }
}
