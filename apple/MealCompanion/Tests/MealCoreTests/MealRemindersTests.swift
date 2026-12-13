import Foundation
import Testing
import UserNotifications
@testable import MealCore

/// A stand-in for the phone's notification center. Like the real one it replaces by identifier,
/// and it can finish a removal only after `remove` has returned.
@MainActor
private final class FakeCenter: MealReminderCenter {
    var status: MealReminderPermission = .allowed
    var answer: MealReminderPermission = .allowed
    var asked = 0
    var added: [String] = []
    var held: [UNNotificationRequest] = []
    var failAddNumber: Int?
    var slowRemovals = 0
    private var leaving: Set<String> = []

    func permission() async -> MealReminderPermission { status }
    func askPermission() async {
        asked += 1
        await Task.yield()
        status = answer
    }
    func pending() async -> [UNNotificationRequest] {
        if slowRemovals > 0 { slowRemovals -= 1 } else {
            held.removeAll { leaving.contains($0.identifier) }
            leaving = []
        }
        return held
    }
    func add(_ request: UNNotificationRequest) async throws {
        added.append(request.identifier)
        if let failAddNumber, added.count == failAddNumber { throw CocoaError(.featureUnsupported) }
        held.removeAll { $0.identifier == request.identifier }
        held.append(request)
    }
    func remove(_ identifiers: [String]) { leaving.formUnion(identifiers) }
}

@MainActor
@Suite("Meal reminders")
struct MealRemindersTests {
    func plan(_ times: [String], owner: String = "https://app|a") -> MealReminderPlan {
        let meals = times.enumerated().map { MealReminder(number: $0.offset + 1, time: $0.element)! }
        return MealReminderPlan(owner: owner, meals: meals)!
    }

    /// iOS let it work and holds exactly `plan` (nil: none of ours).
    func done(_ plan: MealReminderPlan?) -> MealReminderState {
        MealReminderState(ok: true, permission: .allowed, held: plan, pending: plan?.meals.count ?? 0)
    }

    func stranger() -> UNNotificationRequest {
        UNNotificationRequest(identifier: "someone-else", content: UNMutableNotificationContent(), trigger: nil)
    }

    @Test("requests have stable identifiers, repeat daily and name the meal only")
    func requests() throws {
        let early = MealReminders.requests(for: plan(["08:00", "12:30"]))
        let late = MealReminders.requests(for: plan(["09:15", "13:00"]))
        #expect(early.map(\.identifier) == ["jados.meal-reminder.1", "jados.meal-reminder.2"])
        #expect(early.map(\.identifier) == late.map(\.identifier))
        #expect(early.map(\.content.title) == ["Time for Meal 1", "Time for Meal 2"])
        for request in early {
            #expect(request.content.body.isEmpty && request.content.subtitle.isEmpty)
            let trigger = try #require(request.trigger as? UNCalendarNotificationTrigger)
            #expect(trigger.repeats)
        }
    }

    @Test("a bad time, number, repeat or empty day is refused", arguments: [
        "8:00", "24:00", "12:60", "", "12:30 ", "ab:cd", "+1:30", "١٢:30",
    ])
    func refusesBadTimes(time: String) {
        #expect(MealReminder(number: 1, time: time) == nil)
        #expect(MealReminder(number: 7, time: "08:00") == nil)
        #expect(MealReminder(number: 0, time: "08:00") == nil)
        let meal = MealReminder(number: 1, time: "08:00")!
        #expect(MealReminderPlan(owner: "a", meals: [meal, meal]) == nil)
        #expect(MealReminderPlan(owner: "a", meals: []) == nil)
        #expect(MealReminderPlan(owner: "", meals: [meal]) == nil)
    }

    @Test("the page's list is read strictly and the answer names what is held")
    func wire() throws {
        #expect(MealReminder.list(from: [["number": 1, "time": "08:00"], ["number": 2, "time": "12:30"]])
            == plan(["08:00", "12:30"]).meals)
        #expect(MealReminder.list(from: [["number": 1, "time": "08:00"], ["number": 2, "time": "noon"]]) == nil)
        #expect(MealReminder.list(from: [["number": 1.5, "time": "08:00"]]) == nil)
        #expect(MealReminder.list(from: "08:00") == nil)

