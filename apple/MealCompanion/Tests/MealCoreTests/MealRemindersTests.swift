import Foundation
import Testing
import UserNotifications
@testable import MealCore

@MainActor private final class FakeCenter: MealReminderCenter {
    var status: MealReminderPermission = .allowed, answer: MealReminderPermission = .allowed
    var asked = 0, slowRemovals = 0
    var added: [String] = []
    var held: [UNNotificationRequest] = []
    var failAddNumber: Int?
    private var leaving: Set<String> = []
    func permission() async -> MealReminderPermission { status }
    func askPermission() async { asked += 1; await Task.yield(); status = answer }
    func pending() async -> [UNNotificationRequest] {
        if slowRemovals > 0 { slowRemovals -= 1 } else { held.removeAll { leaving.contains($0.identifier) }; leaving = [] }
        return held
    }
    func add(_ request: UNNotificationRequest) async throws {
        added.append(request.identifier)
        if let failAddNumber, added.count == failAddNumber { throw CocoaError(.featureUnsupported) }
        held.removeAll { $0.identifier == request.identifier }; held.append(request)
    }
    func remove(_ identifiers: [String]) { leaving.formUnion(identifiers) }
}

@MainActor @Suite("Meal reminders") struct MealRemindersTests {
    func plan(_ times: [String], owner: String = "https://app|a") -> MealReminderPlan {
        MealReminderPlan(owner: owner, meals: times.enumerated().map { MealReminder(number: $0.offset + 1, time: $0.element)! })!
    }
    func done(_ plan: MealReminderPlan?) -> MealReminderState {
        MealReminderState(ok: true, permission: .allowed, held: plan, pending: plan?.meals.count ?? 0)
    }
    func stranger() -> UNNotificationRequest {
        UNNotificationRequest(identifier: "someone-else", content: UNMutableNotificationContent(), trigger: nil)
    }
    fileprivate func make(_ status: MealReminderPermission = .allowed, held: [UNNotificationRequest] = [])
        -> (FakeCenter, MealReminderScheduler) {
        let c = FakeCenter(); c.status = status; c.held = held; return (c, MealReminderScheduler(center: c))
    }
    func fires(_ request: UNNotificationRequest, in zone: String, after start: String, count: Int) throws -> [Date] {
        let trigger = try #require(request.trigger as? UNCalendarNotificationTrigger)
        var cal = Calendar(identifier: .gregorian); cal.timeZone = try #require(TimeZone(identifier: zone))
        var at = try #require(ISO8601DateFormatter().date(from: start))
        return try (0..<count).map { _ in
            at = try #require(cal.nextDate(after: at, matching: trigger.dateComponents, matchingPolicy: .nextTime)); return at
        }
    }

