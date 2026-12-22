import Foundation
import SwiftUI
import Testing
@testable import HarvestUI
@testable import HealthKitBridge
@testable import MealAPI
@testable import MealCore
@testable import MealPersistence

@Suite("Wire parity, origin isolation, and native safety fixes") struct WireParityAndSafetyTests {
    static let appURL = URL(string: "https://app.example.com")!

    @Test("BLOCK #2: ServerOrigin normalizes scheme/host/port and isolates credentials & LocalStore")
    func originNamespacing() async throws {
        let (prod1, prod2) = (URL(string: "https://Meal.Example.COM:443/some/path/")!, URL(string: "https://meal.example.com")!)
        let (staging, localA) = (URL(string: "https://staging.example.com")!, URL(string: "http://localhost:3000/")!)
        for (url, expected) in [(prod1, "https://meal.example.com"), (prod2, "https://meal.example.com"),
                                (staging, "https://staging.example.com"), (localA, "http://localhost:3000"),
                                (URL(string: "http://localhost:3521")!, "http://localhost:3521")] {
            #expect(ServerOrigin.normalize(url) == expected)
        }
        let secrets = InMemorySecretStore(); try secrets.write("prod-cookie", kind: .session, baseURL: prod1, account: "acct-1")
        #expect(try secrets.read(.session, baseURL: prod2, account: "acct-1") == "prod-cookie")
        #expect(try secrets.read(.session, baseURL: staging, account: "acct-1") == nil)
        #expect(try secrets.read(.session, baseURL: localA, account: "acct-1") == nil)
        let dir = TempRoot()
        let (sProd, sStag) = (LocalStore(account: "acct-1", serverURL: prod1, root: dir.url),
                              LocalStore(account: "acct-1", serverURL: staging, root: dir.url))
        #expect(sProd.folder != sStag.folder); try await sProd.saveSnapshot(AccountSnapshot(needsProfile: true))
        let (prodSnap, stagSnap) = (await sProd.snapshot(), await sStag.snapshot())
        #expect(prodSnap.needsProfile && !stagSnap.needsProfile)
    }
    @Test("BLOCK #4: Manual workout and sleep DTOs match lib/health/workouts.ts and keep stable requestId")
    func manualWorkoutAndSleepDTOs() async throws {
        let transport = StubTransport { _ in TestKit.json(TestKit.okJSON, status: 201) }
        let client = TestKit.makeClient(baseURL: Self.appURL,
                                        secrets: InMemorySecretStore([.session: "sb=cookie"], account: "u1", baseURL: Self.appURL),
                                        transport: transport)
        let (ny, start, reqId) = (TimeZone(identifier: "America/New_York")!, TestKit.t2025, "11111111-2222-4333-8444-555555555555")
        try await client.logWorkout(.init(modality: .strength, title: "Upper body", start: start, end: start.addingTimeInterval(2700),
                                          timeZone: ny, activeKcal: 320, rpe: 8, notes: "Felt strong"))
        let sleep = ManualSleepCreateDTO(requestId: reqId, start: start.addingTimeInterval(-8 * 3600), end: start,
                                         timeZone: ny, quality: 4, notes: "Good rest")
        try await client.logSleep(sleep); try await client.logSleep(sleep)
        let reqs = transport.requests
        let (w, s1, s2) = (try TestKit.jsonBody(of: reqs[0]), try TestKit.jsonBody(of: reqs[1]), try TestKit.jsonBody(of: reqs[2]))
        #expect(reqs.count == 3 && reqs[0].url?.path == "/api/health/workouts" && reqs[1].url?.path == "/api/health/sleep")
        #expect(w["modality"]?.stringValue == "strength" && w["title"]?.stringValue == "Upper body")
        #expect(w["tz"]?.stringValue == "America/New_York" && w["activeKcal"]?.doubleValue == 320)
        #expect(w["rpe"]?.intValue == 8 && w["notes"]?.stringValue == "Felt strong" && w["vendor_workout_id"] == nil)
        #expect(s1["requestId"]?.stringValue == reqId && s2["requestId"]?.stringValue == reqId)
        #expect(s1["tz"]?.stringValue == "America/New_York" && s1["quality"]?.intValue == 4)
        #expect(s1["notes"]?.stringValue == "Good rest" && s1["wakeDate"] == nil)
    }
    @Test("BLOCK #5: get_today decodes backend DTO and log_water sends {date, cups, requestId}")
    func todayAndWaterMCPParity() async throws {
        let t = #"{"kcal":2400,"protein":180,"carbs":260,"fat":70}"#, r = #"{"kcal":2000,"protein":180,"carbs":180,"fat":60}"#
        let target = #"{"id":"tp-1","mode":"grams","raisedToFloor":false,"resolved":{"training":\#(t),"rest":\#(r)},"#
            + #""revision":{"revision":3,"effectiveFrom":"2026-12-01","training":\#(t),"rest":\#(r),"#
            + #""inputs":{"trainingWeekdays":[1,3,5,6],"goal":"cut"}}}"#
        let totals = #"{"local_date":"2026-12-12","nutrients":[{"code":"energy_kcal","amount":550,"unit":"kcal"},"#
            + #"{"code":"protein","amount":45,"unit":"g"},{"code":"carbohydrate","amount":60,"unit":"g"},"#
            + #"{"code":"fat_total","amount":14,"unit":"g"}]}"#
        let meal = #"[{"slot":"meal_1","entry":{"id":"entry-1","foodId":"meal","name":"Oats & Whey","qty":1,"grams":250,"#
            + #""portionLabel":"2 items","macros":{"kcal":550,"protein":45,"carbs":60,"fat":14},"at":"2026-12-12T13:30:00.000Z","#
            + #""items":[{"id":"entry-1:0","seq":0,"name":"Rolled oats","qty":80,"unit":"g","grams":80}]}}]"#
        let payload = #"{"date":"2026-12-12","zone":"America/New_York","status":"ready","target":\#(target),"#
            + #""totals":\#(totals),"water":{"cups":5,"rev":2},"meals":\#(meal)}"#
        let transport = StubTransport { req in
            try TestKit.handleMCP(req) { tool, id in
                tool == "get_today" ? TestKit.mcpReply(id: id, result: payload)
                    : tool == "log_water" ? TestKit.mcpReply(id: id, result: #"{"status":"applied","requestId":"abc"}"#) : nil
            }
        }
        let client = TestKit.makeClient(baseURL: Self.appURL,
                                        secrets: InMemorySecretStore([.mcp: "mcp-secret"], account: "u1", baseURL: Self.appURL),
                                        transport: transport)
        let (day, reqId) = (TestKit.day("2026-12-12"), "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee")
        let plan = try await client.today(on: day); _ = try await client.today(on: nil)
        #expect(plan.date == day && plan.dayType == .training && plan.targets?.kcal == 2400 && plan.waterMl == 1200)
        #expect(plan.slots.count == 1 && plan.slots.first?.title == "Oats & Whey" && plan.slots.first?.time == "08:30")
        #expect(plan.slots.first?.items.first?.name == "Rolled oats" && plan.eaten.protein == 45)
        try await client.logWater(cups: 99, on: day, requestId: reqId)
        let calls = transport.requests.compactMap { req -> JSONValue? in
            guard let data = req.httpBody, !data.isEmpty, let j = try? JSONValue.parse(data) else { return nil }
            return j["method"]?.stringValue == "tools/call" ? j["params"] : nil
        }
        #expect(calls.count == 3 && calls[0]["arguments"]?["date"]?.stringValue == "2026-12-12")
        #expect(calls[1]["arguments"]?.objectValue?.isEmpty == true)
        #expect(calls[2]["arguments"]?["date"]?.stringValue == "2026-12-12" && calls[2]["arguments"]?["cups"]?.intValue == 30)
        #expect(calls[2]["arguments"]?["requestId"]?.stringValue == reqId)
    }
    @Test("BLOCK #6: ServerLiquidDynamicDTO decodes all 5 statuses and rejects protein cut")
    func serverLiquidDynamicAllStatuses() throws {
        func dec(_ s: String, dyn: String = "null", delta: String = "null", load: String = "500") throws -> ServerLiquidDynamicDTO {
            try JSONDecoder().decode(ServerLiquidDynamicDTO.self,
                                     from: Data(TestKit.dynamicJSON(status: s, dynamic: dyn, delta: delta, loadKcal: load).utf8))
        }
        let active = try dec("active", dyn: #"{"kcal":2250,"protein":165,"carbs":240,"fat":70}"#,
                             delta: #"{"kcal":150,"protein":5,"carbs":30,"fat":2}"#).toState()
        #expect(active.status == .active && active.suggested?.kcal == 2250 && active.delta?.protein == 5)
        #expect(!active.isLocalPreview && active.summary == "Status active")
        for (raw, exp): (String, LiquidDynamicState.Status) in [
            ("off", .off), ("needs_profile", .needsProfile), ("held", .held), ("insufficient", .insufficient),
        ] { let s = try dec(raw).toState(); #expect(s.status == exp && s.suggested == nil && s.delta == nil) }
        let ex = try #require(try dec("insufficient", load: "null").exercise); #expect(ex.sessions == 1 && ex.loadKcal == nil)
        let bad = try dec("active", dyn: #"{"kcal":1950,"protein":150,"carbs":190,"fat":65}"#,
                          delta: #"{"kcal":-150,"protein":-10,"carbs":-20,"fat":-3}"#)
        #expect(throws: LiquidDynamicValidationError.proteinReducedOnCut) { _ = try bad.toState() }
    }
    @Test("BLOCK #7: ShoppingPeriodDetailDTO decodes nested {period, lines, purchaseWindows, readComplete}")
    func nestedShoppingDecoding() async throws {
        let p = #"{"id":"p-1","title":"Week 50","startDate":"2026-12-07","endDate":"2026-12-13","#
            + #""timezone":"America/New_York","revision":4}"#
        let l = #"{"id":"l-1","periodId":"p-1","origin":"plan","name":"Chicken breast","category":"protein","#
            + #""buyGrams":1200,"checked":false,"note":null,"revision":2}"#
        let w = #"{"id":"w-1","periodId":"p-1","lineId":"l-1","windowStartDate":"2026-12-07","windowEndDate":"2026-12-10","#
            + #""needGrams":600,"confirmedStockGrams":0,"buyGrams":600,"checked":false,"note":null,"revision":1}"#
        let reply = #"{"period":\#(p),"lines":[\#(l)],"purchaseWindows":[\#(w)],"readComplete":false}"#
        let client = TestKit.makeClient(baseURL: Self.appURL,
                                        secrets: InMemorySecretStore([.session: "sb=cookie"], account: "u1", baseURL: Self.appURL),
                                        transport: StubTransport { _ in TestKit.json(reply) })
        let list = try await client.shoppingList(id: "p-1")
        #expect(list.id == "p-1" && list.title == "Week 50" && list.items.count == 1)
        #expect(list.items.first?.name == "Chicken breast" && list.purchaseWindows.count == 1 && !list.readComplete)
    }
    @Test("BLOCK #10: Anchors are mode-namespaced and do not advance on rejected batches")
    func modeNamespacedAnchorsAndRejections() async throws {
        let (dir, t) = (TempRoot(), TestKit.t2025), store = LocalStore(account: "u1", serverURL: Self.appURL, root: dir.url)
        let provider = FixtureHealthProvider(samples: [
            .init(type: .activeEnergy, value: 42, start: t, end: t.addingTimeInterval(60), vendorSampleId: "s-1"),
            .init(type: .basalEnergy, value: 80, start: t, end: t.addingTimeInterval(3600), vendorSampleId: "b-1"),
        ], workouts: [.init(vendorWorkoutId: "w-1", modality: .strength, start: t,
                            end: t.addingTimeInterval(1800), activeKcal: 200, distanceM: nil)])
        let v1 = try await HealthSyncCoordinator(provider: provider, store: store, mode: .v1Compatible) {
            HealthIngestResult(accepted: $0.samples.count)
        }.sync(timeZone: .gmt, now: t)
        #expect(v1.samples == 1 && v1.workouts == 0)
        #expect(await store.anchor(for: HealthAnchorKey.activeEnergy.rawValue, mode: .v1Compatible) != nil)
        #expect(await store.anchor(for: HealthAnchorKey.workouts.rawValue, mode: .v1Compatible) == nil)
        #expect(await store.anchor(for: HealthAnchorKey.basalEnergy.rawValue, mode: .v1Compatible) == nil)
        #expect(await store.anchor(for: HealthAnchorKey.activeEnergy.rawValue, mode: .v2) == nil)
        let rej = try await HealthSyncCoordinator(provider: provider, store: store, mode: .v2) { b in
            b.workouts.isEmpty ? HealthIngestResult(accepted: b.samples.count)
                : HealthIngestResult(accepted: 0, rejected: [.init(index: 0, reason: "invalid_workout")],
                                     workouts: .init(written: 0, skipped: 0))
        }.sync(timeZone: .gmt, now: t)
        #expect(rej.rejected == 1 && rej.workouts == 0)
        #expect(await store.anchor(for: HealthAnchorKey.activeEnergy.rawValue, mode: .v2) != nil)
        #expect(await store.anchor(for: HealthAnchorKey.basalEnergy.rawValue, mode: .v2) != nil)
        #expect(await store.anchor(for: HealthAnchorKey.workouts.rawValue, mode: .v2) == nil)
    }
    static let steps = (type: HealthSampleType.stepCount, key: HealthAnchorKey.hourlySteps)
    static func at(_ iso: String) -> Date { ISOInstant.date(iso)! }
    @Test("Hourly window: 100-day backfill, 3-day resend, weekly full resend, junk cursor starts over")
    func hourlyWindow() {
        let now = Self.at("2026-12-22T18:20:00Z"), day = CalendarDay(now, in: .gmt)
        let full = day.adding(days: -100).start(in: .gmt)
        func window(_ last: Double, _ lastFull: Double) -> HourlyTotals.Window? {
            HourlyTotals.window(cursor: HourlyTotals.Cursor(last: now - last, full: now - lastFull).data, now: now, timeZone: .gmt) }
        for junk in [nil, Data("junk".utf8), Data("1,x".utf8)] {
            let w = HourlyTotals.window(cursor: junk, now: now, timeZone: .gmt)
            #expect(w?.start == full && w?.next.sent.isEmpty == true)
        }
        #expect(window(0, 0) == nil)
        let recent = window(86_400, 2 * 86_400)
        #expect(recent?.start == day.adding(days: -4).start(in: .gmt))
        #expect(recent?.next == .init(last: now, full: now - 2 * 86_400))
        let weekly = window(3600, 7 * 86_400)
        #expect(weekly?.start == full && weekly?.next.full == now)
    }
    @Test("Hourly buckets stay on the UTC grid across DST and half-hour zones")
    func hourlyGrid() {
        for (zone, iso) in [("America/Los_Angeles", "2026-03-09T18:20:00Z"), ("America/Los_Angeles", "2026-11-02T18:20:00Z"),
                            ("Asia/Kolkata", "2026-12-22T18:20:00Z"), ("Asia/Kathmandu", "2026-12-22T18:20:00Z")] {
            let now = Self.at(iso), tz = TimeZone(identifier: zone)!
            let w = HourlyTotals.window(cursor: HourlyTotals.Cursor(last: now - 3600, full: now - 3600).data, now: now, timeZone: tz)!
            #expect(w.start.timeIntervalSince1970.truncatingRemainder(dividingBy: 3600) == 0)
            let midnight = CalendarDay(now - 3600, in: tz).adding(days: -3).start(in: tz)
            #expect(w.start <= midnight && midnight.timeIntervalSince(w.start) < 3600)
        }
    }
    @Test("Hourly changes: newest first, running hour ends now, only hours this phone sent go back to zero, no data changes nothing")
    func hourlyChanges() {
        let now = Self.at("2026-12-22T18:20:00Z"), hour = Self.at("2026-12-22T18:00:00Z")
        func changes(_ totals: [Date: Double], sent: Set<Date>) -> HealthTypeChanges {
            HourlyTotals.changes(Self.steps.type, key: Self.steps.key, totals: totals,
                window: .init(start: hour - 7200, next: .init(last: now, full: now, sent: sent)), now: now) }
        let id = { (d: Date) in "hourly:step_count:\(Int(d.timeIntervalSince1970))" }
        let out = changes([hour - 7200: 300, hour - 3600: 0, hour: 120], sent: [hour - 3600])
        #expect(out.samples.map(\.value) == [120, 0, 300])
        #expect(out.samples.map(\.vendorSampleId) == [id(hour), id(hour - 3600), id(hour - 7200)])
        #expect(out.samples[0].endTime == ISOInstant.string(now) && out.samples[2].endTime == ISOInstant.string(hour - 3600))
        #expect(HourlyTotals.Cursor(out.newAnchor)?.sent == [hour - 7200, hour])
        // The earliest hour was emptied; the one before the window is left alone and stays remembered.
        let first = changes([hour: 120], sent: [hour - 10_800, hour - 7200, hour])
        #expect(first.samples.map(\.value) == [120, 0] && first.samples.last?.vendorSampleId == id(hour - 7200))
        #expect(HourlyTotals.Cursor(first.newAnchor)?.sent == [hour - 10_800, hour])
        // Hours this phone never sent may be another phone's: no zeros for them.
        #expect(changes([hour - 7200: 300, hour: 120], sent: []).samples.map(\.value) == [120, 300])
        let none = changes([:], sent: [hour])
        #expect(none.isEmpty && none.newAnchor == nil)
        // Access denied, then allowed: the denied read left no cursor, so the first allowed read goes back 100 days.
        let allowed = HourlyTotals.window(cursor: none.newAnchor, now: now, timeZone: .gmt)
        #expect(allowed?.start == CalendarDay(now, in: .gmt).adding(days: -100).start(in: .gmt))
    }
    @Test("An upload cut off halfway still remembers which hours it may have to zero, and starts over")
    func hourlyNote() async throws {
        let now = Self.at("2026-12-22T18:20:00Z"), hour = Self.at("2026-12-22T18:00:00Z")
        let window = HourlyTotals.window(cursor: nil, now: now, timeZone: .gmt)!
        let change = HourlyTotals.changes(Self.steps.type, key: Self.steps.key, totals: [hour - 7200: 500, hour: 50], window: window, now: now)
        let note = HourlyTotals.note(change, window: window)!
        #expect(note.isEmpty)
        let dir = TempRoot(), store = LocalStore(account: "u1", serverURL: Self.appURL, root: dir.url)
        struct Offline: Error {}
        struct Provider: HealthDataProvider {
            var list: [HealthTypeChanges]
            var isAvailable: Bool { true }
            func requestAuthorization() async throws {}
            func hasRequestedAuthorization() async -> Bool { true }
            func totals(since anchors: [String: Data], timeZone: TimeZone, now: Date) async throws -> HealthChangeSet { .init(changes: list) }
            func changes(since anchors: [String: Data], timeZone: TimeZone, now: Date) async throws -> HealthChangeSet { .init(changes: []) }
            func write(_ entry: NutritionEntry) async throws {}
            func recentWorkouts(days: Int) async throws -> [WorkoutRecord] { [] }
            func lastNightSleep(timeZone: TimeZone, now: Date) async throws -> SleepSummary? { nil }
            func startObserving(_ onChange: @escaping @Sendable () async -> Void) async throws {}
        }
        let sync = HealthSyncCoordinator(provider: Provider(list: [note, change]), store: store, mode: .v2) { _ in throw Offline() }
        await #expect(throws: Offline.self) { try await sync.sync(timeZone: .gmt, now: now) }
        let retry = HourlyTotals.window(cursor: await store.anchor(for: Self.steps.key.rawValue, mode: .v2), now: now + 5, timeZone: .gmt)!
        #expect(retry.start == window.start)
        // The 16:00 steps were deleted before the retry: they go up as zero.
        let next = HourlyTotals.changes(Self.steps.type, key: Self.steps.key, totals: [hour: 50], window: retry, now: now + 5)
        #expect(next.samples.map(\.value) == [50, 0])
        #expect(HourlyTotals.note(HourlyTotals.changes(Self.steps.type, key: Self.steps.key, totals: [:], window: retry, now: now), window: retry) == nil)
    }
    @Test("Today's totals upload first, and a failing feed cannot hold them back")
    func totalsSurviveOtherFeeds() async throws {
        struct Broken: Error {}
        struct Provider: HealthDataProvider {
            var isAvailable: Bool { true }
            func requestAuthorization() async throws {}
            func hasRequestedAuthorization() async -> Bool { true }
            func totals(since anchors: [String: Data], timeZone: TimeZone, now: Date) async throws -> HealthChangeSet {
                let hour = HourlyTotals.floorToHour(now)
                let list = HourlyTotals.keys.compactMap { type, key in
                    HourlyTotals.window(cursor: anchors[key.rawValue], now: now, timeZone: timeZone).map {
                        HourlyTotals.changes(type, key: key, totals: [hour: 50, hour - 5 * 86_400: 70], window: $0, now: now) } }
                return .init(changes: HourlyTotals.todayFirst(list, now: now, timeZone: timeZone), sentAt: now, timeZone: timeZone)
            }
            func changes(since anchors: [String: Data], timeZone: TimeZone, now: Date) async throws -> HealthChangeSet { throw Broken() }
            func write(_ entry: NutritionEntry) async throws {}
            func recentWorkouts(days: Int) async throws -> [WorkoutRecord] { [] }
            func lastNightSleep(timeZone: TimeZone, now: Date) async throws -> SleepSummary? { nil }
            func startObserving(_ onChange: @escaping @Sendable () async -> Void) async throws {}
        }
        actor Sent { var all: [HealthIngestV2Payload] = []; func add(_ p: HealthIngestV2Payload) { all.append(p) } }
        let sent = Sent(), dir = TempRoot(), store = LocalStore(account: "u1", serverURL: Self.appURL, root: dir.url)
        let sync = HealthSyncCoordinator(provider: Provider(), store: store, mode: .v2) { await sent.add($0); return .init() }
        await #expect(throws: Broken.self) { try await sync.sync(timeZone: .gmt, now: Self.at("2026-12-22T18:20:00Z")) }
        let all = await sent.all
        #expect(all.count == 4 && all[0].samples.map(\.type) == [.stepCount, .activeEnergy, .basalEnergy])
        #expect(all[1].samples.map(\.type) == [.stepCount, .stepCount])
        #expect(await store.anchor(for: HealthAnchorKey.hourlySteps.rawValue, mode: .v2) != nil)
    }
    @Test("WARN #20: Non-finite and out-of-range activeKcal never reaches snapshot or crashes Int conversion")
    @MainActor func finiteWorkoutKcalValidation() async {
        for bad in ["nan", "NaN", "inf", "-inf", "-5", "10001", "1e30", "abc"] {
            if case .success = WorkoutValidation.parseActiveKcal(bad) { Issue.record("Expected failure for \(bad)") }
        }
        #expect(try! WorkoutValidation.parseActiveKcal("").get() == nil && (try! WorkoutValidation.parseActiveKcal("450").get()) == 450)
        for bad: Double in [.nan, .infinity, 1e30] { #expect(WorkoutValidation.safeDisplayInt(bad) == nil) }
        let rig = TestRig()
        for kcal: Double in [.nan, .infinity, 25_000] { await rig.model.logWorkout(modality: .strength, minutes: 45, kcal: kcal) }
        #expect(rig.model.snapshot.workouts.isEmpty && rig.model.errorText != nil)
    }
    @Test("BLOCK #1: Account switch cancels in-flight refresh, clears state, and discards stale responses")
    @MainActor func accountSwitchCancelsAndDiscardsStaleRefresh() async throws {
        let slow = StubTransport { req in
            guard req.url?.path == "/api/targets" else { return TestKit.emptyPeriods }
            try await Task.sleep(for: .milliseconds(250))
            return TestKit.json(TestKit.targetsReady(id: "t-a", train: (2800, 200, 300, 80), rest: (2400, 200, 220, 70)))
        }
        let rig = TestRig(baseURL: URL(string: "https://a.example.com")!, accountId: "acct-a", cookie: "cookie-a", transport: slow)
        let epoch = rig.model.accountEpoch, refresh = Task { await rig.model.refresh() }
        try await Task.sleep(for: .milliseconds(40)); rig.model.saveServer(url: "https://b.example.com", accountId: "acct-b")
        await refresh.value; try await Task.sleep(for: .milliseconds(50))
        #expect(rig.model.accountEpoch > epoch && rig.model.snapshot.targets == nil && rig.model.snapshot.shopping == nil)
        #expect(rig.model.snapshot.dynamic == nil && rig.model.coachLines.isEmpty && !rig.model.isRefreshing)
    }
    @Test("WARN #21: newCoachThread cancels in-flight AG-UI stream and ignores previous thread events")
    @MainActor func newChatCancelsPreviousStream() async throws {
        let transport = TestKit.sseTransport(delayAfterFirstMs: 200) { i in [
            #"data: {"type":"RUN_STARTED","threadId":"\#(i.threadId)","runId":"r1"}"#,
            #"data: {"type":"TEXT_MESSAGE_START","messageId":"m1","role":"assistant"}"#,
            #"data: {"type":"TEXT_MESSAGE_CONTENT","messageId":"m1","delta":"Stale reply"}"#,
            #"data: {"type":"RUN_FINISHED","threadId":"\#(i.threadId)","runId":"r1"}"#,
        ] }
        let rig = TestRig(baseURL: Self.appURL, accountId: "u1",
                          secrets: InMemorySecretStore([.mcp: "mcp-tok"], account: "u1", baseURL: Self.appURL), transport: transport)
        let task = Task { await rig.model.sendCoach("Hello old thread") }
        try await Task.sleep(for: .milliseconds(40)); rig.model.newCoachThread()
        await task.value; try await Task.sleep(for: .milliseconds(250))
        #expect(rig.model.coachLines.isEmpty && !rig.model.coachRunning && rig.model.errorText == nil)
    }
    @Test("Neon parity: endpoints & MCP tools verified and AG-UI accepts session OR MCP bearer")
    func endpointsAndAgUIDualAuth() async throws {
        #expect(MealEndpoint.allCases.allSatisfy(\.verified) && MealMCPTool.allCases.allSatisfy(\.verified))
        #expect(MealMCPTool(rawValue: "get_workouts") == .getWorkouts && MealMCPTool(rawValue: "get_sleep") == .getSleep)
        #expect(MealMCPTool(rawValue: "log_workout") == .logWorkout && MealMCPTool(rawValue: "log_sleep") == .logSleep)
        let stub = TestKit.routes([:])
        let mcpReq = try await TestKit.makeClient(
            baseURL: Self.appURL, secrets: InMemorySecretStore([.mcp: "mcp-bearer"], account: "u1", baseURL: Self.appURL),
            transport: stub).makeRequest(.agUI, ids: [:], query: [:], method: "POST")
        #expect(mcpReq.value(forHTTPHeaderField: "Authorization") == "Bearer mcp-bearer")
        #expect(mcpReq.value(forHTTPHeaderField: "Cookie") == nil)
        let sessReq = try await TestKit.makeClient(
            baseURL: Self.appURL, secrets: InMemorySecretStore([.session: "sb=sess"], account: "u1", baseURL: Self.appURL),
            transport: stub).makeRequest(.agUI, ids: [:], query: [:], method: "POST")
        #expect(sessReq.value(forHTTPHeaderField: "Cookie") == "sb=sess" && sessReq.value(forHTTPHeaderField: "x-smc-account") == "u1")
        #expect(sessReq.value(forHTTPHeaderField: "Authorization") == nil)
    }
    @Test("BLOCK #6 & #7: refresh surfaces dynamic decoding error and clears shopping when no period covers date")
    @MainActor func refreshSurfacesDynamicErrorAndClearsShopping() async throws {
        let rig = TestRig(baseURL: Self.appURL, accountId: "u1", transport: TestKit.routes([
            "/api/targets": TestKit.json(TestKit.targetsReady(id: "t1", train: (2200, 160, 230, 70), rest: (1900, 160, 170, 65))),
            "/api/nutrition/dynamic": TestKit.json(#"{"broken":true}"#),
        ], base: true))
        let stale = ShoppingList(id: "old", title: "Old", startDate: TestKit.day("2026-11-01"),
                                 endDate: TestKit.day("2026-11-07"), timezone: "UTC", revision: 1)
        try await LocalStore(account: "u1", serverURL: Self.appURL, root: rig.root).saveSnapshot(AccountSnapshot(shopping: stale))
        await rig.model.load(); #expect(rig.model.snapshot.shopping?.id == "old")
        await rig.model.refresh()
        #expect(rig.model.snapshot.shopping == nil && rig.model.snapshot.dynamic == nil)
        #expect(rig.model.errorText?.contains("Unexpected answer") == true)
    }
}

@MainActor struct RetiredServerMoveTests {
    private let account = "acct-1", old = URL(string: MealServerDefaults.retiredServerURLs.first!)!
    private let new = URL(string: MealServerDefaults.defaultServerURL)!
    private func anchors(_ server: URL, _ root: URL) -> URL {
        LocalStore(account: account, serverURL: server, root: root).folder.appending(path: "anchors.json")
    }
    private func put(_ text: String, _ server: URL, _ root: URL) throws {
        let file = anchors(server, root)
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(text.utf8).write(to: file)
    }
    private func seed(_ server: URL, lastSync: Date? = nil, anchor: String? = nil) throws -> TempRoot {
        let dir = TempRoot()
        try SettingsFile.save(AppSettings(serverURL: server.absoluteString, accountId: account, lastHealthSync: lastSync), root: dir.url)
        if let anchor { try put(anchor, server, dir.url) }
        return dir
    }
    private func open(_ dir: TempRoot, _ secrets: any SecretStore) -> CompanionModel {
        CompanionModel(root: dir.url, secrets: secrets, health: UnavailableHealthProvider())
    }

    @Test("A phone on the retired address opens the default server, still signed in, with its sync position")
    func movesEverything() throws {
        let synced = Date(timeIntervalSince1970: 1_797_000_000), dir = try seed(old, lastSync: synced, anchor: "anchor")
        let secrets = InMemorySecretStore([.session: "sess", .healthIngest: "health", .mcp: "mcp"], account: account, baseURL: old)
        let m = open(dir, secrets)
        #expect(m.effectiveServerURL == MealServerDefaults.defaultServerURL && m.isSignedIn && m.settings.lastHealthSync == synced)
        #expect(try secrets.read(.healthIngest, baseURL: new, account: account) == "health")
        #expect(try secrets.read(.mcp, baseURL: new, account: account) == "mcp")
        #expect(try secrets.read(.session, baseURL: old, account: account) == nil)
        #expect(try Data(contentsOf: anchors(new, dir.url)) == Data("anchor".utf8))
        #expect(SettingsFile.load(root: dir.url).serverURL == MealServerDefaults.defaultServerURL)
    }
    @Test("A server the person chose never moves and its credentials stay") func otherServerStays() throws {
        let own = URL(string: "https://app.example.com")!, dir = try seed(own)
        let secrets = InMemorySecretStore([.session: "sess"], account: account, baseURL: own), m = open(dir, secrets)
        #expect(m.effectiveServerURL == own.absoluteString && m.isSignedIn)
        #expect(try secrets.read(.session, baseURL: new, account: account) == nil)
    }
    @Test("A folder already at the new address is set aside, and the sync position in use wins") func folderAlreadyThere() throws {
        let dir = try seed(old, anchor: "in use"); try put("earlier", new, dir.url)
        _ = open(dir, InMemorySecretStore([.session: "sess"], account: account, baseURL: old))
        let aside = anchors(new, dir.url).deletingLastPathComponent().path + ".before-move/anchors.json"
        #expect(try Data(contentsOf: anchors(new, dir.url)) == Data("in use".utf8))
        #expect(FileManager.default.contents(atPath: aside) == Data("earlier".utf8))
        #expect(!FileManager.default.fileExists(atPath: anchors(old, dir.url).path))
    }
    @Test("A credential that cannot be written leaves the old address whole, and the next launch carries its newer state")
    func failedWriteThenRetry() throws {
        let dir = try seed(old, anchor: "first")
        let inner = InMemorySecretStore([.session: "sess", .healthIngest: "health"], account: account, baseURL: old)
        let stayed = open(dir, ReadOnlySecretStore(inner: inner))
        #expect(stayed.effectiveServerURL == old.absoluteString && stayed.isSignedIn)
        #expect(try Data(contentsOf: anchors(old, dir.url)) == Data("first".utf8))
        try put("second", old, dir.url); let moved = open(dir, inner)
        #expect(moved.effectiveServerURL == MealServerDefaults.defaultServerURL && moved.isSignedIn)
        #expect(try Data(contentsOf: anchors(new, dir.url)) == Data("second".utf8))
    }
    @Test("A folder that cannot be copied stops the move before any credential changes") func failedCopy() throws {
        let dir = try seed(old, anchor: "in use"), accounts = dir.url.appending(path: "accounts", directoryHint: .isDirectory)
        defer { try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: accounts.path) }
        try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: accounts.path)
        let secrets = InMemorySecretStore([.session: "sess"], account: account, baseURL: old)
        #expect(open(dir, secrets).effectiveServerURL == old.absoluteString)
        #expect(try secrets.read(.session, baseURL: old, account: account) == "sess")
        #expect(try secrets.read(.session, baseURL: new, account: account) == nil)
        #expect(try Data(contentsOf: anchors(old, dir.url)) == Data("in use".utf8))
    }
    @Test("A locked Keychain leaves the phone as it was, and the next launch moves it") func lockedKeychain() throws {
        let dir = try seed(old)
        #expect(open(dir, LockedSecretStore()).effectiveServerURL == old.absoluteString)
        #expect(SettingsFile.load(root: dir.url).serverURL == old.absoluteString)
        #expect(open(dir, InMemorySecretStore([.session: "sess"], account: account, baseURL: old)).isSignedIn)
        #expect(SettingsFile.load(root: dir.url).serverURL == MealServerDefaults.defaultServerURL)
    }
}
private struct LockedSecretStore: SecretStore {
    struct Locked: Error {}
    func read(_ kind: SecretKind, account: String) throws -> String? { throw Locked() }
    func write(_ value: String, kind: SecretKind, account: String) throws { throw Locked() }
    func delete(_ kind: SecretKind, account: String) throws { throw Locked() }
}
private struct ReadOnlySecretStore: SecretStore {
    struct Refused: Error {}
    let inner: InMemorySecretStore
    func read(_ kind: SecretKind, account: String) throws -> String? { try inner.read(kind, account: account) }
    func write(_ value: String, kind: SecretKind, account: String) throws { throw Refused() }
    func delete(_ kind: SecretKind, account: String) throws { throw Refused() }
}

@Suite("Loop 053: Plain-language user-facing error formatting") struct UserErrorFormattingTests {
    private static let leakedTokenRegex = try! NSRegularExpression(
        pattern: #"\b(?:401|403|408|409|413|429|500|502|503|504|rate_limited|nous_unconfirmed|stale_preview|"#
            + #"social_unavailable|rate_limit_unavailable|http_\d+|mcp_http|supabase|openrouter|postgres|"#
            + #"vercel|server answered|hkerrordomain|nsurlerrordomain|keychain error)\b|\b\d+\s*s\b"#,
        options: [.caseInsensitive]
    )
    private static func hasLeak(_ text: String) -> Bool {
        leakedTokenRegex.firstMatch(in: text, range: NSRange(text.startIndex..<text.endIndex, in: text)) != nil
    }
    @Test("formatRetryDuration produces calm human durations including 2837 s -> about 47 minutes") func humanRetryDurations() {
        for (seconds, expected): (Int?, String) in [
            (nil, "a moment"), (0, "a moment"), (45, "a moment"), (89, "a moment"),
            (90, "about 2 minutes"), (600, "about 10 minutes"), (2837, "about 47 minutes"),
            (3600, "about 1 hour"), (7200, "about 2 hours"), (86400, "about 1 day"), (172800, "about 2 days"),
        ] { #expect(UserErrorFormatter.formatRetryDuration(seconds: seconds) == expected) }
    }
    @Test("MealAPIError.http 429 rate_limited formats calmly with zero raw tokens") func rateLimitedMealAPIError() {
        let err = MealAPIError.http(status: 429, code: "rate_limited", message: "Too many requests. Try again in 2837 s.")
        let health = err.userMessage(subject: "Apple Health")
        #expect(health == "Apple Health synced several times recently — try again in about 47 minutes.")
        #expect(err.description == "Too many requests right now — try again in about 47 minutes.")
        #expect(!Self.hasLeak(health) && !Self.hasLeak(err.description))
    }
    @Test("5xx, internal snake_case codes, transport, decoding, HealthKit, and Keychain errors never leak internals")
    func internalErrorsStayPlainLanguage() {
        func h(_ s: Int, _ c: String, _ m: String) -> String { MealAPIError.http(status: s, code: c, message: m).description }
        for copy in [
            h(500, "internal", "Supabase Postgres failure 500"), h(502, "http_error", "OpenRouter bad gateway 502"),
            h(503, "nous_unconfirmed", "Your conditions and notes cannot reach JADOS until retention terms are recorded."),
            h(409, "stale_preview", "stale_preview"), h(503, "social_unavailable", "social_unavailable"),
            h(503, "rate_limit_unavailable", "Busy right now. Try again in 5 s."), h(504, "timeout", "Gateway timeout 504"),
            h(429, "spend_cap", "daily AI spend cap reached. Try again tomorrow."),
            MealAPIError.transport("The Internet connection appears to be offline.").description,
            MealAPIError.transport("The request timed out.").description,
            MealAPIError.decoding("/api/nutrition/dynamic: keyNotFound").description,
            MealAPIError.notDeployed("/api/health/ingest/v2").description,
            HealthBridgeError.healthKit("Error Domain=com.apple.healthkit Code=5").description,
            SecretStoreError(status: -25300).description,
        ] { #expect(!copy.isEmpty && !Self.hasLeak(copy), "Unexpected token leaked in: \(copy)") }
    }
    @Test("CompanionModel.syncHealth surfaces calm Apple Health rate-limit copy on HTTP 429")
    @MainActor func companionModelHealthSyncRateLimited() async {
        let baseURL = URL(string: "https://jadas.example.com")!, now = Date(timeIntervalSince1970: 1_765_872_000)
        let secrets = InMemorySecretStore([.session: "sb=sess", .healthIngest: "health-tok"], account: "u-health-429", baseURL: baseURL)
        let transport = StubTransport { _ in
            TestKit.json(#"{"error":"rate_limited","message":"Too many requests. Try again in 2837 s."}"#,
                         status: 429, headers: ["Retry-After": "2837"])
        }
        let sample = HealthIngestSample(type: .stepCount, value: 5200, start: now.addingTimeInterval(-3600),
                                        end: now, vendorSampleId: "step-1", vendorUpdatedAt: now)
        let rig = TestRig(baseURL: baseURL, accountId: "u-health-429", secrets: secrets,
                          health: FixtureHealthProvider(samples: [sample]), transport: transport)
        _ = await rig.model.syncHealth()
        #expect(rig.model.healthStatus == "Apple Health synced several times recently — try again in about 47 minutes.")
        #expect(!Self.hasLeak(rig.model.healthStatus ?? ""))
    }
    @Test("GoogleWebAuthSession.friendlyErrorMessage never leaks unknown internal codes") func googleWebAuthNeverLeaksCodes() {
        #if canImport(AuthenticationServices)
        let copy = GoogleWebAuthSession.friendlyErrorMessage(for: "social_unavailable")
        #expect(!Self.hasLeak(copy) && !copy.contains("social_unavailable"))
        #endif
    }
}

@Suite("Apple Accessibility (VoiceOver, HIG Touch Targets, Dynamic Type, Reduce Motion)") struct AppleAccessibilityTests {
    @Test("Apple HIG minimum touch target is at least 44 pt") func minimumTouchTargetIsAtLeast44pt() {
        #expect(HarvestAccessibility.minimumTouchTarget >= 44 && HarvestTokens.Spacing.touchTarget >= 44)
    }
    @Test("Dynamic Type switches to vertical stacking at accessibility1 and scales fallback fonts monotonically")
    func dynamicTypeScalingAndAdaptiveLayout() {
        let std: [DynamicTypeSize] = [.xSmall, .small, .medium, .large, .xLarge, .xxLarge, .xxxLarge]
        let a11y: [DynamicTypeSize] = [.accessibility1, .accessibility2, .accessibility3, .accessibility4, .accessibility5]
        #expect(std.allSatisfy { !HarvestAccessibility.prefersVerticalLayout(for: $0) })
        #expect(a11y.allSatisfy { HarvestAccessibility.prefersVerticalLayout(for: $0) })
        var prev: CGFloat = 0; for s in std + a11y { let f = HarvestAccessibility.fontScaleFactor(for: s); #expect(f > prev); prev = f }
        #expect(HarvestAccessibility.fontScaleFactor(for: .large) == 1.0)
        #expect(HarvestAccessibility.fontScaleFactor(for: .accessibility5) >= 2.0)
    }
    @Test("Reduce Motion suppresses SwiftUI animations when enabled") func reduceMotionAnimationGuard() {
        #expect(HarvestAccessibility.animation(.spring(duration: 0.35), reduceMotion: true) == nil)
        #expect(HarvestAccessibility.animation(.easeOut(duration: 0.2), reduceMotion: false) != nil)
    }
    @Test("VoiceOver summaries expand units naturally without robotic fragments") func voiceOverSummaries() {
        for (a, b) in [
            (HarvestAccessibility.caloriesValue(left: 760.4, target: 2200), "760 of 2200 calories"),
            (HarvestAccessibility.macroValue(eaten: 98, target: 160, unit: "g"), "98 of 160 grams, 61 percent"),
            (HarvestAccessibility.waterValue(waterMl: 1500, goalMl: 2500), "1500 of 2500 milliliters, 60 percent"),
            (HarvestAccessibility.waterValue(waterMl: 500, goalMl: nil), "500 milliliters"),
            (HarvestAccessibility.workoutRowSummary(modalityTitle: "Strength", dateText: "Dec 12, 8:00 AM",
                                                    minutes: 45, activeKcal: 320),
             "Strength workout, Dec 12, 8:00 AM, 45 minutes, 320 active calories"),
        ] { #expect(a == b) }
        let meal = HarvestAccessibility.mealCardSummary(
            title: "Dinner", time: "18:30", eaten: true, macros: MacroTargets(kcal: 620, protein: 42, carbs: 70, fat: 18),
            itemNames: ["Salmon, 150 grams", "Rice, 100 grams"])
        for t in ["Dinner", "18:30", "Eaten", "620 calories, 42 grams protein, 70 grams carbs, 18 grams fat", "Salmon, 150 grams"] {
            #expect(meal.contains(t))
        }
        let social = HarvestAccessibility.socialPostSummary(
            authorHandle: "chef_a", tribe: .sweet, city: "Los Angeles", caption: "Protein waffles",
            formattedCost: "$4.50", recipeTitle: "Berry waffles")
        for t in ["Post by @chef_a", "Sweet tribe", "Meal cost $4.50", "Recipe: Berry waffles"] { #expect(social.contains(t)) }
        let details = HarvestAccessibility.socialPostDetailsSummary(city: "Los Angeles", caption: "Protein waffles",
                                                                    tags: ["#highprotein", "sweet"])
        #expect(details == "Location: Los Angeles. Protein waffles. Tags: highprotein, sweet" && !details.contains("@chef_a"))
        #expect([0, 3, 6].map(HarvestAccessibility.weekdayFullName) == ["Sunday", "Wednesday", "Saturday"])
    }
    @Test("All MealCompanion SwiftUI view files satisfy Apple HIG touch-target and accessibility contracts")
    func swiftUIViewAccessibilityAudit() throws {
        let root = TestKit.packageRoot()
        let views = [
            "Sources/HarvestUI/HarvestTheme.swift", "Sources/HarvestUI/TodayView.swift",
            "Sources/HarvestUI/CoachView.swift", "Sources/HarvestUI/ShoppingView.swift",
            "Sources/HarvestUI/ExerciseSleepView.swift", "Sources/HarvestUI/SettingsView.swift",
            "Sources/HarvestUI/SignInView.swift", "Sources/HarvestUI/OnboardingView.swift",
            "Sources/HarvestUI/SocialFeedView.swift", "Sources/HarvestUI/SocialComposerView.swift",
            "Sources/HarvestUI/SocialMessagesView.swift", "Sources/HarvestUI/SocialProfileView.swift",
            "Apps/iOS/JADASWebShellView.swift", "Apps/iOS/JadosLaunch.swift",
            "Apps/watchOS/MealCompanionWatchApp.swift", "Apps/CookActivity/JadosCookWidget.swift",
        ]
        let sub44 = try NSRegularExpression(pattern: #"minHeight:\s*(\d+)"#)
        let outside = try NSRegularExpression(
            pattern: #"Button\("[^"]*"[^)]*\)\s*\{[^}]*\}\s*(?:\n\s*\.[a-zA-Z0-9_]+\([^)]*\))*\s*\n\s*\.accessibleTouchTarget\("#)
        var sources: [String: String] = [:]
        for rel in views {
            let src = try String(contentsOf: root.appending(path: rel), encoding: .utf8)
            sources[rel] = src; let ns = src as NSString; let range = NSRange(location: 0, length: ns.length)
            for m in sub44.matches(in: src, range: range) {
                #expect((Int(ns.substring(with: m.range(at: 1))) ?? 0) >= 44, "sub-44pt minHeight in \(rel)")
            }
            #expect(outside.matches(in: src, range: range).isEmpty, ".accessibleTouchTarget() outside Button label in \(rel)")
        }
        for (rel, req, forbid) in [
            ("Sources/HarvestUI/SocialFeedView.swift", ["HarvestAccessibility.socialPostDetailsSummary"],
             [".clipped()\n            .accessibilityHidden(true)"]),
            ("Sources/HarvestUI/HarvestTheme.swift",
             ["@Environment(\\.dynamicTypeSize)", ".accessibilityAddTraits(isHeader ? .isHeader : [])"], []),
            ("Apps/iOS/JADASWebShellView.swift", ["reduceMotion ? nil : .easeOut", ".accessibilityAddTraits(.isHeader)"], []),
            ("Apps/watchOS/MealCompanionWatchApp.swift", ["milliliters of water", "minHeight: 44"], []),
            ("Apps/CookActivity/JadosCookWidget.swift", [".accessibilityElement(children: .combine)", ".accessibilityHidden(true)"], []),
        ] {
            for t in req { #expect(sources[rel]?.contains(t) == true, "Missing \(t) in \(rel)") }
            for t in forbid { #expect(sources[rel]?.contains(t) == false, "Forbidden \(t) in \(rel)") }
        }
    }
}
