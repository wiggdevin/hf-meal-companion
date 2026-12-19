import SwiftUI
import UIKit
import MealCore
import MealAPI
import MealPersistence
import HealthKitBridge
import HarvestUI
import UserNotifications
@main
struct MealCompanionIOSApp: App {
    @UIApplicationDelegateAdaptor(HealthLaunchDelegate.self) private var delegate
    @Environment(\.scenePhase) private var scenePhase
    var body: some Scene {
        WindowGroup {
            JADASWebShellView(model: delegate.model)
                .preferredColorScheme(.dark).tint(HarvestTheme.clay)
        }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active, delegate.model.isSignedIn else { return }
            Task {
                await CookLiveActivity.clear(expiredOnly: true)
                await delegate.model.startHealthObserving()
                await delegate.model.syncHealth()
            }
        }
    }
}
/// Registered at launch so HealthKit background deliveries wake the observer queries.
@MainActor
final class HealthLaunchDelegate: NSObject, UIApplicationDelegate {
    let model = CompanionModel(secrets: KeychainStore(), health: HealthProviders.platformDefault())
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let model = self.model
        UNUserNotificationCenter.current().delegate = self
        Task { await model.startHealthObserving() }
        return true }
}
