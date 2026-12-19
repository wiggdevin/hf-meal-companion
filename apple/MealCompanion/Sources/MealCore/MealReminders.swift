import Foundation
import UserNotifications

// Local daily meal reminders (JA-008): no server, no push, no UIKit.
public struct MealReminder: Equatable, Sendable {
    public let number, hour, minute: Int
    public init?(number: Int, time: String) {
        guard (1...6).contains(number), time.wholeMatch(of: /([01][0-9]|2[0-3]):[0-5][0-9]/) != nil,
              let hour = Int(time.prefix(2)), let minute = Int(time.suffix(2)) else { return nil }
        (self.number, self.hour, self.minute) = (number, hour, minute)
    }
    public var time: String { String(format: "%02d:%02d", hour, minute) }
    public static func list(from value: Any?) -> [MealReminder]? {
        guard let entries = value as? [[String: Any]] else { return nil }
        let meals = entries.compactMap { entry -> MealReminder? in
            guard let raw = entry["number"], !isBoolean(raw), let number = raw as? Int,
                  let time = entry["time"] as? String else { return nil }
            return MealReminder(number: number, time: time)
        }
        return meals.count == entries.count ? meals : nil
    }
    public static func ask(from value: Any?) -> Bool? {
        guard let value else { return false }
        return isBoolean(value) ? value as? Bool : nil
    }
    private static func isBoolean(_ value: Any) -> Bool { CFGetTypeID(value as CFTypeRef) == CFBooleanGetTypeID() }
}
public struct MealReminderPlan: Equatable, Sendable {
    public let owner: String
    public let meals: [MealReminder]
    public init?(owner: String, meals: [MealReminder]) {
        guard !owner.isEmpty, !meals.isEmpty, Set(meals.map(\.number)).count == meals.count else { return nil }
        (self.owner, self.meals) = (owner, meals.sorted { $0.number < $1.number })
    }
}
public enum MealReminders {
    static let prefix = "jados.meal-reminder."
    private static let ownerKey = "owner"
    public static func isOurs(_ identifier: String) -> Bool { identifier.hasPrefix(prefix) }
    static func owner(of request: UNNotificationRequest) -> String? { request.content.userInfo[ownerKey] as? String }
    public static func requests(for plan: MealReminderPlan) -> [UNNotificationRequest] {
        plan.meals.map { meal in
            let content = UNMutableNotificationContent()
            content.title = "Time for Meal \(meal.number)"
            content.sound = .default
            content.userInfo = [ownerKey: plan.owner]
            // Omit timeZone so reminders follow the phone's wall clock across travel.
            let at = DateComponents(hour: meal.hour, minute: meal.minute)
            let trigger = UNCalendarNotificationTrigger(dateMatching: at, repeats: true)
            return UNNotificationRequest(identifier: "\(prefix)\(meal.number)", content: content, trigger: trigger)
        }
    }
    public static func plan(heldIn pending: [UNNotificationRequest]) -> MealReminderPlan? {
        var meals: [MealReminder] = []
        var owners: Set<String> = []
        for req in pending where isOurs(req.identifier) {
            guard let trig = req.trigger as? UNCalendarNotificationTrigger, trig.repeats,
                  let h = trig.dateComponents.hour, let m = trig.dateComponents.minute,
                  let owner = owner(of: req), let num = Int(req.identifier.dropFirst(prefix.count)),
                  let meal = MealReminder(number: num, time: String(format: "%02d:%02d", h, m)) else { return nil }
            meals.append(meal)
            owners.insert(owner)
        }
        guard owners.count == 1, let owner = owners.first else { return nil }
        return MealReminderPlan(owner: owner, meals: meals)
    }
}
public enum MealReminderPermission: String, Sendable { case notAsked, allowed, denied }
public struct MealReminderState: Equatable, Sendable {
    public let ok: Bool
    public let permission: MealReminderPermission
    public let held: MealReminderPlan?
    public let pending: Int
    public func answer(to request: String, zone: String) -> [String: Any] {
        ["request": request, "ok": ok, "permission": permission.rawValue, "zone": zone, "pending": pending,
         "meals": (held?.meals ?? []).map { ["number": $0.number, "time": $0.time] as [String: Any] }]
    }
}
@MainActor
public protocol MealReminderCenter {
    func permission() async -> MealReminderPermission
    func askPermission() async
    func pending() async -> [UNNotificationRequest]
    func add(_ request: UNNotificationRequest) async throws
    func remove(_ identifiers: [String])
}
@MainActor
public final class MealReminderScheduler {
    private let center: any MealReminderCenter
    private var last: Task<Void, Never>?
    public init(center: any MealReminderCenter) { self.center = center }
    public func set(_ plan: MealReminderPlan?, ask: Bool) async -> MealReminderState {
        await inTurn { [self] in
            if ask, plan != nil, await center.permission() == .notAsked { await center.askPermission() }
            guard let plan, await center.permission() == .allowed, await replace(with: plan) else {
                await removeOurs()
                return await state(for: plan?.owner, worked: false)
            }
            return await state(for: plan.owner)
        }
    }
    public func clear() async -> MealReminderState { await inTurn { [self] in await removeOurs(); return await state(for: nil) } }
    public func refuse() async -> MealReminderState { await inTurn { [self] in await state(for: nil, worked: false) } }
    public func read(owner: String) async -> MealReminderState {
        await inTurn { [self] in await removeUnless(owner: owner); return await state(for: owner) }
    }
    public func keepOnly(owner: String?) async { await inTurn { [self] in await removeUnless(owner: owner) } }
    private func inTurn<T: Sendable>(_ work: @escaping @MainActor () async -> T) async -> T {
        let before = last
        let task = Task { @MainActor in await before?.value; return await work() }
        last = Task { _ = await task.value }
        return await task.value
    }
    private func state(for owner: String?, worked: Bool = true) async -> MealReminderState {
        let left = await ours()
        let held = MealReminders.plan(heldIn: left).flatMap { $0.owner == owner ? $0 : nil }
        return MealReminderState(ok: worked && (held != nil || left.isEmpty),
                                 permission: await center.permission(), held: held, pending: left.count)
    }
    private func replace(with plan: MealReminderPlan) async -> Bool {
        let requests = MealReminders.requests(for: plan)
        let wanted = Set(requests.map(\.identifier))
        await remove(await ours().map(\.identifier).filter { !wanted.contains($0) })
        do { for req in requests { try await center.add(req) } } catch { return false }
        return MealReminders.plan(heldIn: await center.pending()) == plan
    }
    private func removeUnless(owner: String?) async {
        if await ours().contains(where: { owner == nil || MealReminders.owner(of: $0) != owner }) { await removeOurs() }
    }
    private func ours() async -> [UNNotificationRequest] { await center.pending().filter { MealReminders.isOurs($0.identifier) } }
    private func removeOurs() async { await remove(await ours().map(\.identifier)) }
    private func remove(_ identifiers: [String]) async {
        guard !identifiers.isEmpty else { return }
        center.remove(identifiers)
        for _ in 0..<20 {
            if await !center.pending().contains(where: { identifiers.contains($0.identifier) }) { return }
            try? await Task.sleep(for: .milliseconds(50))
        }
    }
}
