import Foundation
import UserNotifications

/// Local meal reminders (JA-008). No server, no push: the phone holds one daily request per meal.
/// This file has no UIKit and never touches `UNUserNotificationCenter`, so `swift test` covers it.

/// One meal of the day: its number (1 to 6) and its wall-clock time.
public struct MealReminder: Equatable, Sendable {
    public let number: Int
    public let hour: Int
    public let minute: Int

    /// `time` is strictly 24-hour `HH:MM`. Anything else is refused, never read as another time.
    public init?(number: Int, time: String) {
        guard (1...6).contains(number),
              time.wholeMatch(of: /([01][0-9]|2[0-3]):[0-5][0-9]/) != nil,
              let hour = Int(time.prefix(2)), let minute = Int(time.suffix(2)) else { return nil }
        self.number = number
        self.hour = hour
        self.minute = minute
    }

    public var time: String { String(format: "%02d:%02d", hour, minute) }

    /// The meals a page sent, `[{ number, time }]`. One bad entry refuses the whole list.
    public static func list(from value: Any?) -> [MealReminder]? {
        guard let entries = value as? [[String: Any]] else { return nil }
        let meals = entries.compactMap { entry -> MealReminder? in
            guard let number = entry["number"] as? Int, let time = entry["time"] as? String else { return nil }
            return MealReminder(number: number, time: time)
        }
        return meals.count == entries.count ? meals : nil
    }
}

/// One account's reminders and the zone their times are in.
public struct MealReminderPlan: Equatable, Sendable {
    public let owner: String
    public let meals: [MealReminder]
    public let zone: TimeZone

    public init?(owner: String, meals: [MealReminder], zone: TimeZone) {
        guard !owner.isEmpty, !meals.isEmpty, Set(meals.map(\.number)).count == meals.count else { return nil }
        self.owner = owner
        self.meals = meals.sorted { $0.number < $1.number }
        self.zone = zone
    }

    /// The same meals at the same wall-clock times in another zone.
    public func moved(to zone: TimeZone) -> MealReminderPlan? {
        MealReminderPlan(owner: owner, meals: meals, zone: zone)
    }
}

/// The plan as notification requests, and back from what the phone holds.
public enum MealReminders {
    static let prefix = "jados.meal-reminder."
    private static let ownerKey = "owner"

    public static func isOurs(_ identifier: String) -> Bool { identifier.hasPrefix(prefix) }

    /// One daily request per meal. The identifier depends on the meal number only, so setting the
    /// plan again replaces and never adds. The text shows on a lock screen: it names the meal only.
    public static func requests(for plan: MealReminderPlan) -> [UNNotificationRequest] {
        plan.meals.map { meal in
            let content = UNMutableNotificationContent()
            content.title = "Time for Meal \(meal.number)"
            content.sound = .default
            content.userInfo = [ownerKey: plan.owner]
            let at = DateComponents(timeZone: plan.zone, hour: meal.hour, minute: meal.minute)
            return UNNotificationRequest(identifier: "\(prefix)\(meal.number)", content: content,
                                         trigger: UNCalendarNotificationTrigger(dateMatching: at, repeats: true))
        }
    }

    static func owner(of request: UNNotificationRequest) -> String? {
        request.content.userInfo[ownerKey] as? String
    }

    /// The plan the phone holds, read from the requests themselves. Nil when there is none, or when
    /// one of ours is not a daily meal request or does not agree with the others.
    public static func plan(heldIn pending: [UNNotificationRequest]) -> MealReminderPlan? {
        var meals: [MealReminder] = []
        var zones: Set<TimeZone> = []
        var owners: Set<String> = []
        for request in pending where isOurs(request.identifier) {
            guard let trigger = request.trigger as? UNCalendarNotificationTrigger, trigger.repeats,
                  let hour = trigger.dateComponents.hour, let minute = trigger.dateComponents.minute,
                  let zone = trigger.dateComponents.timeZone, let owner = owner(of: request),
                  let number = Int(request.identifier.dropFirst(prefix.count)),
                  let meal = MealReminder(number: number, time: String(format: "%02d:%02d", hour, minute))
            else { return nil }
            meals.append(meal)
            zones.insert(zone)
            owners.insert(owner)
        }
        guard zones.count == 1, owners.count == 1, let zone = zones.first, let owner = owners.first else { return nil }
        return MealReminderPlan(owner: owner, meals: meals, zone: zone)
    }
}

public enum MealReminderPermission: String, Sendable {
    case notAsked, allowed, denied
}

/// What the phone holds after an operation. `ok` is false when the operation did not do its job.
public struct MealReminderState: Equatable, Sendable {
    public let ok: Bool
    public let permission: MealReminderPermission
    public let held: MealReminderPlan?

