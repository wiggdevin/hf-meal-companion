import Foundation
import Synchronization
import Testing
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
@testable import MealCore
@testable import MealAPI
@testable import MealPersistence
@testable import HealthKitBridge
@testable import HarvestUI

@Suite("JADOS Rebrand, Bug Fixes, Onboarding & Social Parity")
struct JadasParityTests {
    static func tempRoot() -> URL {
        FileManager.default.temporaryDirectory
            .appending(path: "jadas-parity-tests-\(UUID().uuidString)", directoryHint: .isDirectory)
    }

    static func base64URL(_ text: String) -> String {
        Data(text.utf8)
            .base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    // MARK: 1. Cookie Refresh Persistence

    @Test("Set-Cookie on account-scoped request persists merged Supabase cookies into SecretStore")
    func cookieRefreshPersistence() async throws {
        let baseURL = URL(string: "https://jadas.example.com")!
        let userId = "11111111-2222-4333-8444-555555555555"
        let oldJSON = #"{"access_token":"old.jwt.sig","user":{"id":"\#(userId)"}}"#
        let newJSON = #"{"access_token":"new.jwt.sig","user":{"id":"\#(userId)"}}"#
        let oldCookie = "base64-" + Self.base64URL(oldJSON)
        let newCookie = "base64-" + Self.base64URL(newJSON)
        let mid = newCookie.index(newCookie.startIndex, offsetBy: newCookie.count / 2)
        let part0 = String(newCookie[..<mid])
        let part1 = String(newCookie[mid...])

        let secrets = InMemorySecretStore(
            [.session: "sb-proj-auth-token.0=stale0; sb-proj-auth-token.1=stale1; sb-proj-auth-token.2=stale2; theme=light"],
            account: userId,
            baseURL: baseURL
        )

        let refreshedBox = Mutex<String?>(nil)
        let transport = StubTransport { _ in
            HTTPResponse(
                status: 200,
                headers: ["Content-Type": "application/json"],
                cookies: [
                    HTTPCookiePair(name: "sb-proj-auth-token.0", value: part0),
                    HTTPCookiePair(name: "sb-proj-auth-token.1", value: part1),
                ],
                body: Data(#"{"status":"needs_profile","target":null}"#.utf8)
            )
        }

        let client = MealAPIClient(
            config: MealServerConfig(baseURL: baseURL, accountId: userId),
            transport: transport,
            secrets: secrets,
            onCookiesRefreshed: { updated in
                refreshedBox.withLock { $0 = updated }
            }
        )

        _ = try await client.targets(on: CalendarDay("2026-12-12")!)

        let persisted = try #require(try secrets.read(.session, baseURL: baseURL, account: userId))
        #expect(persisted == "theme=light; sb-proj-auth-token.0=\(part0); sb-proj-auth-token.1=\(part1)")
        #expect(!persisted.contains("stale2"))
        #expect(refreshedBox.withLock { $0 } == persisted)

        // Cross-account Set-Cookie must never overwrite current account's session.
        let otherUser = "99999999-8888-4777-8666-555555555555"
        let wrongJSON = #"{"access_token":"other","user":{"id":"\#(otherUser)"}}"#
        let wrongCookie = "base64-" + Self.base64URL(wrongJSON)
        let hijacked = SupabaseSessionCookieParser.mergeSessionCookies(
            existingHeader: persisted,
            responseCookies: [HTTPCookiePair(name: "sb-proj-auth-token", value: wrongCookie)],
            responseHeaders: [:],
            url: baseURL,
            expectedAccountId: userId
        )
        #expect(hijacked == nil)
        _ = oldCookie
    }

    // MARK: 2. Direct Session Today + Water + selectedDate + Graceful No-MCP

    @Test("Direct session GET /api/today?date= and POST /api/today/water work without MCP PAT and respect selectedDate")
    @MainActor
    func directSessionTodayAndWaterRespectsSelectedDate() async throws {
        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let baseURL = URL(string: "https://jadas.example.com")!
        let accountId = "22222222-3333-4444-8555-666666666666"
        // Session only: NO MCP token saved.
        let secrets = InMemorySecretStore([.session: "sb-app-auth-token=sess"], account: accountId, baseURL: baseURL)

        let transport = StubTransport { req in
            switch req.url?.path {
            case "/api/targets":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"status":"ready","target":{"id":"t1","mode":"grams","raisedToFloor":false,"resolved":{"training":{"kcal":2300,"protein":175,"carbs":240,"fat":70},"rest":{"kcal":1950,"protein":175,"carbs":170,"fat":65}}}}"#.utf8))
            case "/api/today":
                let query = URLComponents(url: req.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
                let date = query.first(where: { $0.name == "date" })?.value ?? ""
                let body = """
                {"date":"\(date)","zone":"America/Los_Angeles","status":"ready",
                 "target":{"id":"t1","mode":"grams","raisedToFloor":false,"resolved":{"training":{"kcal":2300,"protein":175,"carbs":240,"fat":70},"rest":{"kcal":1950,"protein":175,"carbs":170,"fat":65}}},
                 "water":{"cups":3,"rev":1},"meals":[]}
                """
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(body.utf8))
            case "/api/today/water":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(#"{"ok":true}"#.utf8))
            case "/api/shopping/periods":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(#"{"periods":[]}"#.utf8))
            case "/api/nutrition/dynamic":
                let body = """
                {"version":"liquid-1.0.0","date":"2026-12-10","status":"off","mode":"balanced",
                 "baseline":{"kcal":1950,"protein":175,"carbs":170,"fat":65},"drivers":[]}
                """
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(body.utf8))
            default:
                return HTTPResponse(status: 404, body: Data())
            }
        }

        let targetDay = CalendarDay("2026-12-10")!
        #expect(Endpoints.today(date: "2026-12-10") == "/api/today?date=2026-12-10")
        #expect(Endpoints.todayWater == "/api/today/water")

        let model = CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider(), transport: transport)
        model.saveServer(url: baseURL.absoluteString, accountId: accountId)
        model.selectedDay = targetDay
        await model.refresh()

        #expect(model.errorText == nil)
        #expect(model.notice == nil)
        #expect(model.snapshot.today?.date == targetDay)
        #expect(model.snapshot.day?.date == targetDay)
        #expect(model.waterMl == 3 * 240)

        let todayReq = try #require(transport.requests.first { $0.url?.path == "/api/today" })
        let todayQuery = URLComponents(url: todayReq.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
        #expect(todayQuery.first(where: { $0.name == "date" })?.value == "2026-12-10")

        // Log water directly via POST /api/today/water without needing MCP token.
        await model.logWater(240)
        #expect(model.pendingCount == 0)
        let waterReq = try #require(transport.requests.first { $0.url?.path == "/api/today/water" })
        let waterJSON = try JSONValue.parse(try #require(waterReq.httpBody))
        #expect(waterJSON["date"]?.stringValue == "2026-12-10")
        #expect(waterJSON["cups"]?.intValue == 4)
        #expect(waterJSON["requestId"]?.stringValue?.isEmpty == false)
    }

    @Test("Session Today & Water fall back to MCP when /api/today* returns 404")
    func sessionTodayAndWaterFallBackToMCPOn404() async throws {
        let baseURL = URL(string: "https://jadas.example.com")!
        let accountId = "u1"
        let secrets = InMemorySecretStore([.session: "sb=sess", .mcp: "mcp-tok"], account: accountId, baseURL: baseURL)

        let transport = StubTransport { req in
            if req.url?.path == "/api/today" || req.url?.path == "/api/today/water" {
                return HTTPResponse(status: 404, body: Data())
            }
            if req.url?.path == "/api/mcp" {
                let body = try JSONValue.parse(req.httpBody ?? Data())
                let method = body["method"]?.stringValue ?? ""
                let id = body["id"]?.intValue ?? 1
                if method == "initialize" {
                    return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                        body: Data(#"{"jsonrpc":"2.0","id":\#(id),"result":{"protocolVersion":"2025-06-18","capabilities":{}}}"#.utf8))
                }
                if method == "notifications/initialized" {
                    return HTTPResponse(status: 202, body: Data())
                }
                let toolName = body["params"]?["name"]?.stringValue ?? ""
                if toolName == "get_today" {
                    return WireParityAndSafetyTests.mcpJSONReply(id: id, resultObject: #"{"date":"2026-12-11","status":"needs_profile","target":null,"water":{"cups":2,"rev":1},"meals":[]}"#)
                }
                if toolName == "log_water" {
                    return WireParityAndSafetyTests.mcpJSONReply(id: id, resultObject: #"{"status":"applied"}"#)
                }
            }
            return HTTPResponse(status: 404, body: Data())
        }

        let client = MealAPIClient(config: MealServerConfig(baseURL: baseURL, accountId: accountId),
                                   transport: transport, secrets: secrets)
        let day = CalendarDay("2026-12-11")!
        let plan = try await client.today(on: day)
        #expect(plan.date == day)
        #expect(plan.waterMl == 480)
        try await client.logWater(cups: 3, on: day, requestId: "req-water-1")

        let mcpPaths = transport.requests.filter { $0.url?.path == "/api/mcp" }
        #expect(mcpPaths.count >= 4)
    }

    // MARK: 3. Manual Workout Idempotency (requestId)

    @Test("ManualWorkoutCreateDTO and queued workout payload preserve stable requestId across retries")
    @MainActor
    func manualWorkoutIdempotencyRequestId() async throws {
        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let baseURL = URL(string: "https://jadas.example.com")!
        let accountId = "u-workout"
        let secrets = InMemorySecretStore([.session: "sb=sess"], account: accountId, baseURL: baseURL)

        let attempt = Mutex(0)
        let transport = StubTransport { req in
            if req.url?.path == "/api/health/workouts" {
                let n = attempt.withLock { $0 += 1; return $0 }
                if n == 1 {
                    return HTTPResponse(status: 503, headers: ["Content-Type": "application/json"],
                                        body: Data(#"{"error":"unavailable","message":"Temporary outage"}"#.utf8))
                }
                return HTTPResponse(status: 201, headers: ["Content-Type": "application/json"], body: Data(#"{"ok":true}"#.utf8))
            }
            return HTTPResponse(status: 404, body: Data())
        }

        let stableReqId = "33333333-4444-4555-8666-777777777777"
        let model = CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider(), transport: transport)
        model.saveServer(url: baseURL.absoluteString, accountId: accountId)

        await model.logWorkout(modality: .hiit, minutes: 30, kcal: 310, requestId: stableReqId)
        #expect(model.pendingCount == 1)

        // Retry after 503 outage.
        await model.retryQueuedMutations()
        #expect(model.pendingCount == 0)

        let workoutReqs = transport.requests.filter { $0.url?.path == "/api/health/workouts" }
        #expect(workoutReqs.count == 2)
        let body1 = try JSONValue.parse(try #require(workoutReqs[0].httpBody))
        let body2 = try JSONValue.parse(try #require(workoutReqs[1].httpBody))
        #expect(body1["requestId"]?.stringValue == stableReqId)
        #expect(body2["requestId"]?.stringValue == stableReqId)
    }

    // MARK: 4. Visible Token Provisioning Status & Reconnect Tokens

    @Test("completeSignIn tracks mcpStatus and healthTokenStatus independently and reconnectTokens recovers")
    @MainActor
    func tokenProvisioningStatusAndReconnect() async throws {
        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let baseURL = URL(string: "https://jadas.example.com")!
        let accountId = "u-tokens"
        let secrets = InMemorySecretStore()

        let shouldFailMCP = Mutex(true)
        let transport = StubTransport { req in
            switch req.url?.path {
            case "/api/health/tokens":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"token":"hk_tok_1"}"#.utf8))
            case "/api/connectors/tokens":
                if shouldFailMCP.withLock({ $0 }) {
                    return HTTPResponse(status: 503, headers: ["Content-Type": "application/json"],
                                        body: Data(#"{"error":"mcp_down","message":"PAT service warming up"}"#.utf8))
                }
                return HTTPResponse(status: 201, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"raw":"mcp_tok_2"}"#.utf8))
            case "/api/targets":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"status":"needs_profile","target":null}"#.utf8))
            case "/api/today":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"date":"2026-12-12","status":"needs_profile","target":null,"meals":[]}"#.utf8))
            case "/api/shopping/periods":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(#"{"periods":[]}"#.utf8))
            default:
                return HTTPResponse(status: 404, body: Data())
            }
        }

        let model = CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider(), transport: transport)
        await model.completeSignIn(serverURL: baseURL, accountId: accountId, cookieHeader: "sb=sess")

        #expect(model.healthTokenStatus == .ready)
        #expect(model.mcpStatus == .failed("PAT service warming up"))

        shouldFailMCP.withLock { $0 = false }
        await model.reconnectTokens()

        #expect(model.healthTokenStatus == .ready)
        #expect(model.mcpStatus == .ready)
        #expect(model.hasSecret(.mcp) == true)
    }

    // MARK: 5. Queue 401 & 409 Retention

    @Test("Offline queue preserves mutations on 401 (sessionNeedsReauth) and 409 (conflict metadata)")
    @MainActor
    func offlineQueueRetains401And409() async throws {
        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let baseURL = URL(string: "https://jadas.example.com")!
        let accountId = "u-queue"
        let secrets = InMemorySecretStore([.session: "sb=expired"], account: accountId, baseURL: baseURL)

        let mode = Mutex<Int>(401)
        let transport = StubTransport { req in
            let currentMode = mode.withLock { $0 }
            if req.url?.path == "/api/today/water" {
                if currentMode == 401 {
                    return HTTPResponse(status: 401, headers: ["Content-Type": "application/json"],
                                        body: Data(#"{"error":"unauthorized","message":"Session expired"}"#.utf8))
                }
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(#"{"ok":true}"#.utf8))
            }
            if req.url?.path.contains("/lines/") == true {
                if currentMode == 409 {
                    return HTTPResponse(status: 409, headers: ["Content-Type": "application/json"],
                                        body: Data(#"{"error":"conflict","message":"Line updated on another device"}"#.utf8))
                }
            }
            return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(#"{"ok":true}"#.utf8))
        }

        let model = CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider(), transport: transport)
        model.saveServer(url: baseURL.absoluteString, accountId: accountId)

        // 1. HTTP 401 must pause queue, set sessionNeedsReauth = true, and KEEP the mutation!
        await model.logWater(240)
        #expect(model.sessionNeedsReauth == true)
        #expect(model.queuePausedForAuth == true)
        #expect(model.pendingCount == 1)

        // 2. HTTP 409 must retain the mutation with conflict metadata for reconciliation.
        mode.withLock { $0 = 409 }
        let item = ShoppingItem(id: "line-1", periodId: "p-1", origin: .manual, name: "Oats",
                                category: "pantry", buyGrams: 500, checked: false, note: nil, revision: 1)
        await model.setChecked(item, true)
        // Queue was paused for auth; unpause & retry -> water succeeds (200), shoppingCheck hits 409 and is preserved!
        await model.retryQueuedMutations()

        #expect(model.pendingCount == 1)
        #expect(model.conflictMutations.count == 1)
        #expect(model.conflictMutations.first?.lastHTTPStatus == 409)
        #expect(model.conflictMutations.first?.conflictDetail == "Line updated on another device")

        await model.discardConflict(id: model.conflictMutations[0].id)
        #expect(model.conflictMutations.isEmpty)
        #expect(model.pendingCount == 0)
    }

    // MARK: 6. AG-UI ACTIVITY_SNAPSHOT, Terminal Event Check & Real Errors

    @Test("AG-UI decodes ACTIVITY_SNAPSHOT cards, requires RUN_FINISHED/RUN_ERROR, and surfaces real HTTP error")
    @MainActor
    func aguiActivitySnapshotAndRealErrors() async throws {
        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let baseURL = URL(string: "https://jadas.example.com")!
        let accountId = "u-coach"
        let secrets = InMemorySecretStore([.session: "sb=sess"], account: accountId, baseURL: baseURL)

        // Part A: ACTIVITY_SNAPSHOT + TEXT_MESSAGE + RUN_FINISHED
        let activityTransport = StubTransport(
            handler: { _ in HTTPResponse(status: 200, body: Data()) },
            streamHandler: { req in
                let input = try JSONDecoder().decode(RunAgentInput.self, from: req.httpBody ?? Data())
                let msgId = "msg-42"
                let stream = AsyncThrowingStream<String, Error> { continuation in
                    continuation.yield("data: {\"type\":\"RUN_STARTED\",\"threadId\":\"\(input.threadId)\",\"runId\":\"\(input.runId)\"}")
                    continuation.yield("")
                    continuation.yield("""
                    data: {"type":"ACTIVITY_SNAPSHOT","messageId":"\(msgId):cards","activityType":"COACH_CARDS","replace":true,"content":{"cards":[{"wish":"Chicken & Rice","slot":"meal-1","fitsTarget":true,"totals":{"kcal":620,"protein":50,"carbs":72,"fat":14},"items":[{"name":"Chicken breast","foodRefId":"f1","grams":180,"verdict":"allowed"}]},{"kind":"quick_replies","id":"qr-1","options":["Swap for salmon","Add avocado"]}]}}
                    """)
                    continuation.yield("")
                    continuation.yield("data: {\"type\":\"TEXT_MESSAGE_START\",\"messageId\":\"\(msgId)\",\"role\":\"assistant\"}")
                    continuation.yield("")
                    continuation.yield("data: {\"type\":\"TEXT_MESSAGE_CONTENT\",\"messageId\":\"\(msgId)\",\"delta\":\"Here is your meal.\"}")
                    continuation.yield("")
                    continuation.yield("data: {\"type\":\"TEXT_MESSAGE_END\",\"messageId\":\"\(msgId)\"}")
                    continuation.yield("")
                    continuation.yield("data: {\"type\":\"RUN_FINISHED\",\"threadId\":\"\(input.threadId)\",\"runId\":\"\(input.runId)\"}")
                    continuation.yield("")
                    continuation.finish()
                }
                return (200, ["Content-Type": "text/event-stream"], stream)
            }
        )

        let model = CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider(), transport: activityTransport)
        model.saveServer(url: baseURL.absoluteString, accountId: accountId)
        await model.sendCoach("Make lunch")

        #expect(model.errorText == nil)
        let assistantLine = try #require(model.coachLines.last { $0.role == "assistant" })
        #expect(assistantLine.text == "Here is your meal.")
        #expect(assistantLine.cards.count == 2)
        #expect(assistantLine.cards[0].title == "Chicken & Rice")
        #expect(assistantLine.cards[0].badge == "Fits target")
        #expect(assistantLine.cards[0].items.first?.label == "Chicken breast")
        #expect(assistantLine.cards[1].quickReplies == ["Swap for salmon", "Add avocado"])

        // Part B: Stream ending WITHOUT RUN_FINISHED or RUN_ERROR must fail explicitly.
        let truncatedTransport = StubTransport(
            handler: { _ in HTTPResponse(status: 200, body: Data()) },
            streamHandler: { req in
                let input = try JSONDecoder().decode(RunAgentInput.self, from: req.httpBody ?? Data())
                let stream = AsyncThrowingStream<String, Error> { continuation in
                    continuation.yield("data: {\"type\":\"RUN_STARTED\",\"threadId\":\"\(input.threadId)\",\"runId\":\"\(input.runId)\"}")
                    continuation.yield("")
                    continuation.yield("data: {\"type\":\"TEXT_MESSAGE_START\",\"messageId\":\"m2\",\"role\":\"assistant\"}")
                    continuation.yield("")
                    continuation.yield("data: {\"type\":\"TEXT_MESSAGE_CONTENT\",\"messageId\":\"m2\",\"delta\":\"Cut off\"}")
                    continuation.yield("")
                    continuation.finish()
                }
                return (200, ["Content-Type": "text/event-stream"], stream)
            }
        )

        let truncatedClient = MealAPIClient(config: MealServerConfig(baseURL: baseURL, accountId: accountId),
                                            transport: truncatedTransport, secrets: secrets)
        let truncatedStream = try await truncatedClient.runAgent(RunAgentInput(threadId: "t1", messages: [.init(role: "user", content: "Hi")]))
        await #expect(throws: MealAPIError.self) {
            for try await _ in truncatedStream {}
        }

        // Part C: Non-2xx response surfaces real server message instead of generic "run failed".
        let errorTransport = StubTransport(
            handler: { _ in HTTPResponse(status: 429, body: Data()) },
            streamHandler: { _ in
                let stream = AsyncThrowingStream<String, Error> { continuation in
                    continuation.yield(#"{"error":"rate_limited","message":"Daily coach limit reached; try again in 5 min."}"#)
                    continuation.finish()
                }
                return (429, ["Content-Type": "application/json"], stream)
            }
        )
        let errorClient = MealAPIClient(config: MealServerConfig(baseURL: baseURL, accountId: accountId),
                                        transport: errorTransport, secrets: secrets)
        do {
            _ = try await errorClient.runAgent(RunAgentInput(threadId: "t1", messages: [.init(role: "user", content: "Hi")]))
            Issue.record("Expected HTTP 429 error")
        } catch let apiError as MealAPIError {
            guard case .http(let status, let code, let message) = apiError else {
                Issue.record("Expected .http, got \(apiError)")
                return
            }
            #expect(status == 429)
            #expect(code == "rate_limited")
            #expect(message == "Daily coach limit reached; try again in 5 min.")
        }
    }

    // MARK: 7. Onboarding derive DTO & 18+ Check

    @Test("TargetDeriveRequestDTO encodes exact deriveSchema fields with explicit nulls and posts to /api/targets")
    @MainActor
    func onboardingDeriveTargetDTOAndSubmit() async throws {
        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let baseURL = URL(string: "https://jadas.example.com")!
        let accountId = "u-onboard"
        let secrets = InMemorySecretStore([.session: "sb=sess"], account: accountId, baseURL: baseURL)

        let transport = StubTransport { req in
            if req.url?.path == "/api/targets" && req.httpMethod == "POST" {
                let body = """
                {"id":"rev-1","mode":"grams","raisedToFloor":false,
                 "resolved":{"training":{"kcal":2350,"protein":170,"carbs":260,"fat":70},
                             "rest":{"kcal":2050,"protein":170,"carbs":190,"fat":68}}}
                """
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(body.utf8))
            }
            return HTTPResponse(status: 404, body: Data())
        }

        let dto = TargetDeriveRequestDTO(
            requestId: "44444444-5555-4666-8777-888888888888",
            effectiveFrom: CalendarDay("2026-12-12")!,
            latestWeighInKg: 75,
            trainingWeekdays: [5, 1, 3, 1],
            settings: .init(
                sex: .female,
                birthYear: 1997,
                heightCm: 168,
                weightKg: 75,
                bodyFatPct: nil,
                activityLevel: .moderate,
                goal: .loseFat,
                goalRateBpWeek: -50
            )
        )

        let encoded = try JSONValue.from(dto, encoder: MealAPIClient.encoder)
        #expect(encoded["operation"]?.stringValue == "derive")
        #expect(encoded["source"]?.stringValue == "derived")
        #expect(encoded["effectiveFrom"]?.stringValue == "2026-12-12")
        #expect(encoded["trainingWeekdays"]?.arrayValue?.compactMap(\.intValue) == [1, 3, 5])
        // Explicit null keys required by Zod .nullable() in app/api/targets/route.ts
        #expect(encoded["settings"]?["bodyFatPct"]?.isNull == true)
        #expect(encoded["settings"]?["trainingKcal"]?.isNull == true)
        #expect(encoded["settings"]?["restKcal"]?.isNull == true)
        #expect(encoded["settings"]?["proteinG"]?.isNull == true)

        let model = CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider(), transport: transport)
        model.saveServer(url: baseURL.absoluteString, accountId: accountId)
        model.beginOnboarding()

        let derived = try await model.submitOnboardingTargets(dto)
        #expect(derived.resolved.training.kcal == 2350)
        #expect(model.snapshot.targets?.id == "rev-1")
        #expect(model.snapshot.needsProfile == false)
        // Onboarding flow remains active so user completes Step 2 (Tribe) and Step 3 (Apple Health).
        #expect(model.shouldPresentOnboarding == true)

        // 18+ check
        let refDay = CalendarDay("2026-12-12")!
        #expect(AgeGate.isAdult(birthDay: CalendarDay("2008-12-12")!, on: refDay) == true)
        #expect(AgeGate.isAdult(birthDay: CalendarDay("2008-12-13")!, on: refDay) == false)
    }

    // MARK: 8. Social DTO Decoding, Signed Upload Isolation & 422 jadas_quality_gate

    @Test("Social DTOs decode cleanly, signed PUT omits session cookies, and 422 jadas_quality_gate maps to rephrase copy")
    func socialDTOsUploadAndQualityGate() async throws {
        let baseURL = URL(string: "https://jadas.example.com")!
        let accountId = "u-social"
        let secrets = InMemorySecretStore([.session: "sb=sess"], account: accountId, baseURL: baseURL)

        let feedJSON = """
        {
          "items": [
            {
              "id": "post-1",
              "author": {
                "publicProfileId": "auth-1",
                "handle": "sweetchef",
                "displayName": "Sweet Chef",
                "bio": "Macro waffles",
                "tribe": "sweet",
                "city": "LA",
                "followerCount": 42,
                "followingCount": 8,
                "isFollowing": true,
                "badges": [
                  {"metric": "active_streak", "label": "Active streak", "displayValue": "14d", "windowLabel": "30d", "asOf": "2026-12-12"}
                ]
              },
              "kind": "video",
              "caption": "Protein banana pancakes",
              "mediaUrl": "https://cdn.example.com/pancake.mp4",
              "posterUrl": "https://cdn.example.com/pancake.jpg",
              "mimeType": "video/mp4",
              "durationSec": 18,
              "tribe": "sweet",
              "city": "LA",
              "tags": ["breakfast", "sweet"],
              "recipePayload": {
                "title": "Protein Pancakes",
                "kcal": 410,
                "proteinG": 36,
                "ingredients": [{"name": "Oats", "grams": 50}]
              },
              "mealCostCents": 425,
              "spectrumScore": 0.91,
              "likeCount": 19,
              "commentCount": 3,
              "saveCount": 7,
              "viewerLiked": true,
              "viewerSaved": false,
              "createdAt": "2026-12-12T10:00:00Z"
            }
          ],
          "nextCursor": "cur-2",
          "totalEligible": 1
        }
        """

        let profileEnvelopeJSON = """
        {
          "adultVerified": true,
          "hasProfile": true,
          "tribe": "salty",
          "socialOptedIn": true,
          "profile": {
            "publicProfileId": "p1",
            "handle": "sweetchef",
            "displayName": "Sweet Chef",
            "bio": "Savory bowls",
            "tribe": "salty",
            "city": "LA",
            "followerCount": 10,
            "followingCount": 4,
            "badges": []
          },
          "avatarUrl": null,
          "consents": {
            "weight_milestone": false,
            "avg_meal_cost": false,
            "active_streak": false
          },
          "badges": []
        }
        """

        let transport = StubTransport { req in
            if req.url?.host == "storage.example.com" {
                return HTTPResponse(status: 200, body: Data())
            }
            switch req.url?.path {
            case "/api/social/feed":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(feedJSON.utf8))
            case "/api/social/media/upload-url":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"bucket":"social-media","path":"p1/1.jpg","signedUrl":"https://storage.example.com/upload/1?sig=xyz","token":"tok"}"#.utf8))
            case "/api/social/posts":
                return HTTPResponse(status: 422, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"error":"jadas_quality_gate","message":"Blocked"}"#.utf8))
            case "/api/social/profile":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(profileEnvelopeJSON.utf8))
            case "/api/social/posts/post-1/interact":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"ok":true,"action":"save_recipe","saved":true}"#.utf8))
            case "/api/social/posts/post-1/comments":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"items":[{"id":"c1","postId":"post-1","author":{"publicProfileId":"auth-1","handle":"sweetchef","displayName":"Sweet Chef","tribe":"sweet"},"body":"Looks delicious!","spectrumScore":0.95,"createdAt":"2026-12-12T11:00:00Z"}]}"#.utf8))
            case "/api/social/messages":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"conversations":[{"conversationId":"conv-1","peer":{"publicProfileId":"auth-1","handle":"sweetchef","displayName":"Sweet Chef","tribe":"sweet","followerCount":1,"followingCount":1,"badges":[]},"lastMessage":{"id":"m1","conversationId":"conv-1","senderProfileId":"auth-1","senderHandle":"sweetchef","body":"Hey!","createdAt":"2026-12-12T11:05:00Z"},"updatedAt":"2026-12-12T11:05:00Z"}]}"#.utf8))
            case "/api/social/circles":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"circle":{"id":"circ-1","slug":"sugar","name":"Sugar Tribe","tribe":"sweet","memberCount":12,"joined":true}}"#.utf8))
            default:
                return HTTPResponse(status: 404, body: Data())
            }
        }

        let client = MealAPIClient(config: MealServerConfig(baseURL: baseURL, accountId: accountId),
                                   transport: transport, secrets: secrets)

        // Feed decoding (items, nested author, recipePayload, viewerLiked) + circle filter normalization
        let feed = try await client.fetchSocialFeed(filter: .circles, circle: "sugar", city: "LA")
        #expect(feed.nextCursor == "cur-2")
        let post = try #require(feed.posts.first)
        #expect(post.tribe == .sweet)
        #expect(post.authorHandle == "sweetchef")
        #expect(post.mediaType == .video)
        #expect(post.thumbnailUrl == "https://cdn.example.com/pancake.jpg")
        #expect(post.recipe?.ingredients.first?.name == "Oats")
        #expect(post.formattedCost == "$4.25")
        #expect(post.flexChips.first?.formattedBadge == "Active streak · 14d")
        #expect(post.isLiked == true)

        let feedReq = try #require(transport.requests.first { $0.url?.path == "/api/social/feed" })
        let feedQuery = URLComponents(url: feedReq.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
        #expect(feedQuery.first(where: { $0.name == "filter" })?.value == "for_you")
        #expect(feedQuery.first(where: { $0.name == "circle" })?.value == "sugar")
        #expect(feedQuery.first(where: { $0.name == "city" })?.value == "LA")

        // Profile GET envelope & PUT method + consents encoding
        let profile = try await client.fetchSocialProfile()
        #expect(profile.tribe == .salty)
        #expect(profile.isAdult == true)
        #expect(profile.flexChips == SocialFlexChipsConfig(showWeightMilestone: false, showMealCost: false, showStreak: false))

        let savedProfile = try await client.upsertSocialProfile(
            SocialProfileUpdateDTO(handle: "Sweet_Chef!", displayName: "Sweet Chef", bio: "Macro bowls", tribe: .salty, city: "LA")
        )
        #expect(savedProfile.handle == "sweetchef")
        let profilePutReq = try #require(transport.requests.last { $0.url?.path == "/api/social/profile" && $0.httpMethod == "PUT" })
        let putBody = try JSONDecoder().decode(JSONValue.self, from: profilePutReq.httpBody ?? Data())
        #expect(putBody["handle"]?.stringValue == "sweet_chef_")
        #expect(putBody["consents"]?["weight_milestone"]?.boolValue == false)

        // Interact (save_recipe), comments ({ items }), messages ({ conversations }), circles ({ circleId, join })
        let interactReply = try await client.interactSocialPost(postId: "post-1", request: SocialInteractionRequest(action: .saveRecipe))
        #expect(interactReply.isSaved == true)
        let comments = try await client.fetchSocialComments(postId: "post-1")
        #expect(comments.first?.authorHandle == "sweetchef")
        let dmList = try await client.fetchSocialMessages()
        #expect(dmList.conversations.first?.conversationId == "conv-1")
        #expect(dmList.conversations.first?.lastMessage == "Hey!")
        let circle = try await client.circleAction(SocialCircleActionDTO(circleId: "circ-1", join: true))
        #expect(circle.isMember == true)

        // Signed URL upload must NOT leak session Cookie or x-smc-account
        let uploadSign = try await client.requestSocialUploadURL(
            SocialUploadURLRequest(mimeType: "image/jpeg", byteLength: 4)
        )
        #expect(uploadSign.path == "p1/1.jpg")
        try await client.uploadBinaryToSignedURL(
            data: Data([1, 2, 3, 4]),
            uploadURL: URL(string: uploadSign.signedUrl)!,
            contentType: "image/jpeg"
        )
        let putReq = try #require(transport.requests.first { $0.url?.host == "storage.example.com" })
        #expect(putReq.httpMethod == "PUT")
        #expect(putReq.value(forHTTPHeaderField: "Cookie") == nil)
        #expect(putReq.value(forHTTPHeaderField: "x-smc-account") == nil)

        // HTTP 422 jadas_quality_gate returns exact rephrase copy
        do {
            _ = try await client.createSocialPost(
                SocialPostCreateDTO(
                    kind: .photo,
                    caption: "bad text",
                    mediaPath: uploadSign.path,
                    mimeType: "image/jpeg",
                    previewFramesBase64: ["ZmFrZQ=="],
                    tribe: .sweet
                )
            )
            Issue.record("Expected jadasQualityGate error")
        } catch let apiError as MealAPIError {
            #expect(apiError.isJadasQualityGate)
            #expect(apiError.description == "Sorry, this message does not meet JADOS standards. Try rephrasing your message.")
        }
    }

    // MARK: 9. Astra Review Fixes Regression Suite

    private final class DelayedSecretStore: SecretStore, Sendable {
        private let inner: InMemorySecretStore
        private let delaySeconds: TimeInterval

        init(_ initial: [SecretKind: String], account: String, baseURL: URL, delaySeconds: TimeInterval = 0.025) {
            self.inner = InMemorySecretStore(initial, account: account, baseURL: baseURL)
            self.delaySeconds = delaySeconds
        }

        func read(_ kind: SecretKind, account: String) throws -> String? {
            Thread.sleep(forTimeInterval: delaySeconds)
            return try inner.read(kind, account: account)
        }

        func write(_ value: String, kind: SecretKind, account: String) throws {
            Thread.sleep(forTimeInterval: delaySeconds)
            try inner.write(value, kind: kind, account: account)
        }

        func delete(_ kind: SecretKind, account: String) throws {
            try inner.delete(kind, account: account)
        }
    }

    @Test("BLOCK #2: Onboarding stays mounted across Step 1 -> Step 2 -> Step 3 until finishOnboarding or dismissOnboarding")
    @MainActor
    func onboardingStaysMountedAcrossAllThreeSteps() async throws {
        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let baseURL = URL(string: "https://jadas.example.com")!
        let accountId = "u-onboard-3step"
        let secrets = InMemorySecretStore([.session: "sb=sess"], account: accountId, baseURL: baseURL)

        let derivedOnServer = Mutex(false)
        let transport = StubTransport { req in
            switch req.url?.path {
            case "/api/targets":
                if req.httpMethod == "POST" {
                    derivedOnServer.withLock { $0 = true }
                    return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data("""
                    {"id":"rev-step1","mode":"grams","raisedToFloor":false,
                     "resolved":{"training":{"kcal":2350,"protein":170,"carbs":260,"fat":70},
                                 "rest":{"kcal":2050,"protein":170,"carbs":190,"fat":68}}}
                    """.utf8))
                }
                if derivedOnServer.withLock({ $0 }) {
                    return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data("""
                    {"status":"ready","target":{"id":"rev-step1","mode":"grams","raisedToFloor":false,
                     "resolved":{"training":{"kcal":2350,"protein":170,"carbs":260,"fat":70},
                                 "rest":{"kcal":2050,"protein":170,"carbs":190,"fat":68}}}}
                    """.utf8))
                }
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"status":"needs_profile","target":null}"#.utf8))
            case "/api/today":
                let status = derivedOnServer.withLock { $0 } ? "ready" : "needs_profile"
                let targetBlock = status == "ready"
                    ? #"{"id":"rev-step1","mode":"grams","raisedToFloor":false,"resolved":{"training":{"kcal":2350,"protein":170,"carbs":260,"fat":70},"rest":{"kcal":2050,"protein":170,"carbs":190,"fat":68}}}"#
                    : "null"
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"date":"2026-12-12","status":"\#(status)","target":\#(targetBlock),"meals":[]}"#.utf8))
            case "/api/social/profile":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data("""
                {"adultVerified":true,"hasProfile":true,"tribe":"sweet","socialOptedIn":true,
                 "profile":{"publicProfileId":"p-1","handle":"dasher","displayName":"Dasher","bio":"","tribe":"sweet","followerCount":0,"followingCount":0,"badges":[]},
                 "consents":{"weight_milestone":false,"avg_meal_cost":false,"active_streak":false},"badges":[]}
                """.utf8))
            case "/api/shopping/periods":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(#"{"periods":[]}"#.utf8))
            case "/api/nutrition/dynamic":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data("""
                {"version":"liquid-1.0.0","date":"2026-12-12","status":"off","mode":"balanced",
                 "baseline":{"kcal":2050,"protein":170,"carbs":190,"fat":68},"drivers":[]}
                """.utf8))
            default:
                return HTTPResponse(status: 404, body: Data())
            }
        }

        // Simulate iOS/macOS root presentation automatically surfacing onboarding when server returns needs_profile,
        // WITHOUT calling beginOnboarding() ahead of time.
        let model = CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider(), transport: transport)
        model.saveServer(url: baseURL.absoluteString, accountId: accountId)
        await model.refresh()

        #expect(model.needsOnboarding == true)
        #expect(model.shouldShowOnboarding == true)
        #expect(model.shouldPresentOnboarding == true)
        #expect(model.onboardingInProgress == false)

        // Step 1: submitOnboardingTargets flips snapshot.today.status -> "ready" and needsProfile -> false.
        let dto = TargetDeriveRequestDTO(
            requestId: "55555555-6666-4777-8888-999999999999",
            effectiveFrom: CalendarDay("2026-12-12")!,
            latestWeighInKg: 75,
            trainingWeekdays: [1, 3, 5],
            settings: .init(sex: .female, birthYear: 1995, heightCm: 168, weightKg: 75,
                            activityLevel: .moderate, goal: .maintain, goalRateBpWeek: 0)
        )
        _ = try await model.submitOnboardingTargets(dto)
        #expect(model.snapshot.today?.status == "ready")
        #expect(model.snapshot.needsProfile == false)
        #expect(model.onboardingInProgress == true)
        #expect(model.shouldShowOnboarding == true)
        #expect(model.shouldPresentOnboarding == true)

        // Even if scenePhase == .active triggers refresh() during Step 2/3, onboarding stays mounted.
        await model.refresh()
        #expect(model.shouldShowOnboarding == true)

        // Step 2: Tribe setup updates cached social profile while keeping onboarding mounted for Step 3.
        let api = try model.apiClient()
        let savedProfile = try await api.upsertSocialProfile(
            SocialProfileUpdateDTO(handle: "dasher", displayName: "Dasher", tribe: .sweet)
        )
        model.updateCachedSocialProfile(savedProfile)
        #expect(model.socialProfile?.handle == "dasher")
        #expect(model.shouldShowOnboarding == true)

        // Step 3: finishOnboarding clears onboardingInProgress and exits onboarding.
        await model.finishOnboarding()
        #expect(model.onboardingInProgress == false)
        #expect(model.shouldShowOnboarding == false)
        #expect(model.shouldPresentOnboarding == false)

        // Explicit Skip/Dismiss also clears onboardingInProgress.
        model.beginOnboarding()
        #expect(model.shouldShowOnboarding == true)
        model.dismissOnboarding()
        #expect(model.onboardingInProgress == false)
        #expect(model.onboardingDismissed == true)
        #expect(model.shouldShowOnboarding == false)
    }

    @Test("WARN #1: OnboardingBasicsDraft has no invented defaults and preserves exact values across unit toggles")
    func onboardingBasicsDraftNoDefaultsAndExactUnitToggles() {
        let refDate = CalendarDay("2026-12-12")!.start(in: .current)
        var draft = OnboardingBasicsDraft()

        // No prepopulated personal defaults.
        #expect(draft.birthDate == nil)
        #expect(draft.sex == nil)
        #expect(draft.heightFeet.isEmpty)
        #expect(draft.heightInches.isEmpty)
        #expect(draft.heightCmText.isEmpty)
        #expect(draft.weightLbText.isEmpty)
        #expect(draft.weightKgText.isEmpty)
        #expect(draft.activityLevel == nil)
        #expect(draft.goal == nil)
        #expect(draft.goalRateBpWeek == nil)
        #expect(draft.trainingWeekdays.isEmpty)
        #expect(draft.canContinue(referenceDate: refDate) == false)

        // Filling all fields except adult age keeps Continue disabled.
        draft.birthDate = CalendarDay("2012-01-01")!.start(in: .current)
        draft.sex = .male
        draft.heightFeet = "5"
        draft.heightInches = "10"
        draft.weightLbText = "165"
        draft.activityLevel = .moderate
        draft.goal = .loseFat
        #expect(draft.canContinue(referenceDate: refDate) == false)

        // Adult date + explicit goal rate enables Continue.
        draft.birthDate = CalendarDay("1994-05-10")!.start(in: .current)
        #expect(draft.canContinue(referenceDate: refDate) == false) // rate still unselected for loseFat
        draft.goalRateBpWeek = -50
        #expect(draft.canContinue(referenceDate: refDate) == true)

        // US -> Metric -> US toggle preserves exact entered US strings & exact kg/cm without rounding drift.
        let exactInitialCm = draft.computedHeightCm!
        let exactInitialKg = draft.computedWeightKg!
        #expect(abs(exactInitialCm - 177.8) < 0.0001)
        #expect(abs(exactInitialKg - (165.0 * 0.45359237)) < 0.0001)

        draft.setUseMetric(true)
        #expect(draft.heightCmText == "177.8")
        #expect(draft.weightKgText == "74.8")
        #expect(draft.computedHeightCm == exactInitialCm)
        #expect(draft.computedWeightKg == exactInitialKg)

        draft.setUseMetric(false)
        #expect(draft.heightFeet == "5")
        #expect(draft.heightInches == "10")
        #expect(draft.weightLbText == "165")
        #expect(draft.computedHeightCm == exactInitialCm)
        #expect(draft.computedWeightKg == exactInitialKg)

        // Editing metric fields makes the newly typed values authoritative, and Metric -> US -> Metric preserves them.
        draft.setUseMetric(true)
        draft.heightCmText = "173"
        draft.weightKgText = "75"
        #expect(draft.computedHeightCm == 173)
        #expect(draft.computedWeightKg == 75)

        draft.setUseMetric(false)
        #expect(draft.computedHeightCm == 173)
        #expect(draft.computedWeightKg == 75)
        draft.setUseMetric(true)
        #expect(draft.heightCmText == "173")
        #expect(draft.weightKgText == "75")
    }

    @Test("BLOCK #4: SocialFeedMutationHelper re-looks up postID after async removal/reorder without crashing")
    func socialFeedMutationHelperCrashSafeAfterReload() {
        let recipe = SocialRecipeSummary(title: "Oat Bowl", kcal: 380)
        let postA = SocialPost(id: "post-a", authorId: "auth-a", authorHandle: "alpha", tribe: .sweet,
                               caption: "A", mediaType: .photo, mediaUrl: "https://cdn.example.com/a.jpg",
                               likesCount: 4, isLiked: false)
        let postB = SocialPost(id: "post-b", authorId: "auth-b", authorHandle: "bravo", tribe: .salty,
                               caption: "B", mediaType: .photo, mediaUrl: "https://cdn.example.com/b.jpg",
                               recipe: recipe, likesCount: 10, savesCount: 2, isLiked: false, isSaved: false)
        var posts = [postA, postB]

        let likeSnap = SocialFeedMutationHelper.beginLikeToggle(posts: &posts, postID: "post-b")!
        let saveRes = SocialFeedMutationHelper.beginSaveRecipe(posts: &posts, postID: "post-b")
        guard case .started(let saveSnap) = saveRes else {
            Issue.record("Expected save to start")
            return
        }
        #expect(posts[1].isLiked == true)
        #expect(posts[1].likesCount == 11)
        #expect(posts[1].isSaved == true)
        #expect(posts[1].savesCount == 3)

        // Simulate feed reload removing post-b while request is in flight (shrinking array to 1 item).
        let replacement = SocialPost(id: "post-c", authorId: "auth-c", authorHandle: "charlie", tribe: .sweet,
                                     caption: "C", mediaType: .photo, mediaUrl: "https://cdn.example.com/c.jpg",
                                     likesCount: 99, savesCount: 55, isLiked: true, isSaved: true)
        posts = [replacement]

        // Must NOT crash with index-out-of-range or mutate post-c!
        SocialFeedMutationHelper.finishLikeToggle(posts: &posts, postID: "post-b", serverIsLiked: true)
        SocialFeedMutationHelper.rollbackLikeToggle(posts: &posts, postID: "post-b", snapshot: likeSnap)
        SocialFeedMutationHelper.finishSaveRecipe(posts: &posts, postID: "post-b", serverIsSaved: true)
        SocialFeedMutationHelper.rollbackSaveRecipe(posts: &posts, postID: "post-b", snapshot: saveSnap)
        #expect(posts == [replacement])

        // Reordered case: post-b moves from index 1 to index 0 -> rollback targets index 0 by ID.
        var reordered = [postB, postA]
        let likeSnap2 = SocialFeedMutationHelper.beginLikeToggle(posts: &reordered, postID: "post-b")!
        reordered = [postA, reordered[0]]
        SocialFeedMutationHelper.rollbackLikeToggle(posts: &reordered, postID: "post-b", snapshot: likeSnap2)
        #expect(reordered[1].isLiked == false)
        #expect(reordered[1].likesCount == 10)
        #expect(reordered[0].id == "post-a")
    }

    @Test("WARN #3: SocialMediaPreviewSizer bounds large photos to <= 768px and validates video/photo payloads before upload")
    func socialPreviewBoundsAndValidatesBeforeUpload() throws {
        // Build a synthetic 1600x1200 noisy image.
        let width = 1600
        let height = 1200
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        for i in stride(from: 0, to: pixels.count, by: 4) {
            pixels[i] = UInt8((i * 17) % 256)
            pixels[i + 1] = UInt8((i * 31) % 256)
            pixels[i + 2] = UInt8((i * 53) % 256)
            pixels[i + 3] = 255
        }
        let colorSpace = CGColorSpaceCreateDeviceRGB()
        let provider = try #require(CGDataProvider(data: Data(pixels) as CFData))
        let cgImage = try #require(CGImage(
            width: width,
            height: height,
            bitsPerComponent: 8,
            bitsPerPixel: 32,
            bytesPerRow: width * 4,
            space: colorSpace,
            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
            provider: provider,
            decode: nil,
            shouldInterpolate: false,
            intent: .defaultIntent
        ))

