import Foundation
import Synchronization
import Testing
@testable import MealCore
@testable import MealAPI
@testable import MealPersistence
@testable import HealthKitBridge
@testable import HarvestUI

/// Thread-safe stub HTTPTransport for deterministic wire-parity and cancellation tests.
final class StubTransport: HTTPTransport, Sendable {
    typealias Handler = @Sendable (URLRequest) async throws -> HTTPResponse
    typealias StreamHandler = @Sendable (URLRequest) async throws -> (Int, [String: String], AsyncThrowingStream<String, Error>)

    private let handler: Handler
    private let streamHandler: StreamHandler?
    private let recordedRequests = Mutex<[URLRequest]>([])

    init(handler: @escaping Handler, streamHandler: StreamHandler? = nil) {
        self.handler = handler
        self.streamHandler = streamHandler
    }

    var requests: [URLRequest] { recordedRequests.withLock { $0 } }

    func send(_ request: URLRequest) async throws -> HTTPResponse {
        recordedRequests.withLock { $0.append(request) }
        return try await handler(request)
    }

    func lines(_ request: URLRequest) async throws -> (status: Int, headers: [String: String], lines: AsyncThrowingStream<String, Error>) {
        recordedRequests.withLock { $0.append(request) }
        if let streamHandler {
            return try await streamHandler(request)
        }
        let empty = AsyncThrowingStream<String, Error> { $0.finish() }
        return (200, [:], empty)
    }
}

@Suite("Wire parity, origin isolation, and native safety fixes")
struct WireParityAndSafetyTests {
    static func tempRoot() -> URL {
        FileManager.default.temporaryDirectory
            .appending(path: "meal-companion-tests-\(UUID().uuidString)", directoryHint: .isDirectory)
    }