    /// The answer to the page's `request`, ready for JSON.
    public func answer(to request: String) -> [String: Any] {
        [
            "request": request,
            "ok": ok,
            "permission": permission.rawValue,
            "zone": held?.zone.identifier ?? "",
            "meals": (held?.meals ?? []).map { ["number": $0.number, "time": $0.time] as [String: Any] },
        ]
    }
}

/// The few calls the scheduler makes on the phone's notification center.
@MainActor
public protocol MealReminderCenter {
    func permission() async -> MealReminderPermission
    func askPermission() async
    func pending() async -> [UNNotificationRequest]
    func add(_ request: UNNotificationRequest) async throws
    /// Returns before the center has finished removing.
    func remove(_ identifiers: [String])
}

/// Sets, clears and reads the reminders. Operations run one at a time, in the order they were asked
/// for, and every answer is read back from the center. A set that does not fully work leaves none.
@MainActor
public final class MealReminderScheduler {
    private let center: any MealReminderCenter
    private var last: Task<Void, Never>?

    public init(center: any MealReminderCenter) { self.center = center }

    /// `ask` shows the system permission prompt when the person was never asked. A nil plan is one
    /// that could not be read: it fails like any other set.
    public func set(_ plan: MealReminderPlan?, ask: Bool) async -> MealReminderState {
        await inTurn { [self] in
            if ask, plan != nil, await center.permission() == .notAsked { await center.askPermission() }
            guard let plan, await center.permission() == .allowed, await replace(with: plan) else {
                await removeOurs()
                return await state(ok: false)
            }
            return await state(ok: true)
        }
    }

    public func clear() async -> MealReminderState {
        await inTurn { [self] in
            await removeOurs()
            return await state(ok: await ours().isEmpty)
        }
    }

    /// The answer to a page whose account is not the signed-in one: nothing is done or shown.
    public func refuse() async -> MealReminderState {
        MealReminderState(ok: false, permission: await center.permission(), held: nil)
    }

    /// The reminders of `owner`. Another account's are removed first, and ours move to `zone`.
    public func read(owner: String, zone: TimeZone) async -> MealReminderState {
        await inTurn { [self] in
            await removeUnless(owner: owner)
            await move(to: zone)
            return await state(ok: true)
        }
    }

    /// Who is signed in now. Reminders of anyone else go; nil is nobody, so all of ours go.
    public func keepOnly(owner: String?) async {
        await inTurn { [self] in await removeUnless(owner: owner) }
    }

    /// The phone's zone now. Reminders set in another zone keep their times and move to this one.
    public func follow(zone: TimeZone) async {
        await inTurn { [self] in await move(to: zone) }
    }

    // MARK: - Steps, each inside a turn

    private func inTurn<T: Sendable>(_ work: @escaping @MainActor () async -> T) async -> T {
        let before = last
        let task = Task { @MainActor in
            await before?.value
            return await work()
        }
        last = Task { _ = await task.value }
        return await task.value
    }

    private func state(ok: Bool) async -> MealReminderState {
        MealReminderState(ok: ok, permission: await center.permission(),
                          held: MealReminders.plan(heldIn: await center.pending()))
    }

    private func replace(with plan: MealReminderPlan) async -> Bool {
        let requests = MealReminders.requests(for: plan)
        let wanted = Set(requests.map(\.identifier))
        await remove(await ours().map(\.identifier).filter { !wanted.contains($0) })
        do {
            for request in requests { try await center.add(request) }
        } catch {
            return false
        }
        return MealReminders.plan(heldIn: await center.pending()) == plan
    }

    private func move(to zone: TimeZone) async {
        guard let held = MealReminders.plan(heldIn: await center.pending()), held.zone != zone,
              await center.permission() == .allowed, let moved = held.moved(to: zone) else { return }
        if await !replace(with: moved) { await removeOurs() }
    }

    private func removeUnless(owner: String?) async {
        if await ours().contains(where: { owner == nil || MealReminders.owner(of: $0) != owner }) { await removeOurs() }
    }

    private func ours() async -> [UNNotificationRequest] {
        await center.pending().filter { MealReminders.isOurs($0.identifier) }
    }

    private func removeOurs() async { await remove(await ours().map(\.identifier)) }

    /// The center removes in the background, so this waits (at most one second) until they are gone.
    private func remove(_ identifiers: [String]) async {
        guard !identifiers.isEmpty else { return }
        center.remove(identifiers)
        for _ in 0..<20 {
            if await !center.pending().contains(where: { identifiers.contains($0.identifier) }) { return }
            try? await Task.sleep(for: .milliseconds(50))
        }
    }
}
