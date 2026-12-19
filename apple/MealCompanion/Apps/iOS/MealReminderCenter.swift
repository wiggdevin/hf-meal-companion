import Foundation
import MealCore
import UserNotifications
@MainActor
struct PhoneMealReminderCenter: MealReminderCenter {
    static let scheduler = MealReminderScheduler(center: PhoneMealReminderCenter())
    static var zone: String { NSTimeZone.resetSystemTimeZone(); return TimeZone.current.identifier }
    private var center: UNUserNotificationCenter { .current() }
    func permission() async -> MealReminderPermission {
        switch await center.notificationSettings().authorizationStatus {
        case .notDetermined: .notAsked
        case .authorized, .provisional, .ephemeral: .allowed
        default: .denied }
    }
    func askPermission() async { _ = try? await center.requestAuthorization(options: [.alert, .sound]) }
    func pending() async -> [UNNotificationRequest] { await center.pendingNotificationRequests() }
    func add(_ request: UNNotificationRequest) async throws { try await center.add(request) }
    func remove(_ identifiers: [String]) {
        center.removePendingNotificationRequests(withIdentifiers: identifiers)
        center.removeDeliveredNotifications(withIdentifiers: identifiers)
    }
}
extension HealthLaunchDelegate: UNUserNotificationCenterDelegate {
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler(MealReminders.isOurs(notification.request.identifier) ? [.banner, .list, .sound] : [])
    }
}
