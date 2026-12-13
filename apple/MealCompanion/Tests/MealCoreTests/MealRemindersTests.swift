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
    let denver = TimeZone(identifier: "America/Denver")!
    let tokyo = TimeZone(identifier: "Asia/Tokyo")!

    func plan(_ times: [String], owner: String = "https://app|a", zone: TimeZone? = nil) -> MealReminderPlan {
        let meals = times.enumerated().map { MealReminder(number: $0.offset + 1, time: $0.element)! }
        return MealReminderPlan(owner: owner, meals: meals, zone: zone ?? denver)!
    }

    func stranger() -> UNNotificationRequest {
        UNNotificationRequest(identifier: "someone-else", content: UNMutableNotificationContent(), trigger: nil)
    }

    @Test("requests have stable identifiers, repeat daily and name the meal only")
    func requests() throws {
        let early = MealReminders.requests(for: plan(["08:00", "12:30"]))
        let late = MealReminders.requests(for: plan(["09:15", "13:00"], zone: tokyo))
        #expect(early.map(\.identifier) == ["jados.meal-reminder.1", "jados.meal-reminder.2"])
        #expect(early.map(\.identifier) == late.map(\.identifier))
        #expect(early.map(\.content.title) == ["Time for Meal 1", "Time for Meal 2"])
        for request in early {
            #expect(request.content.body.isEmpty && request.content.subtitle.isEmpty)
            let trigger = try #require(request.trigger as? UNCalendarNotificationTrigger)
            #expect(trigger.repeats)
            #expect(trigger.dateComponents.timeZone == denver)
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
        #expect(MealReminderPlan(owner: "a", meals: [meal, meal], zone: denver) == nil)
        #expect(MealReminderPlan(owner: "a", meals: [], zone: denver) == nil)
        #expect(MealReminderPlan(owner: "", meals: [meal], zone: denver) == nil)
    }

    @Test("the page's list is read strictly and the answer names what is held")
    func wire() throws {
        #expect(MealReminder.list(from: [["number": 1, "time": "08:00"], ["number": 2, "time": "12:30"]])
            == plan(["08:00", "12:30"]).meals)
        #expect(MealReminder.list(from: [["number": 1, "time": "08:00"], ["number": 2, "time": "noon"]]) == nil)
        #expect(MealReminder.list(from: [["number": 1.5, "time": "08:00"]]) == nil)
        #expect(MealReminder.list(from: "08:00") == nil)

        let held = MealReminderState(ok: true, permission: .allowed, held: plan(["08:00"])).answer(to: "r1")
        let json = String(data: try JSONSerialization.data(withJSONObject: held, options: [.sortedKeys, .withoutEscapingSlashes]),
                          encoding: .utf8)
        #expect(json == #"{"meals":[{"number":1,"time":"08:00"}],"ok":true,"permission":"allowed","request":"r1","zone":"America/Denver"}"#)
        let none = MealReminderState(ok: false, permission: .notAsked, held: nil).answer(to: "r2")
        #expect(none["zone"] as? String == "")
        #expect((none["meals"] as? [Any])?.isEmpty == true)
    }

    /// The next `count` times the trigger matches after `start`, as local text and as hours apart.
    func fires(_ request: UNNotificationRequest, after start: String, count: Int) throws -> [Date] {
        let trigger = try #require(request.trigger as? UNCalendarNotificationTrigger)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(trigger.dateComponents.timeZone)
        var at = try #require(ISO8601DateFormatter().date(from: start))
        return try (0..<count).map { _ in
            at = try #require(calendar.nextDate(after: at, matching: trigger.dateComponents, matchingPolicy: .nextTime))
            return at
        }
    }

    @Test("08:00 stays 08:00 in its zone across both daylight-saving changes")
    func daylightSaving() throws {
        let request = MealReminders.requests(for: plan(["08:00"]))[0]
        let utc = ISO8601DateFormatter()
        // Denver: clocks go forward on 2026-03-08 and back on 2026-11-01.
        #expect(try fires(request, after: "2026-03-07T00:00:00Z", count: 3).map(utc.string(from:)) == [
            "2026-03-07T15:00:00Z", "2026-03-08T14:00:00Z", "2026-03-09T14:00:00Z",
        ])
        #expect(try fires(request, after: "2026-10-31T00:00:00Z", count: 3).map(utc.string(from:)) == [
            "2026-10-31T14:00:00Z", "2026-11-01T15:00:00Z", "2026-11-02T15:00:00Z",
        ])
    }

    @Test("Apple's own trigger fires at the plan's time in the plan's zone, also after being stored")
    func systemTrigger() throws {
        for zone in [denver, tokyo] {
            let request = MealReminders.requests(for: plan(["08:00"], zone: zone))[0]
            let data = try NSKeyedArchiver.archivedData(withRootObject: request, requiringSecureCoding: true)
            let stored = try #require(try NSKeyedUnarchiver.unarchivedObject(ofClass: UNNotificationRequest.self, from: data))
            let next = try #require((stored.trigger as? UNCalendarNotificationTrigger)?.nextTriggerDate())
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = zone
            #expect(calendar.component(.hour, from: next) == 8)
            #expect(calendar.component(.minute, from: next) == 0)
            #expect(MealReminders.plan(heldIn: [stored]) == plan(["08:00"], zone: zone))
        }
    }

    @Test("setting twice never duplicates, and fewer meals remove the old ones")
    func setTwice() async {
        let center = FakeCenter()
        center.held = [stranger()]
        let scheduler = MealReminderScheduler(center: center)
        let five = plan(["07:30", "10:30", "13:30", "16:30", "19:30"])
        _ = await scheduler.set(five, ask: true)
        let again = await scheduler.set(five, ask: true)
        #expect(again == MealReminderState(ok: true, permission: .allowed, held: five))
        #expect(center.held.count == 6)

        center.slowRemovals = 4
        let three = plan(["08:00", "12:30", "18:30"])
        #expect(await scheduler.set(three, ask: false) == MealReminderState(ok: true, permission: .allowed, held: three))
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
        #expect(await scheduler.clear() == MealReminderState(ok: true, permission: .allowed, held: nil))
        #expect(center.held.map(\.identifier) == ["someone-else"])
    }

    @Test("a clear iOS does not carry out is not reported as done")
    func stuckClear() async {
        let center = FakeCenter()
        let scheduler = MealReminderScheduler(center: center)
        let mine = plan(["08:00"])
        _ = await scheduler.set(mine, ask: true)
        center.slowRemovals = .max
        #expect(await scheduler.clear() == MealReminderState(ok: false, permission: .allowed, held: mine))
    }

    @Test("permission is asked only by a set that may ask, and once")
    func permission() async {
        let center = FakeCenter()
        center.status = .notAsked
        let scheduler = MealReminderScheduler(center: center)
        _ = await scheduler.read(owner: "a", zone: denver)
        await scheduler.follow(zone: tokyo)
        #expect(await scheduler.set(plan(["08:00"]), ask: false).ok == false)
        #expect(await scheduler.set(nil, ask: true).ok == false)
        #expect(center.asked == 0)

        center.answer = .denied
        #expect(await scheduler.set(plan(["08:00"]), ask: true)
            == MealReminderState(ok: false, permission: .denied, held: nil))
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
            == MealReminderState(ok: false, permission: .allowed, held: nil))
        #expect(center.held.isEmpty)
    }

    @Test("another account or a sign-out removes them; the same account keeps them")
    func accounts() async {
        let center = FakeCenter()
        let scheduler = MealReminderScheduler(center: center)
        let mine = plan(["08:00"])
        _ = await scheduler.set(mine, ask: true)
        await scheduler.keepOnly(owner: mine.owner)
        #expect(await scheduler.read(owner: mine.owner, zone: denver).held == mine)
        #expect(await scheduler.read(owner: "https://app|b", zone: denver).held == nil)

        _ = await scheduler.set(mine, ask: true)
        await scheduler.keepOnly(owner: "https://app|b")
        #expect(center.held.isEmpty || center.held.allSatisfy { !MealReminders.isOurs($0.identifier) })

        _ = await scheduler.set(mine, ask: true)
        await scheduler.keepOnly(owner: nil)
        #expect(await scheduler.read(owner: mine.owner, zone: denver).held == nil)
    }

    @Test("a new phone zone keeps the wall-clock times and adds no second set")
    func travel() async {
        let center = FakeCenter()
        let scheduler = MealReminderScheduler(center: center)
        _ = await scheduler.set(plan(["08:00", "12:30"]), ask: true)
        await scheduler.follow(zone: tokyo)
        #expect(await scheduler.read(owner: "https://app|a", zone: tokyo).held == plan(["08:00", "12:30"], zone: tokyo))
        #expect(center.held.count == 2)
        #expect(center.added.count == 4)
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
}