        let held = done(plan(["08:00"])).answer(to: "r1", zone: "America/Denver")
        let json = String(data: try JSONSerialization.data(withJSONObject: held, options: [.sortedKeys, .withoutEscapingSlashes]),
                          encoding: .utf8)
        #expect(json == #"{"meals":[{"number":1,"time":"08:00"}],"ok":true,"pending":1,"permission":"allowed","request":"r1","zone":"America/Denver"}"#)
        let none = MealReminderState(ok: false, permission: .notAsked, held: nil, pending: 0).answer(to: "r2", zone: "UTC")
        #expect((none["meals"] as? [Any])?.isEmpty == true)
    }

    /// The next `count` times the trigger matches after `start` on a phone in `zone`.
    func fires(_ request: UNNotificationRequest, in zone: String, after start: String, count: Int) throws -> [Date] {
        let trigger = try #require(request.trigger as? UNCalendarNotificationTrigger)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(identifier: zone))
        var at = try #require(ISO8601DateFormatter().date(from: start))
        return try (0..<count).map { _ in
            at = try #require(calendar.nextDate(after: at, matching: trigger.dateComponents, matchingPolicy: .nextTime))
            return at
        }
    }

    @Test("08:00 stays 08:00 across both daylight-saving changes")
    func daylightSaving() throws {
        let request = MealReminders.requests(for: plan(["08:00"]))[0]
        let utc = ISO8601DateFormatter()
        // Denver: clocks go forward on 2026-03-08 and back on 2026-11-01.
        #expect(try fires(request, in: "America/Denver", after: "2026-03-07T00:00:00Z", count: 3).map(utc.string(from:)) == [
            "2026-03-07T15:00:00Z", "2026-03-08T14:00:00Z", "2026-03-09T14:00:00Z",
        ])
        #expect(try fires(request, in: "America/Denver", after: "2026-10-31T00:00:00Z", count: 3).map(utc.string(from:)) == [
            "2026-10-31T14:00:00Z", "2026-11-01T15:00:00Z", "2026-11-02T15:00:00Z",
        ])
    }

    @Test("setting twice never duplicates, and fewer meals remove the old ones")
    func setTwice() async {
        let center = FakeCenter()
        center.held = [stranger()]
        let scheduler = MealReminderScheduler(center: center)
        let five = plan(["07:30", "10:30", "13:30", "16:30", "19:30"])
        _ = await scheduler.set(five, ask: true)
        let again = await scheduler.set(five, ask: true)
        #expect(again == done(five))
        #expect(center.held.count == 6)

        center.slowRemovals = 4
        let three = plan(["08:00", "12:30", "18:30"])
        #expect(await scheduler.set(three, ask: false) == done(three))
        #expect(Set(center.held.map(\.identifier)) == [
            "someone-else", "jados.meal-reminder.1", "jados.meal-reminder.2", "jados.meal-reminder.3",
        ])
    }

    @Test("turning off removes all of ours and nothing else, and answers only once they are gone")
    func off() async {
        let center = FakeCenter()
        center.held = [stranger()]
        let scheduler = MealReminderScheduler(center: center)
        _ = await scheduler.set(plan(["08:00", "12:30"]), ask: true)
        center.slowRemovals = 4
        #expect(await scheduler.clear() == done(nil))
        #expect(center.held.map(\.identifier) == ["someone-else"])
    }

    @Test("a clear iOS does not carry out is not reported as done")
    func stuckClear() async {
        let center = FakeCenter()
        let scheduler = MealReminderScheduler(center: center)
        _ = await scheduler.set(plan(["08:00"]), ask: true)
        center.slowRemovals = .max
        #expect(await scheduler.clear() == MealReminderState(ok: false, permission: .allowed, held: nil, pending: 1))
    }

    @Test("permission is asked only by a set that may ask, and once")
    func permission() async {
        let center = FakeCenter()
        center.status = .notAsked
        let scheduler = MealReminderScheduler(center: center)
        _ = await scheduler.read(owner: "a")
        #expect(await scheduler.set(plan(["08:00"]), ask: false).ok == false)
        #expect(await scheduler.set(nil, ask: true).ok == false)
        #expect(center.asked == 0)

        center.answer = .denied
        #expect(await scheduler.set(plan(["08:00"]), ask: true)
            == MealReminderState(ok: false, permission: .denied, held: nil, pending: 0))
        _ = await scheduler.set(plan(["08:00"]), ask: true)
        #expect(center.asked == 1)
        #expect(center.added.isEmpty)
    }

    @Test("a set that fails half way leaves none of ours")
    func halfSet() async {
        let center = FakeCenter()
        let scheduler = MealReminderScheduler(center: center)
        _ = await scheduler.set(plan(["08:00", "12:30", "18:30"]), ask: true)
        center.failAddNumber = 5
        #expect(await scheduler.set(plan(["09:00", "13:30", "19:30"]), ask: false)
            == MealReminderState(ok: false, permission: .allowed, held: nil, pending: 0))
        #expect(center.held.isEmpty)
    }

    @Test("another account or a sign-out removes them; the same account keeps them")
    func accounts() async {
        let center = FakeCenter()
        let scheduler = MealReminderScheduler(center: center)
        let mine = plan(["08:00"])
        _ = await scheduler.set(mine, ask: true)
        await scheduler.keepOnly(owner: mine.owner)
        #expect(await scheduler.read(owner: mine.owner).held == mine)
        #expect(await scheduler.read(owner: "https://app|b").held == nil)

        _ = await scheduler.set(mine, ask: true)
        await scheduler.keepOnly(owner: "https://app|b")
        #expect(center.held.isEmpty || center.held.allSatisfy { !MealReminders.isOurs($0.identifier) })

        _ = await scheduler.set(mine, ask: true)
        await scheduler.keepOnly(owner: nil)
        #expect(await scheduler.read(owner: mine.owner).held == nil)
    }

    @Test("operations run in order: a clear asked during the permission prompt wins")
    func inOrder() async {
        let center = FakeCenter()
        center.status = .notAsked
        let scheduler = MealReminderScheduler(center: center)
        async let set = scheduler.set(plan(["08:00"]), ask: true)
        while center.asked == 0 { await Task.yield() }
        async let clear = scheduler.clear()
        #expect(await set.held == plan(["08:00"]))
        #expect(await clear.held == nil)
        #expect(await center.pending().isEmpty)
    }

    @Test("a removal iOS does not carry out never shows one account's times to another")
    func stalledAccounts() async {
        let center = FakeCenter()
        let scheduler = MealReminderScheduler(center: center)
        _ = await scheduler.set(plan(["08:00", "12:30"]), ask: true)
        center.slowRemovals = .max
        center.failAddNumber = 3
        let theirs = plan(["09:00"], owner: "https://app|b")
        let answers = [
            await scheduler.read(owner: theirs.owner), await scheduler.set(theirs, ask: false),
            await scheduler.set(nil, ask: false), await scheduler.clear(), await scheduler.refuse(),
        ]
        for state in answers {
            #expect(!state.ok)
            #expect(state.held == nil)
            #expect(state.pending == 2)
        }
    }

    @Test("a failed change that leaves something behind says how many iOS still holds")
    func leftovers() async {
        let center = FakeCenter()
        let scheduler = MealReminderScheduler(center: center)
        _ = await scheduler.set(plan(["08:00"]), ask: true)
        center.slowRemovals = .max
        center.failAddNumber = 3
        let state = await scheduler.set(plan(["09:00", "12:00"]), ask: false)
        #expect(!state.ok)
        #expect(state.held == plan(["09:00"]))
        #expect(state.pending == 1)
        // Reminders that do not agree give no times, and are still counted.
        center.held += MealReminders.requests(for: plan(["07:00", "12:00"], owner: "https://app|b")).suffix(1)
        let mixed = await scheduler.read(owner: "https://app|a")
        #expect(!mixed.ok && mixed.held == nil)
        #expect(mixed.pending == 2)
    }

    /// Run under two `TZ` values: the trigger names no zone, so it fires at 08:00 of the phone's own.
    @Test("a reminder follows the phone's own clock, also after being stored")
    func phoneClock() throws {
        let request = MealReminders.requests(for: plan(["08:00"]))[0]
        let data = try NSKeyedArchiver.archivedData(withRootObject: request, requiringSecureCoding: true)
        let stored = try #require(try NSKeyedUnarchiver.unarchivedObject(ofClass: UNNotificationRequest.self, from: data))
        let trigger = try #require(stored.trigger as? UNCalendarNotificationTrigger)
        #expect(trigger.dateComponents.timeZone == nil)
        let next = Calendar.current.dateComponents([.hour, .minute], from: try #require(trigger.nextTriggerDate()))
        #expect(next.hour == 8 && next.minute == 0)
        #expect(MealReminders.plan(heldIn: [stored]) == plan(["08:00"]))
    }

    @Test("a Boolean is not a meal number and a number is not a Boolean, as WebKit sends them")
    func strictTypes() throws {
        func sent(_ json: String) throws -> Any { try JSONSerialization.jsonObject(with: Data(json.utf8)) }
        #expect(MealReminder.list(from: try sent(#"[{"number":true,"time":"08:00"}]"#)) == nil)
        #expect(MealReminder.list(from: try sent(#"[{"number":1,"time":"08:00"}]"#))?.count == 1)
        #expect(MealReminder.list(from: [["number": NSNumber(value: 1.0), "time": "08:00"]])?.count == 1)
        #expect(MealReminder.ask(from: nil) == false)
        #expect(MealReminder.ask(from: NSNumber(value: true)) == true)
        #expect(MealReminder.ask(from: NSNumber(value: false)) == false)
        #expect(MealReminder.ask(from: NSNumber(value: 1)) == nil)
        #expect(MealReminder.ask(from: "true") == nil)
    }
}