    @Test("requests have stable identifiers, repeat daily and name the meal only") func requests() throws {
        let (early, late) = (MealReminders.requests(for: plan(["08:00", "12:30"])), MealReminders.requests(for: plan(["09:15", "13:00"])))
        #expect(early.map(\.identifier) == ["jados.meal-reminder.1", "jados.meal-reminder.2"])
        #expect(early.map(\.identifier) == late.map(\.identifier) && early.map(\.content.title) == ["Time for Meal 1", "Time for Meal 2"])
        for req in early {
            #expect(req.content.body.isEmpty && req.content.subtitle.isEmpty)
            #expect(try #require(req.trigger as? UNCalendarNotificationTrigger).repeats)
        }
    }
    @Test("a bad time, number, repeat or empty day is refused", arguments: [
        "8:00", "24:00", "12:60", "", "12:30 ", "ab:cd", "+1:30", "١٢:30",
    ]) func refusesBadTimes(time: String) {
        let meal = MealReminder(number: 1, time: "08:00")!
        #expect(MealReminder(number: 1, time: time) == nil)
        #expect(MealReminder(number: 7, time: "08:00") == nil && MealReminder(number: 0, time: "08:00") == nil)
        #expect(MealReminderPlan(owner: "a", meals: [meal, meal]) == nil)
        #expect(MealReminderPlan(owner: "a", meals: []) == nil && MealReminderPlan(owner: "", meals: [meal]) == nil)
    }
    @Test("the page's list is read strictly and the answer names what is held") func wire() throws {
        let okList = [["number": 1, "time": "08:00"], ["number": 2, "time": "12:30"]]
        #expect(MealReminder.list(from: okList) == plan(["08:00", "12:30"]).meals)
        #expect(MealReminder.list(from: [["number": 1, "time": "08:00"], ["number": 2, "time": "noon"]]) == nil)
        #expect(MealReminder.list(from: [["number": 1.5, "time": "08:00"]]) == nil && MealReminder.list(from: "08:00") == nil)
        let held = done(plan(["08:00"])).answer(to: "r1", zone: "America/Denver")
        let data = try JSONSerialization.data(withJSONObject: held, options: [.sortedKeys, .withoutEscapingSlashes])
        let exp = #"{"meals":[{"number":1,"time":"08:00"}],"ok":true,"pending":1,"#
            + #""permission":"allowed","request":"r1","zone":"America/Denver"}"#
        #expect(String(data: data, encoding: .utf8) == exp)
        let none = MealReminderState(ok: false, permission: .notAsked, held: nil, pending: 0).answer(to: "r2", zone: "UTC")
        #expect((none["meals"] as? [Any])?.isEmpty == true)
    }
    @Test("08:00 stays 08:00 across both daylight-saving changes") func daylightSaving() throws {
        let (req, utc) = (MealReminders.requests(for: plan(["08:00"]))[0], ISO8601DateFormatter())
        // Denver DST: forward 2026-03-08, back 2026-11-01.
        #expect(try fires(req, in: "America/Denver", after: "2026-03-07T00:00:00Z", count: 3).map(utc.string(from:))
            == ["2026-03-07T15:00:00Z", "2026-03-08T14:00:00Z", "2026-03-09T14:00:00Z"])
        #expect(try fires(req, in: "America/Denver", after: "2026-10-31T00:00:00Z", count: 3).map(utc.string(from:))
            == ["2026-10-31T14:00:00Z", "2026-11-01T15:00:00Z", "2026-11-02T15:00:00Z"])
    }
    @Test("setting twice never duplicates, and fewer meals remove the old ones") func setTwice() async {
        let (c, s) = make(held: [stranger()])
        let (five, three) = (plan(["07:30", "10:30", "13:30", "16:30", "19:30"]), plan(["08:00", "12:30", "18:30"]))
        _ = await s.set(five, ask: true)
        #expect(await s.set(five, ask: true) == done(five) && c.held.count == 6)
        c.slowRemovals = 4; #expect(await s.set(three, ask: false) == done(three))
        #expect(Set(c.held.map(\.identifier)) == ["someone-else", "jados.meal-reminder.1",
                                                  "jados.meal-reminder.2", "jados.meal-reminder.3"])
    }
    @Test("turning off removes all of ours and nothing else, and answers only once they are gone") func off() async {
        let (c, s) = make(held: [stranger()]); _ = await s.set(plan(["08:00", "12:30"]), ask: true); c.slowRemovals = 4
        #expect(await s.clear() == done(nil) && c.held.map(\.identifier) == ["someone-else"])
    }
    @Test("a clear iOS does not carry out is not reported as done") func stuckClear() async {
        let (c, s) = make(); _ = await s.set(plan(["08:00"]), ask: true); c.slowRemovals = .max
        #expect(await s.clear() == MealReminderState(ok: false, permission: .allowed, held: nil, pending: 1))
    }
    @Test("permission is asked only by a set that may ask, and once") func permission() async {
        let (c, s) = make(.notAsked); _ = await s.read(owner: "a")
        let (noAsk, nilAsk) = (await s.set(plan(["08:00"]), ask: false), await s.set(nil, ask: true))
        #expect(!noAsk.ok && !nilAsk.ok && c.asked == 0)
        c.answer = .denied
        #expect(await s.set(plan(["08:00"]), ask: true) == MealReminderState(ok: false, permission: .denied, held: nil, pending: 0))
        _ = await s.set(plan(["08:00"]), ask: true); #expect(c.asked == 1 && c.added.isEmpty)
    }
    @Test("a set that fails half way leaves none of ours") func halfSet() async {
        let (c, s) = make(); _ = await s.set(plan(["08:00", "12:30", "18:30"]), ask: true); c.failAddNumber = 5
        #expect(await s.set(plan(["09:00", "13:30", "19:30"]), ask: false)
            == MealReminderState(ok: false, permission: .allowed, held: nil, pending: 0) && c.held.isEmpty)
    }
    @Test("another account or a sign-out removes them; the same account keeps them") func accounts() async {
        let (c, s) = make(); let mine = plan(["08:00"])
        _ = await s.set(mine, ask: true); await s.keepOnly(owner: mine.owner)
        let (mineRead, otherRead) = (await s.read(owner: mine.owner), await s.read(owner: "https://app|b"))
        #expect(mineRead.held == mine && otherRead.held == nil)
        _ = await s.set(mine, ask: true); await s.keepOnly(owner: "https://app|b")
        #expect(c.held.isEmpty || c.held.allSatisfy { !MealReminders.isOurs($0.identifier) })
        _ = await s.set(mine, ask: true); await s.keepOnly(owner: nil)
        #expect(await s.read(owner: mine.owner).held == nil)
    }
    @Test("operations run in order: a clear asked during the permission prompt wins") func inOrder() async {
        let (c, s) = make(.notAsked)
        async let set = s.set(plan(["08:00"]), ask: true)
        while c.asked == 0 { await Task.yield() }
        async let clear = s.clear()
        let (setRes, clearRes, pending) = await (set, clear, c.pending())
        #expect(setRes.held == plan(["08:00"]) && clearRes.held == nil && pending.isEmpty)
    }
    @Test("a removal iOS does not carry out never shows one account's times to another") func stalledAccounts() async {
        let (c, s) = make(); _ = await s.set(plan(["08:00", "12:30"]), ask: true)
        c.slowRemovals = .max; c.failAddNumber = 3
        let theirs = plan(["09:00"], owner: "https://app|b")
        for state in [await s.read(owner: theirs.owner), await s.set(theirs, ask: false),
                      await s.set(nil, ask: false), await s.clear(), await s.refuse()] {
            #expect(!state.ok && state.held == nil && state.pending == 2)
        }
    }
    @Test("a failed change that leaves something behind says how many iOS still holds") func leftovers() async {
        let (c, s) = make(); _ = await s.set(plan(["08:00"]), ask: true); c.slowRemovals = .max; c.failAddNumber = 3
        let state = await s.set(plan(["09:00", "12:00"]), ask: false)
        #expect(!state.ok && state.held == plan(["09:00"]) && state.pending == 1)
        c.held += MealReminders.requests(for: plan(["07:00", "12:00"], owner: "https://app|b")).suffix(1)
        let mixed = await s.read(owner: "https://app|a"); #expect(!mixed.ok && mixed.held == nil && mixed.pending == 2)
    }
    @Test("a reminder follows the phone's own clock, also after being stored") func phoneClock() throws {
        let data = try NSKeyedArchiver.archivedData(withRootObject: MealReminders.requests(for: plan(["08:00"]))[0],
                                                    requiringSecureCoding: true)
        let stored = try #require(try NSKeyedUnarchiver.unarchivedObject(ofClass: UNNotificationRequest.self, from: data))
        let trigger = try #require(stored.trigger as? UNCalendarNotificationTrigger)
        let next = Calendar.current.dateComponents([.hour, .minute], from: try #require(trigger.nextTriggerDate()))
        #expect(trigger.dateComponents.timeZone == nil && next.hour == 8 && next.minute == 0)
        #expect(MealReminders.plan(heldIn: [stored]) == plan(["08:00"]))
    }
    @Test("a Boolean is not a meal number and a number is not a Boolean, as WebKit sends them") func strictTypes() throws {
        func sent(_ json: String) throws -> Any { try JSONSerialization.jsonObject(with: Data(json.utf8)) }
        #expect(MealReminder.list(from: try sent(#"[{"number":true,"time":"08:00"}]"#)) == nil)
        #expect(MealReminder.list(from: try sent(#"[{"number":1,"time":"08:00"}]"#))?.count == 1)
        #expect(MealReminder.list(from: [["number": NSNumber(value: 1.0), "time": "08:00"]])?.count == 1)
        #expect(MealReminder.ask(from: nil) == false && MealReminder.ask(from: NSNumber(value: true)) == true)
        #expect(MealReminder.ask(from: NSNumber(value: false)) == false)
        #expect(MealReminder.ask(from: NSNumber(value: 1)) == nil && MealReminder.ask(from: "true") == nil)
    }
}