        let mutable = NSMutableData()
        let dest = try #require(CGImageDestinationCreateWithData(mutable, UTType.png.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(dest, cgImage, nil)
        #expect(CGImageDestinationFinalize(dest))
        let largePNG = mutable as Data

        let thumbJPEG = try #require(SocialMediaPreviewSizer.boundedPreviewJPEG(from: largePNG))
        let thumbSource = try #require(CGImageSourceCreateWithData(thumbJPEG as CFData, nil))
        let thumbImage = try #require(CGImageSourceCreateImageAtIndex(thumbSource, 0, nil))
        #expect(max(thumbImage.width, thumbImage.height) <= 768)
        #expect(thumbJPEG.base64EncodedString().count < 1_500_000)

        let photoFrames = try SocialMediaPreviewSizer.validatedPreviewFrames(
            kind: .photo,
            previewData: thumbJPEG,
            caption: "Protein waffles",
            tribe: .sweet,
            city: "LA",
            tags: ["sweet"],
            recipe: nil,
            mealCostCents: nil
        )
        #expect(photoFrames?.count == 1)
        #expect((photoFrames?.first?.count ?? Int.max) < 1_500_000)

        // Photo without previewData safely omits previewFramesBase64 so backend downloads image/*.
        let noFramePhoto = try SocialMediaPreviewSizer.validatedPreviewFrames(
            kind: .photo,
            previewData: nil,
            caption: "Protein waffles",
            tribe: .sweet,
            city: nil,
            tags: [],
            recipe: nil,
            mealCostCents: nil
        )
        #expect(noFramePhoto == nil)

