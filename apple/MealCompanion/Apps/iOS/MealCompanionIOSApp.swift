import SwiftUI
import UIKit
import MealCore
import MealAPI
import MealPersistence
import HealthKitBridge
import HarvestUI
import UserNotifications

/// iPhone app: renders the live JADOS web app pixel-for-pixel inside a tuned native `WKWebView`
/// shell, backed by native `ASWebAuthenticationSession` Google sign-in, two-way cookie/Keychain
/// sync, and background Apple HealthKit observer queries.
@main
struct MealCompanionIOSApp: App {
    @UIApplicationDelegateAdaptor(HealthLaunchDelegate.self) private var delegate
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            JADASWebShellView(model: delegate.model)
                .preferredColorScheme(.dark)
                .tint(Color(red: 1, green: 0.384, blue: 0.267))
        }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active else { return }
            Task { await PhoneMealReminderCenter.scheduler.follow(zone: PhoneMealReminderCenter.zone) }
            guard delegate.model.isSignedIn else { return }
            Task {
                await CookLiveActivity.clear(expiredOnly: true)
                await delegate.model.startHealthObserving()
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
        UNUserNotificationCenter.current().delegate = self
        // Before the first access sheet this does nothing; the sheet registers the observers.
        Task { await model.startHealthObserving() }
        return true
    }
}
