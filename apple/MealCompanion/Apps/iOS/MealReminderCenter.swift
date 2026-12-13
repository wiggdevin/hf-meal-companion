import Foundation
import MealCore
import UserNotifications

/// The phone's real notification center behind `MealReminderScheduler` (the rules and their tests
/// are in `Sources/MealCore/MealReminders.swift`).
@MainActor
struct PhoneMealReminderCenter: MealReminderCenter {
    static let scheduler = MealReminderScheduler(center: PhoneMealReminderCenter())

    /// The zone the phone is in now, read again because it can change while the app sleeps.
    static var zone: TimeZone {
        NSTimeZone.resetSystemTimeZone()
        return TimeZone(identifier: TimeZone.current.identifier) ?? .current
    }

    private var center: UNUserNotificationCenter { .current() }

    func permission() async -> MealReminderPermission {
        switch await center.notificationSettings().authorizationStatus {
        case .notDetermined: .notAsked
        case .authorized, .provisional, .ephemeral: .allowed
        default: .denied
        }
    }

    func askPermission() async { _ = try? await center.requestAuthorization(options: [.alert, .sound]) }

    func pending() async -> [UNNotificationRequest] { await center.pendingNotificationRequests() }

    func add(_ request: UNNotificationRequest) async throws { try await center.add(request) }

    func remove(_ identifiers: [String]) {
        center.removePendingNotificationRequests(withIdentifiers: identifiers)
        center.removeDeliveredNotifications(withIdentifiers: identifiers)
    }
}

/// iOS hides a notification while its app is open unless the app says otherwise.
extension HealthLaunchDelegate: UNUserNotificationCenterDelegate {
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler(MealReminders.isOurs(notification.request.identifier) ? [.banner, .list, .sound] : [])
    }
}