        // Video without previewData fails before uploading video bytes.
        #expect(throws: SocialMediaPreviewError.missingVideoKeyframes) {
            _ = try SocialMediaPreviewSizer.validatedPreviewFrames(
                kind: .video,
                previewData: nil,
                caption: "Cooking clip",
                tribe: .salty,
                city: nil,
                tags: [],
                recipe: nil,
                mealCostCents: nil
            )
        }
    }

    @Test("WARN #6: Offline queue skips 409 conflicts on auto-drain, skips drain when sessionNeedsReauth, and serializes concurrent drains")
    @MainActor
    func offlineQueueSkipsConflictsSerializesAndPausesReauth() async throws {
        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let baseURL = URL(string: "https://jadas.example.com")!
        let accountId = "u-warn6"
        let secrets = InMemorySecretStore([.session: "sb=sess"], account: accountId, baseURL: baseURL)

        let shoppingPatchCalls = Mutex(0)
        let waterPostCalls = Mutex(0)
        let transport = StubTransport { req in
            switch req.url?.path {
            case let p? where p.contains("/lines/"):
                shoppingPatchCalls.withLock { $0 += 1 }
                return HTTPResponse(status: 409, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"error":"conflict","message":"Revision mismatch"}"#.utf8))
            case "/api/today/water":
                waterPostCalls.withLock { $0 += 1 }
                try await Task.sleep(for: .milliseconds(35))
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(#"{"ok":true}"#.utf8))
            case "/api/targets":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"status":"needs_profile","target":null}"#.utf8))
            case "/api/today":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"date":"2026-12-12","status":"needs_profile","target":null,"meals":[]}"#.utf8))
            case "/api/shopping/periods":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(#"{"periods":[]}"#.utf8))
            default:
                return HTTPResponse(status: 404, body: Data())
            }
        }

        let model = CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider(), transport: transport)
        model.saveServer(url: baseURL.absoluteString, accountId: accountId)

        // 1. Trigger a 409 conflict on shoppingCheck.
        let item = ShoppingItem(id: "line-9", periodId: "p-9", origin: .manual, name: "Eggs",
                                category: "protein", buyGrams: 500, checked: false, note: nil, revision: 1)
        await model.setChecked(item, true)
        #expect(shoppingPatchCalls.withLock { $0 } == 1)
        #expect(model.conflictMutations.count == 1)
        #expect(model.conflictMutations.first?.hasConflict == true)
        #expect(model.conflictMutations.first?.lastHTTPStatus == 409)

        // 2. Refresh runs drainQueue: the 409 item must be SKIPPED (still 1 PATCH call total), while water drains normally.
        await model.logWater(240)
        #expect(waterPostCalls.withLock { $0 } == 1)
        await model.refresh()
        #expect(shoppingPatchCalls.withLock { $0 } == 1)
        #expect(model.conflictMutations.count == 1)
        #expect(model.pendingCount == 1)

        // 3. Concurrent LocalStore.drain calls serialize without double-sending.
        let store = try #require(model.store)
        _ = try await store.enqueue(PendingMutation(kind: .water, payload: [
            "date": .string("2026-12-12"),
            "cups": .number(2),
            "requestId": .string("req-serial-1"),
        ]))
        let sendCounter = Mutex(0)
        try await withThrowingTaskGroup(of: DrainReport.self) { group in
            for _ in 0..<4 {
                group.addTask {
                    try await store.drain { _ in
                        sendCounter.withLock { $0 += 1 }
                        try? await Task.sleep(for: .milliseconds(30))
                        return .sent
                    }
                }
            }
            for try await _ in group {}
        }
        #expect(sendCounter.withLock { $0 } == 1)

        // 4. When sessionNeedsReauth == true, refresh() skips draining pending mutations until reauth.
        model.noteAPIError(.http(status: 401, code: "unauthorized", message: "Expired"))
        #expect(model.sessionNeedsReauth == true)
        _ = try await store.enqueue(PendingMutation(kind: .water, payload: [
            "date": .string("2026-12-12"),
            "cups": .number(3),
            "requestId": .string("req-paused-1"),
        ]))
        let callsBeforeRefresh = waterPostCalls.withLock { $0 }
        await model.refresh()
        #expect(waterPostCalls.withLock { $0 } == callsBeforeRefresh)
    }

    @Test("WARN #7: mcp_http 401 sets mcpStatus = .failed without setting sessionNeedsReauth = true")
    @MainActor
    func mcp401SetsFailedMCPStatusWithoutSessionReauth() async throws {
        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let baseURL = URL(string: "https://jadas.example.com")!
        let accountId = "u-mcp401"
        let secrets = InMemorySecretStore([.session: "sb=sess", .mcp: "bad-mcp"], account: accountId, baseURL: baseURL)

        let transport = StubTransport { req in
            switch req.url?.path {
            case "/api/targets":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"status":"needs_profile","target":null}"#.utf8))
            case "/api/today":
                // Force fallback to /api/mcp which rejects the MCP PAT with 401.
                return HTTPResponse(status: 404, body: Data())
            case "/api/mcp":
                return HTTPResponse(status: 401, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"error":"unauthorized"}"#.utf8))
            case "/api/shopping/periods":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(#"{"periods":[]}"#.utf8))
            default:
                return HTTPResponse(status: 404, body: Data())
            }
        }

        let model = CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider(), transport: transport)
        model.saveServer(url: baseURL.absoluteString, accountId: accountId)
        await model.refresh()

        #expect(model.mcpStatus == .failed("Coach & MCP connection expired. Tap Reconnect Tokens."))
        #expect(model.sessionNeedsReauth == false)

        // Direct noteAPIError with .http(401, "mcp_http", ...) also preserves sessionNeedsReauth == false.
        let model2 = CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider(), transport: transport)
        model2.noteAPIError(.http(status: 401, code: "mcp_http", message: "MCP token rejected"))
        #expect(model2.mcpStatus == .failed("Coach & MCP connection expired. Tap Reconnect Tokens."))
        #expect(model2.sessionNeedsReauth == false)

        // General session 401 still flips sessionNeedsReauth = true.
        model2.noteAPIError(.http(status: 401, code: "unauthorized", message: "Session expired"))
        #expect(model2.sessionNeedsReauth == true)
    }

    @Test("WARN #8: Concurrent HTTP responses across MealAPIClient instances serialize cookie refresh without overwriting chunks")
    func concurrentCookieRefreshPreservesAllRefreshedChunks() async throws {
        let baseURL = URL(string: "https://jadas.example.com")!
        let userId = "11111111-2222-4333-8444-555555555555"
        let newJSON = #"{"access_token":"concurrent.jwt.sig","user":{"id":"\#(userId)"}}"#
        let newCookie = "base64-" + Self.base64URL(newJSON)
        let mid = newCookie.index(newCookie.startIndex, offsetBy: newCookie.count / 2)
        let part0 = String(newCookie[..<mid])
        let part1 = String(newCookie[mid...])

        let delayedSecrets = DelayedSecretStore(
            [.session: "theme=light; sb-proj-auth-token.0=stale0; sb-proj-auth-token.1=stale1"],
            account: userId,
            baseURL: baseURL,
            delaySeconds: 0.03
        )

        let transport = StubTransport { req in
            switch req.url?.path {
            case "/api/targets":
                return HTTPResponse(
                    status: 200,
                    headers: ["Content-Type": "application/json"],
                    cookies: [
                        HTTPCookiePair(name: "sb-proj-auth-token.0", value: part0),
                        HTTPCookiePair(name: "sb-proj-auth-token.1", value: part1),
                    ],
                    body: Data(#"{"status":"needs_profile","target":null}"#.utf8)
                )
            case "/api/shopping/periods":
                return HTTPResponse(
                    status: 200,
                    headers: ["Content-Type": "application/json"],
                    cookies: [HTTPCookiePair(name: "jadas_edge", value: "sticky2")],
                    body: Data(#"{"periods":[]}"#.utf8)
                )
            case "/api/social/circles":
                return HTTPResponse(
                    status: 200,
                    headers: ["Content-Type": "application/json"],
                    cookies: [HTTPCookiePair(name: "sb-aux-token", value: "aux3")],
                    body: Data(#"{"circles":[]}"#.utf8)
                )
            default:
                return HTTPResponse(status: 404, body: Data())
            }
        }

        let coordinator = CookieRefreshCoordinator()
        let config = MealServerConfig(baseURL: baseURL, accountId: userId)
        let clientA = MealAPIClient(config: config, transport: transport, secrets: delayedSecrets, cookieCoordinator: coordinator)
        let clientB = MealAPIClient(config: config, transport: transport, secrets: delayedSecrets, cookieCoordinator: coordinator)
        let clientC = MealAPIClient(config: config, transport: transport, secrets: delayedSecrets, cookieCoordinator: coordinator)

        try await withThrowingTaskGroup(of: Void.self) { group in
            group.addTask { _ = try await clientA.targets(on: CalendarDay("2026-12-12")!) }
            group.addTask { _ = try await clientB.shoppingPeriods(from: CalendarDay("2026-12-12")!, to: CalendarDay("2026-12-12")!) }
            group.addTask { _ = try await clientC.fetchSocialCircles() }
            try await group.waitForAll()
        }

        let persisted = try #require(try delayedSecrets.read(.session, baseURL: baseURL, account: userId))
        #expect(persisted.contains("theme=light"))
        #expect(persisted.contains("sb-proj-auth-token.0=\(part0)"))
        #expect(persisted.contains("sb-proj-auth-token.1=\(part1)"))
        #expect(persisted.contains("jadas_edge=sticky2"))
        #expect(persisted.contains("sb-aux-token=aux3"))
        #expect(!persisted.contains("stale0"))
        #expect(!persisted.contains("stale1"))
    }
}