    static func mcpJSONReply(id: Int, resultObject: String) -> HTTPResponse {
        let escaped = try! JSONEncoder().encode(resultObject)
        let escapedString = String(decoding: escaped, as: UTF8.self)
        let body = """
        {"jsonrpc":"2.0","id":\(id),"result":{"content":[{"type":"text","text":\(escapedString)}],"isError":false}}
        """
        return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(body.utf8))
    }

    // MARK: BLOCK #2 — Origin-namespaced credentials and local storage

    @Test("BLOCK #2: ServerOrigin normalizes scheme/host/port and isolates credentials & LocalStore")
    func originNamespacing() async throws {
        let prod1 = URL(string: "https://Meal.Example.COM:443/some/path/")!
        let prod2 = URL(string: "https://meal.example.com")!
        let staging = URL(string: "https://staging.example.com")!
        let localA = URL(string: "http://localhost:3000/")!
        let localB = URL(string: "http://localhost:3521")!

        #expect(ServerOrigin.normalize(prod1) == "https://meal.example.com")
        #expect(ServerOrigin.normalize(prod1) == ServerOrigin.normalize(prod2))
        #expect(ServerOrigin.normalize(staging) == "https://staging.example.com")
        #expect(ServerOrigin.normalize(localA) == "http://localhost:3000")
        #expect(ServerOrigin.normalize(localB) == "http://localhost:3521")

        let secrets = InMemorySecretStore()
        try secrets.write("prod-cookie", kind: .session, baseURL: prod1, account: "acct-1")
        #expect(try secrets.read(.session, baseURL: prod2, account: "acct-1") == "prod-cookie")
        #expect(try secrets.read(.session, baseURL: staging, account: "acct-1") == nil)
        #expect(try secrets.read(.session, baseURL: localA, account: "acct-1") == nil)

        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let storeProd = LocalStore(account: "acct-1", serverURL: prod1, root: root)
        let storeStaging = LocalStore(account: "acct-1", serverURL: staging, root: root)
        #expect(storeProd.folder != storeStaging.folder)
        try await storeProd.saveSnapshot(AccountSnapshot(needsProfile: true))
        #expect(await storeProd.snapshot().needsProfile == true)
        #expect(await storeStaging.snapshot().needsProfile == false)
    }

    // MARK: BLOCK #4 — Manual workout and sleep DTOs

    @Test("BLOCK #4: Manual workout and sleep DTOs match lib/health/workouts.ts and keep stable requestId")
    func manualWorkoutAndSleepDTOs() async throws {
        let baseURL = URL(string: "https://app.example.com")!
        let secrets = InMemorySecretStore([.session: "sb=cookie"], account: "u1", baseURL: baseURL)
        let transport = StubTransport { _ in
            HTTPResponse(status: 201, headers: ["Content-Type": "application/json"], body: Data("{\"ok\":true}".utf8))
        }
        let client = MealAPIClient(config: MealServerConfig(baseURL: baseURL, accountId: "u1"),
                                   transport: transport, secrets: secrets)

        let start = Date(timeIntervalSince1970: 1_765_526_400)
        let workout = ManualWorkoutCreateDTO(
            modality: .strength, title: "Upper body", start: start, end: start.addingTimeInterval(2700),
            timeZone: TimeZone(identifier: "America/New_York")!, activeKcal: 320, rpe: 8, notes: "Felt strong"
        )
        try await client.logWorkout(workout)

        let reqId = "11111111-2222-4333-8444-555555555555"
        let sleep = ManualSleepCreateDTO(
            requestId: reqId, start: start.addingTimeInterval(-8 * 3600), end: start,
            timeZone: TimeZone(identifier: "America/New_York")!, quality: 4, notes: "Good rest"
        )
        try await client.logSleep(sleep)
        // Retry sends identical requestId.
        try await client.logSleep(sleep)

        let reqs = transport.requests
        #expect(reqs.count == 3)

        let workoutJSON = try JSONValue.parse(try #require(reqs[0].httpBody))
        #expect(reqs[0].url?.path == "/api/health/workouts")
        #expect(workoutJSON["modality"]?.stringValue == "strength")
        #expect(workoutJSON["title"]?.stringValue == "Upper body")
        #expect(workoutJSON["tz"]?.stringValue == "America/New_York")
        #expect(workoutJSON["activeKcal"]?.doubleValue == 320)
        #expect(workoutJSON["rpe"]?.intValue == 8)
        #expect(workoutJSON["notes"]?.stringValue == "Felt strong")
        #expect(workoutJSON["vendor_workout_id"] == nil)

        let sleepJSON1 = try JSONValue.parse(try #require(reqs[1].httpBody))
        let sleepJSON2 = try JSONValue.parse(try #require(reqs[2].httpBody))
        #expect(reqs[1].url?.path == "/api/health/sleep")
        #expect(sleepJSON1["requestId"]?.stringValue == reqId)
        #expect(sleepJSON2["requestId"]?.stringValue == reqId)
        #expect(sleepJSON1["tz"]?.stringValue == "America/New_York")
        #expect(sleepJSON1["quality"]?.intValue == 4)
        #expect(sleepJSON1["notes"]?.stringValue == "Good rest")
        #expect(sleepJSON1["wakeDate"] == nil)
    }

    // MARK: BLOCK #5 — get_today & log_water MCP parity

    @Test("BLOCK #5: get_today decodes backend DTO and log_water sends {date, cups, requestId}")
    func todayAndWaterMCPParity() async throws {
        let baseURL = URL(string: "https://app.example.com")!
        let secrets = InMemorySecretStore([.mcp: "mcp-secret"], account: "u1", baseURL: baseURL)

        let todayPayload = """
        {
          "date": "2026-12-12",
          "zone": "America/New_York",
          "status": "ready",
          "target": {
            "id": "tp-1",
            "mode": "grams",
            "raisedToFloor": false,
            "resolved": {
              "training": {"kcal": 2400, "protein": 180, "carbs": 260, "fat": 70},
              "rest": {"kcal": 2000, "protein": 180, "carbs": 180, "fat": 60}
            },
            "revision": {
              "revision": 3,
              "effectiveFrom": "2026-12-01",
              "training": {"kcal": 2400, "protein": 180, "carbs": 260, "fat": 70},
              "rest": {"kcal": 2000, "protein": 180, "carbs": 180, "fat": 60},
              "inputs": {"trainingWeekdays": [1, 3, 5, 6], "goal": "cut"}
            }
          },
          "totals": {
            "local_date": "2026-12-12",
            "nutrients": [
              {"code": "energy_kcal", "amount": 550, "unit": "kcal"},
              {"code": "protein", "amount": 45, "unit": "g"},
              {"code": "carbohydrate", "amount": 60, "unit": "g"},
              {"code": "fat_total", "amount": 14, "unit": "g"}
            ]
          },
          "water": {"cups": 5, "rev": 2},
          "meals": [
            {
              "slot": "meal_1",
              "entry": {
                "id": "entry-1",
                "foodId": "meal",
                "name": "Oats & Whey",
                "qty": 1,
                "grams": 250,
                "portionLabel": "2 items",
                "macros": {"kcal": 550, "protein": 45, "carbs": 60, "fat": 14},
                "at": "2026-12-12T13:30:00.000Z",
                "items": [
                  {"id": "entry-1:0", "seq": 0, "name": "Rolled oats", "qty": 80, "unit": "g", "grams": 80}
                ]
              }
            }
          ]
        }
        """

        let transport = StubTransport { req in
            let body = try JSONValue.parse(req.httpBody ?? Data())
            let method = body["method"]?.stringValue ?? ""
            let id = body["id"]?.intValue ?? 1
            if method == "initialize" {
                let res = #"{"jsonrpc":"2.0","id":\#(id),"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}}}}"#
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(res.utf8))
            }
            if method == "notifications/initialized" {
                return HTTPResponse(status: 202, headers: [:], body: Data())
            }
            let toolName = body["params"]?["name"]?.stringValue ?? ""
            if toolName == "get_today" {
                return Self.mcpJSONReply(id: id, resultObject: todayPayload)
            }
            if toolName == "log_water" {
                return Self.mcpJSONReply(id: id, resultObject: #"{"status":"applied","requestId":"abc"}"#)
            }
            return HTTPResponse(status: 400, headers: [:], body: Data())
        }

        let client = MealAPIClient(config: MealServerConfig(baseURL: baseURL, accountId: "u1"),
                                   transport: transport, secrets: secrets)
        let day = CalendarDay("2026-12-12")!
        let plan = try await client.today(on: day)
        _ = try await client.today(on: nil)

        #expect(plan.date == day)
        #expect(plan.dayType == .training) // 2026-12-12 is Saturday (weekday 7 -> JS 6)
        #expect(plan.targets?.kcal == 2400)
        #expect(plan.waterMl == 5 * 240)
        #expect(plan.slots.count == 1)
        #expect(plan.slots.first?.title == "Oats & Whey")
        #expect(plan.slots.first?.time == "08:30")
        #expect(plan.slots.first?.items.first?.name == "Rolled oats")
        #expect(plan.eaten.protein == 45)

        let reqId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
        try await client.logWater(cups: 99, on: day, requestId: reqId)

        let toolCalls = try transport.requests.compactMap { req -> JSONValue? in
            guard let data = req.httpBody, !data.isEmpty else { return nil }
            let json = try JSONValue.parse(data)
            return json["method"]?.stringValue == "tools/call" ? json["params"] : nil
        }
        #expect(toolCalls.count == 3)
        // get_today passes date when specified, and {} when nil.
        #expect(toolCalls[0]["arguments"]?["date"]?.stringValue == "2026-12-12")
        #expect(toolCalls[1]["arguments"]?.objectValue?.isEmpty == true)
        // log_water clamps cups to MAX_CUPS (30) and passes date + requestId.
        #expect(toolCalls[2]["arguments"]?["date"]?.stringValue == "2026-12-12")
        #expect(toolCalls[2]["arguments"]?["cups"]?.intValue == 30)
        #expect(toolCalls[2]["arguments"]?["requestId"]?.stringValue == reqId)
    }

    // MARK: BLOCK #6 — ServerLiquidDynamicDTO all 5 statuses & protein cut invariant

    @Test("BLOCK #6: ServerLiquidDynamicDTO decodes all 5 statuses and rejects protein cut")
    func serverLiquidDynamicAllStatuses() throws {
        func json(status: String, dynamic: String = "null", delta: String = "null", loadKcal: String = "500") -> Data {
            Data("""
            {
              "version": "liquid-1.0.0",
              "date": "2026-12-12",
              "status": "\(status)",
              "mode": "balanced",
              "baseline": {"kcal": 2100, "protein": 160, "carbs": 210, "fat": 68},
              "dynamic": \(dynamic),
              "delta": \(delta),
              "band": null,
              "preview": null,
              "recoveryState": "steady",
              "dominantModality": "strength",
              "exercise": {"sessions": 1, "minutes": 45, "addedKcal": 200, "loadKcal": \(loadKcal), "expectedKcal": 300},
              "week": {"days": [], "rollKcal": 0, "loggedDays": 5},
              "drivers": [{"kind": "exercise", "label": "1 session, 45 min", "deltaKcal": 100, "detail": "Logged sessions count once."}],
              "summary": "Status \(status)"
            }
            """.utf8)
        }

        let active = try JSONDecoder().decode(
            ServerLiquidDynamicDTO.self,
            from: json(status: "active",
                       dynamic: #"{"kcal":2250,"protein":165,"carbs":240,"fat":70}"#,
                       delta: #"{"kcal":150,"protein":5,"carbs":30,"fat":2}"#)
        ).toState()
        #expect(active.status == .active)
        #expect(active.suggested?.kcal == 2250)
        #expect(active.delta?.protein == 5)
        #expect(active.isLocalPreview == false)
        #expect(active.summary == "Status active")

        for (raw, expected): (String, LiquidDynamicState.Status) in [
            ("off", .off),
            ("needs_profile", .needsProfile),
            ("held", .held),
            ("insufficient", .insufficient),
        ] {
            let state = try JSONDecoder().decode(ServerLiquidDynamicDTO.self, from: json(status: raw)).toState()
            #expect(state.status == expected)
            #expect(state.suggested == nil)
            #expect(state.delta == nil)
        }

        // JE-010: an unknown energy load is null on the wire, and must not fail the whole response.
        let unknownLoad = try JSONDecoder().decode(
            ServerLiquidDynamicDTO.self, from: json(status: "insufficient", loadKcal: "null"))
        let exercise = try #require(unknownLoad.exercise)
        #expect(exercise.sessions == 1)
        #expect(exercise.loadKcal == nil)

        // Invariant: negative protein delta on a cut MUST be rejected.
        let badCut = try JSONDecoder().decode(
            ServerLiquidDynamicDTO.self,
            from: json(status: "active",
                       dynamic: #"{"kcal":1950,"protein":150,"carbs":190,"fat":65}"#,
                       delta: #"{"kcal":-150,"protein":-10,"carbs":-20,"fat":-3}"#)
        )
        #expect(throws: LiquidDynamicValidationError.proteinReducedOnCut) {
            _ = try badCut.toState()
        }
    }

    // MARK: BLOCK #7 — Nested shopping period decoding & clearing when empty

    @Test("BLOCK #7: ShoppingPeriodDetailDTO decodes nested {period, lines, purchaseWindows, readComplete}")
    func nestedShoppingDecoding() async throws {
        let baseURL = URL(string: "https://app.example.com")!
        let secrets = InMemorySecretStore([.session: "sb=cookie"], account: "u1", baseURL: baseURL)
        let replyJSON = """
        {
          "period": {
            "id": "p-1",
            "title": "Week 50",
            "startDate": "2026-12-07",
            "endDate": "2026-12-13",
            "timezone": "America/New_York",
            "revision": 4
          },
          "lines": [
            {
              "id": "l-1",
              "periodId": "p-1",
              "origin": "plan",
              "name": "Chicken breast",
              "category": "protein",
              "buyGrams": 1200,
              "checked": false,
              "note": null,
              "revision": 2
            }
          ],
          "purchaseWindows": [
            {
              "id": "w-1",
              "periodId": "p-1",
              "lineId": "l-1",
              "windowStartDate": "2026-12-07",
              "windowEndDate": "2026-12-10",
              "needGrams": 600,
              "confirmedStockGrams": 0,
              "buyGrams": 600,
              "checked": false,
              "note": null,
              "revision": 1
            }
          ],
          "readComplete": false
        }
        """
        let transport = StubTransport { _ in
            HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(replyJSON.utf8))
        }
        let client = MealAPIClient(config: MealServerConfig(baseURL: baseURL, accountId: "u1"),
                                   transport: transport, secrets: secrets)
        let list = try await client.shoppingList(id: "p-1")
        #expect(list.id == "p-1")
        #expect(list.title == "Week 50")
        #expect(list.items.count == 1)
        #expect(list.items.first?.name == "Chicken breast")
        #expect(list.purchaseWindows.count == 1)
        #expect(list.readComplete == false)
    }

    // MARK: BLOCK #10 & WARN #11 — Mode-namespaced anchors, rejection check, pagination

    @Test("BLOCK #10: Anchors are mode-namespaced and do not advance on rejected batches")
    func modeNamespacedAnchorsAndRejections() async throws {
        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let store = LocalStore(account: "u1", serverURL: URL(string: "https://app.example.com")!, root: root)
        let start = Date(timeIntervalSince1970: 1_765_526_400)
        let active = HealthIngestSample(type: .activeEnergy, value: 42, start: start, end: start.addingTimeInterval(60), vendorSampleId: "s-1")
        let basal = HealthIngestSample(type: .basalEnergy, value: 80, start: start, end: start.addingTimeInterval(3600), vendorSampleId: "b-1")
        let workout = HealthIngestWorkout(vendorWorkoutId: "w-1", modality: .strength, start: start, end: start.addingTimeInterval(1800), activeKcal: 200, distanceM: nil)
        let provider = FixtureHealthProvider(samples: [active, basal], workouts: [workout])

        // 1. v1 sync uploads only v1 samples and NEVER advances v2 anchors or basal/workout anchors.
        let v1Coord = HealthSyncCoordinator(provider: provider, store: store, mode: .v1Compatible) { batch in
            HealthIngestResult(accepted: batch.samples.count)
        }
        let v1Report = try await v1Coord.sync(timeZone: .gmt, now: start)
        #expect(v1Report.samples == 1)
        #expect(v1Report.workouts == 0)
        #expect(await store.anchor(for: HealthAnchorKey.activeEnergy.rawValue, mode: .v1Compatible) != nil)
        #expect(await store.anchor(for: HealthAnchorKey.workouts.rawValue, mode: .v1Compatible) == nil)
        #expect(await store.anchor(for: HealthAnchorKey.basalEnergy.rawValue, mode: .v1Compatible) == nil)
        #expect(await store.anchor(for: HealthAnchorKey.activeEnergy.rawValue, mode: .v2) == nil)

        // 2. v2 sync where server rejects a workout: workout anchor must NOT advance and rejected workout is NOT counted as written.
        let v2Rejecting = HealthSyncCoordinator(provider: provider, store: store, mode: .v2) { batch in
            if !batch.workouts.isEmpty {
                return HealthIngestResult(
                    accepted: 0,
                    rejected: [.init(index: 0, reason: "invalid_workout")],
                    workouts: .init(written: 0, skipped: 0)
                )
            }
            return HealthIngestResult(accepted: batch.samples.count)
        }
        let rejReport = try await v2Rejecting.sync(timeZone: .gmt, now: start)
        #expect(rejReport.rejected == 1)
        #expect(rejReport.workouts == 0)
        #expect(await store.anchor(for: HealthAnchorKey.activeEnergy.rawValue, mode: .v2) != nil)
        #expect(await store.anchor(for: HealthAnchorKey.basalEnergy.rawValue, mode: .v2) != nil)
        #expect(await store.anchor(for: HealthAnchorKey.workouts.rawValue, mode: .v2) == nil)
    }

    // MARK: WARN #20 — Finite kcal validation

    @Test("WARN #20: Non-finite and out-of-range activeKcal never reaches snapshot or crashes Int conversion")
    @MainActor
    func finiteWorkoutKcalValidation() async {
        for bad in ["nan", "NaN", "inf", "-inf", "-5", "10001", "1e30", "abc"] {
            if case .success = WorkoutValidation.parseActiveKcal(bad) {
                Issue.record("Expected failure for \(bad)")
            }
        }
        #expect(try! WorkoutValidation.parseActiveKcal("").get() == nil)
        #expect(try! WorkoutValidation.parseActiveKcal("450").get() == 450)
        #expect(WorkoutValidation.safeDisplayInt(.nan) == nil)
        #expect(WorkoutValidation.safeDisplayInt(.infinity) == nil)
        #expect(WorkoutValidation.safeDisplayInt(1e30) == nil)

        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let model = CompanionModel(root: root, secrets: InMemorySecretStore(), health: UnavailableHealthProvider())
        await model.logWorkout(modality: .strength, minutes: 45, kcal: .nan)
        await model.logWorkout(modality: .strength, minutes: 45, kcal: .infinity)
        await model.logWorkout(modality: .strength, minutes: 45, kcal: 25_000)
        #expect(model.snapshot.workouts.isEmpty)
        #expect(model.errorText != nil)
    }

    // MARK: BLOCK #1 & WARN #21 — Account switch epoch & chat cancellation

    @Test("BLOCK #1: Account switch cancels in-flight refresh, clears state, and discards stale responses")
    @MainActor
    func accountSwitchCancelsAndDiscardsStaleRefresh() async throws {
        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let secrets = InMemorySecretStore()
        let urlA = URL(string: "https://a.example.com")!
        try secrets.write("cookie-a", kind: .session, baseURL: urlA, account: "acct-a")

        let slowTransport = StubTransport { req in
            if req.url?.path == "/api/targets" {
                try await Task.sleep(for: .milliseconds(250))
                let body = """
                {"status":"ready","target":{"id":"t-a","mode":"grams","raisedToFloor":false,
                  "resolved":{"training":{"kcal":2800,"protein":200,"carbs":300,"fat":80},
                              "rest":{"kcal":2400,"protein":200,"carbs":220,"fat":70}}}}
                """
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(body.utf8))
            }
            return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data("{\"periods\":[]}".utf8))
        }

        let model = CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider(), transport: slowTransport)
        model.saveServer(url: "https://a.example.com", accountId: "acct-a")
        let initialEpoch = model.accountEpoch

        let refresh = Task { await model.refresh() }
        try await Task.sleep(for: .milliseconds(40))
        // Switch account while refresh is in flight.
        model.saveServer(url: "https://b.example.com", accountId: "acct-b")
        await refresh.value
        try await Task.sleep(for: .milliseconds(50))

        #expect(model.accountEpoch > initialEpoch)
        #expect(model.snapshot.targets == nil)
        #expect(model.snapshot.shopping == nil)
        #expect(model.snapshot.dynamic == nil)
        #expect(model.coachLines.isEmpty)
        #expect(model.isRefreshing == false)
    }

    @Test("WARN #21: newCoachThread cancels in-flight AG-UI stream and ignores previous thread events")
    @MainActor
    func newChatCancelsPreviousStream() async throws {
        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = URL(string: "https://app.example.com")!
        let secrets = InMemorySecretStore([.mcp: "mcp-tok"], account: "u1", baseURL: url)

        let transport = StubTransport(
            handler: { _ in HTTPResponse(status: 200, headers: [:], body: Data()) },
            streamHandler: { req in
                let input = try JSONDecoder().decode(RunAgentInput.self, from: req.httpBody ?? Data())
                let stream = AsyncThrowingStream<String, Error> { continuation in
                    Task {
                        continuation.yield("data: {\"type\":\"RUN_STARTED\",\"threadId\":\"\(input.threadId)\",\"runId\":\"r1\"}")
                        continuation.yield("")
                        try? await Task.sleep(for: .milliseconds(200))
                        continuation.yield("data: {\"type\":\"TEXT_MESSAGE_START\",\"messageId\":\"m1\",\"role\":\"assistant\"}")
                        continuation.yield("")
                        continuation.yield("data: {\"type\":\"TEXT_MESSAGE_CONTENT\",\"messageId\":\"m1\",\"delta\":\"Stale reply\"}")
                        continuation.yield("")
                        continuation.yield("data: {\"type\":\"RUN_FINISHED\",\"threadId\":\"\(input.threadId)\",\"runId\":\"r1\"}")
                        continuation.yield("")
                        continuation.finish()
                    }
                }
                return (200, ["Content-Type": "text/event-stream"], stream)
            }
        )

        let model = CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider(), transport: transport)
        model.saveServer(url: "https://app.example.com", accountId: "u1")

        let sendTask = Task { await model.sendCoach("Hello old thread") }
        try await Task.sleep(for: .milliseconds(40))
        model.newCoachThread()
        await sendTask.value
        try await Task.sleep(for: .milliseconds(250))

        #expect(model.coachLines.isEmpty)
        #expect(model.coachRunning == false)
        #expect(model.errorText == nil)
    }

    // MARK: Neon cross-contract parity — Endpoints verified & AG-UI dual auth

    @Test("Neon parity: endpoints & MCP tools verified and AG-UI accepts session OR MCP bearer")
    func endpointsAndAgUIDualAuth() async throws {
        for endpoint in MealEndpoint.allCases {
            #expect(endpoint.verified, "Expected \(endpoint) to be verified")
        }
        for tool in MealMCPTool.allCases {
            #expect(tool.verified, "Expected \(tool) to be verified")
        }
        #expect(MealMCPTool(rawValue: "get_workouts") == .getWorkouts)
        #expect(MealMCPTool(rawValue: "get_sleep") == .getSleep)
        #expect(MealMCPTool(rawValue: "log_workout") == .logWorkout)
        #expect(MealMCPTool(rawValue: "log_sleep") == .logSleep)

        let baseURL = URL(string: "https://app.example.com")!
        // MCP-only credentials can call /api/ag-ui with Bearer auth.
        let mcpSecrets = InMemorySecretStore([.mcp: "mcp-bearer"], account: "u1", baseURL: baseURL)
        let mcpClient = MealAPIClient(config: MealServerConfig(baseURL: baseURL, accountId: "u1"),
                                      transport: StubTransport { _ in HTTPResponse(status: 200, body: Data()) },
                                      secrets: mcpSecrets)
        let mcpReq = try await mcpClient.makeRequest(.agUI, ids: [:], query: [:], method: "POST")
        #expect(mcpReq.value(forHTTPHeaderField: "Authorization") == "Bearer mcp-bearer")
        #expect(mcpReq.value(forHTTPHeaderField: "Cookie") == nil)

        // Session credentials use Cookie + x-smc-account.
        let sessionSecrets = InMemorySecretStore([.session: "sb=sess"], account: "u1", baseURL: baseURL)
        let sessionClient = MealAPIClient(config: MealServerConfig(baseURL: baseURL, accountId: "u1"),
                                          transport: StubTransport { _ in HTTPResponse(status: 200, body: Data()) },
                                          secrets: sessionSecrets)
        let sessionReq = try await sessionClient.makeRequest(.agUI, ids: [:], query: [:], method: "POST")
        #expect(sessionReq.value(forHTTPHeaderField: "Cookie") == "sb=sess")
        #expect(sessionReq.value(forHTTPHeaderField: "x-smc-account") == "u1")
        #expect(sessionReq.value(forHTTPHeaderField: "Authorization") == nil)
    }

    // MARK: BLOCK #6 & #7 in CompanionModel.refresh()

    @Test("BLOCK #6 & #7: refresh surfaces dynamic decoding error and clears shopping when no period covers date")
    @MainActor
    func refreshSurfacesDynamicErrorAndClearsShopping() async throws {
        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let url = URL(string: "https://app.example.com")!
        let secrets = InMemorySecretStore([.session: "sb=sess"], account: "u1", baseURL: url)

        let transport = StubTransport { req in
            switch req.url?.path {
            case "/api/targets":
                let body = """
                {"status":"ready","target":{"id":"t1","mode":"grams","raisedToFloor":false,
                  "resolved":{"training":{"kcal":2200,"protein":160,"carbs":230,"fat":70},
                              "rest":{"kcal":1900,"protein":160,"carbs":170,"fat":65}}}}
                """
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(body.utf8))
            case "/api/shopping/periods":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data("{\"periods\":[]}".utf8))
            case "/api/nutrition/dynamic":
                // Malformed JSON should NOT be silently swallowed into a fake local hold.
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data("{\"broken\":true}".utf8))
            default:
                return HTTPResponse(status: 404, headers: [:], body: Data())
            }
        }

        // Pre-seed stale shopping list into LocalStore.
        let seededStore = LocalStore(account: "u1", serverURL: url, root: root)
        let staleList = ShoppingList(id: "old", title: "Old", startDate: CalendarDay("2026-11-01")!,
                                     endDate: CalendarDay("2026-11-07")!, timezone: "UTC", revision: 1)
        try await seededStore.saveSnapshot(AccountSnapshot(shopping: staleList))

        let model = CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider(), transport: transport)
        model.saveServer(url: "https://app.example.com", accountId: "u1")
        await model.load()
        #expect(model.snapshot.shopping?.id == "old")

        await model.refresh()
        // No period covers selectedDay -> shopping MUST be cleared.
        #expect(model.snapshot.shopping == nil)
        // Malformed dynamic response MUST NOT turn into a fake local hold!
        #expect(model.snapshot.dynamic == nil)
        #expect(model.errorText?.contains("Unexpected answer") == true)
    }
}
