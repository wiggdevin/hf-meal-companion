import SwiftUI
import UIKit
import MealCore
import MealAPI
import MealPersistence
import HealthKitBridge
import HarvestUI

/// iPhone app: native sign-in on first launch, then five tabs over the shared `CompanionModel`,
/// with HealthKit observer queries that wake the app in the background and send new data.
@main
struct MealCompanionIOSApp: App {
    @UIApplicationDelegateAdaptor(HealthLaunchDelegate.self) private var delegate
    @Environment(\.scenePhase) private var scenePhase
    @State private var dismissedSignIn = false

    var body: some Scene {
        WindowGroup {
            Group {
                if !delegate.model.isSignedIn && !dismissedSignIn {
                    SignInView(
                        model: delegate.model,
                        dismissLabel: "Browse offline",
                        onDismiss: { dismissedSignIn = true }
                    )
                } else {
                    CompanionTabs(model: delegate.model)
                }
            }
            .preferredColorScheme(.light)
            .tint(HarvestTheme.ink)
            .task { await delegate.model.load() }
            .onChange(of: delegate.model.isSignedIn) { _, signedIn in
                if signedIn {
                    dismissedSignIn = false
                }
            }
        }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active, delegate.model.isSignedIn else { return }
            Task {
                await delegate.model.refresh()
                await delegate.model.syncHealth()
            }
        }
    }
}

/// Observer queries must be registered at every launch, including a background launch HealthKit
/// starts for background delivery, so they live in the app delegate, not in a view.
@MainActor
final class HealthLaunchDelegate: NSObject, UIApplicationDelegate {
    let model = CompanionModel(secrets: KeychainStore(), health: HealthProviders.platformDefault())

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let model = self.model
        // Before the first access sheet this does nothing; the sheet registers the observers.
        Task { await model.startHealthObserving() }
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
