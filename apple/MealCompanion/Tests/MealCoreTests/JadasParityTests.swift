import CoreGraphics
import Foundation
import ImageIO
import Synchronization
import Testing
import UniformTypeIdentifiers
@testable import HarvestUI
@testable import HealthKitBridge
@testable import MealAPI
@testable import MealCore
@testable import MealPersistence

@Suite("JADOS Rebrand, Bug Fixes, Onboarding & Social Parity")
struct JadasParityTests {
    static let baseURL = URL(string: "https://jadas.example.com")!
    private final class DelayedSecretStore: SecretStore, Sendable {
        private let inner: InMemorySecretStore
        init(_ initial: [SecretKind: String], account: String, baseURL: URL) {
            inner = InMemorySecretStore(initial, account: account, baseURL: baseURL)
        }
        private func wait() { Thread.sleep(forTimeInterval: 0.03) }
        func read(_ k: SecretKind, account: String) throws -> String? { wait(); return try inner.read(k, account: account) }
        func write(_ v: String, kind k: SecretKind, account: String) throws { wait(); try inner.write(v, kind: k, account: account) }
        func delete(_ k: SecretKind, account: String) throws { try inner.delete(k, account: account) }
    }
    static func makeLargePNG(_ w: Int = 1600, _ h: Int = 1200) throws -> Data {
        var px = [UInt8](repeating: 255, count: w * h * 4)
        for i in stride(from: 0, to: px.count, by: 4) {
            px[i] = UInt8((i * 17) % 256); px[i + 1] = UInt8((i * 31) % 256); px[i + 2] = UInt8((i * 53) % 256)
        }
        let provider = try #require(CGDataProvider(data: Data(px) as CFData))
        let cg = try #require(CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: w * 4,
                                      space: CGColorSpaceCreateDeviceRGB(),
                                      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
                                      provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent))
        let out = NSMutableData()
        let dest = try #require(CGImageDestinationCreateWithData(out, UTType.png.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(dest, cg, nil); #expect(CGImageDestinationFinalize(dest)); return out as Data
    }
    static func profileJSON(_ id: String, _ handle: String, _ name: String, _ tribe: String, bio: String = "",
                            city: String? = nil, f: Int = 0, g: Int = 0) -> String {
        let c = city.map { #","city":"\#($0)""# } ?? ""
        return #"{"adultVerified":true,"hasProfile":true,"tribe":"\#(tribe)","socialOptedIn":true,"#
            + #""profile":{"publicProfileId":"\#(id)","handle":"\#(handle)","displayName":"\#(name)","bio":"\#(bio)","#
            + #""tribe":"\#(tribe)"\#(c),"followerCount":\#(f),"followingCount":\#(g),"badges":[]},"#
            + #""consents":{"weight_milestone":false,"avg_meal_cost":false,"active_streak":false},"badges":[]}"#
    }
    static func deriveDTO(_ id: String, birthYear: Int, weekdays: [Int],
                          goal: ProfileGoal = .loseFat, rate: Int = -50) -> TargetDeriveRequestDTO {
        .init(requestId: id, effectiveFrom: TestKit.day("2026-12-12"), latestWeighInKg: 75, trainingWeekdays: weekdays,
              settings: .init(sex: .female, birthYear: birthYear, heightCm: 168, weightKg: 75,
                              bodyFatPct: nil, activityLevel: .moderate, goal: goal, goalRateBpWeek: rate))
    }

    @Test("Set-Cookie on account-scoped request persists merged Supabase cookies into SecretStore")
    func cookieRefreshPersistence() async throws {
        let id = "11111111-2222-4333-8444-555555555555"
        let (p0, p1) = TestKit.splitHalf(TestKit.sessionCookieValue(userId: id, token: "new.jwt.sig"))
        let stale = "sb-proj-auth-token.0=stale0; sb-proj-auth-token.1=stale1; sb-proj-auth-token.2=stale2; theme=light"
        let secrets = InMemorySecretStore([.session: stale], account: id, baseURL: Self.baseURL), refreshed = Mutex<String?>(nil)
        let transport = StubTransport { _ in TestKit.json(TestKit.needsProfileJSON, cookies: [
            .init(name: "sb-proj-auth-token.0", value: p0), .init(name: "sb-proj-auth-token.1", value: p1),
        ]) }
        let client = TestKit.makeClient(baseURL: Self.baseURL, accountId: id, secrets: secrets, transport: transport,
                                        onCookiesRefreshed: { u in refreshed.withLock { $0 = u } })
        _ = try await client.targets(on: TestKit.day("2026-12-12"))
        let persisted = try #require(try secrets.read(.session, baseURL: Self.baseURL, account: id))
        #expect(persisted == "theme=light; sb-proj-auth-token.0=\(p0); sb-proj-auth-token.1=\(p1)")
        #expect(!persisted.contains("stale2") && refreshed.withLock { $0 } == persisted)
        let wrong = TestKit.sessionCookieValue(userId: "99999999-8888-4777-8666-555555555555", token: "other")
        #expect(SupabaseSessionCookieParser.mergeSessionCookies(
            existingHeader: persisted, responseCookies: [.init(name: "sb-proj-auth-token", value: wrong)],
            responseHeaders: [:], url: Self.baseURL, expectedAccountId: id) == nil)
    }
    @Test("Direct session GET /api/today?date= and POST /api/today/water work without MCP PAT and respect selectedDate")
    @MainActor func directSessionTodayAndWaterRespectsSelectedDate() async throws {
        let tgt = TestKit.targetsObj(id: "t1", train: (2300, 175, 240, 70), rest: (1950, 175, 170, 65))
        let transport = StubTransport { req in
            switch req.url?.path {
            case "/api/targets": TestKit.json(#"{"status":"ready","target":\#(tgt)}"#)
            case "/api/today": TestKit.json(TestKit.todayJSON(date: TestKit.queryMap(of: req.url!)["date"] ?? "", status: "ready",
                                                              target: tgt, waterCups: 3, zone: "America/Los_Angeles"))
            case "/api/today/water": TestKit.ok
            case "/api/shopping/periods": TestKit.emptyPeriods
            case "/api/nutrition/dynamic": TestKit.json(TestKit.dynamicJSON(status: "off", date: "2026-12-10",
                                                                           baseline: (1950, 175, 170, 65)))
            default: TestKit.notFound()
            }
        }
        let (day, rig) = (TestKit.day("2026-12-10"), TestRig(
            baseURL: Self.baseURL, accountId: "22222222-3333-4444-8555-666666666666",
            cookie: "sb-app-auth-token=sess", transport: transport))
        #expect(Endpoints.today(date: "2026-12-10") == "/api/today?date=2026-12-10" && Endpoints.todayWater == "/api/today/water")
        rig.model.selectedDay = day; await rig.model.refresh()
        #expect(rig.model.errorText == nil && rig.model.notice == nil && rig.model.waterMl == 720)
        #expect(rig.model.snapshot.today?.date == day && rig.model.snapshot.day?.date == day)
        #expect(TestKit.queryMap(of: try #require(transport.requests.first { $0.url?.path == "/api/today" }).url!)["date"] == "2026-12-10")
        await rig.model.logWater(240); let w = try TestKit.firstBody(transport.requests, "/api/today/water")
        #expect(rig.model.pendingCount == 0 && w["date"]?.stringValue == "2026-12-10" && w["cups"]?.intValue == 4)
        #expect(w["requestId"]?.stringValue?.isEmpty == false)
    }
    @Test("Session Today & Water fall back to MCP when /api/today* returns 404")
    func sessionTodayAndWaterFallBackToMCPOn404() async throws {
        let transport = StubTransport { req in
            guard req.url?.path == "/api/mcp" else { return TestKit.notFound() }
            return try TestKit.handleMCP(req) { tool, id in
                tool == "get_today" ? TestKit.mcpReply(id: id, result: TestKit.todayJSON(date: "2026-12-11", waterCups: 2))
                    : tool == "log_water" ? TestKit.mcpReply(id: id, result: #"{"status":"applied"}"#) : nil
            }
        }
        let client = TestKit.makeClient(baseURL: Self.baseURL,
                                        secrets: InMemorySecretStore([.session: "sb=sess", .mcp: "mcp-tok"],
                                                                     account: "u1", baseURL: Self.baseURL), transport: transport)
        let day = TestKit.day("2026-12-11"), plan = try await client.today(on: day)
        #expect(plan.date == day && plan.waterMl == 480)
        try await client.logWater(cups: 3, on: day, requestId: "req-water-1")
        #expect(transport.requests.filter { $0.url?.path == "/api/mcp" }.count >= 4)
    }
    @Test("ManualWorkoutCreateDTO and queued workout payload preserve stable requestId across retries")
    @MainActor func manualWorkoutIdempotencyRequestId() async throws {
        let attempt = Mutex(0)
        let transport = StubTransport { req in
            guard req.url?.path == "/api/health/workouts" else { return TestKit.notFound() }
            return attempt.withLock { $0 += 1; return $0 } == 1
                ? TestKit.json(#"{"error":"unavailable","message":"Temporary outage"}"#, status: 503)
                : TestKit.json(TestKit.okJSON, status: 201)
        }
        let reqId = "33333333-4444-4555-8666-777777777777", rig = TestRig(baseURL: Self.baseURL, accountId: "u-workout",
                                                                          transport: transport)
        await rig.model.logWorkout(modality: .hiit, minutes: 30, kcal: 310, requestId: reqId); #expect(rig.model.pendingCount == 1)
        await rig.model.retryQueuedMutations(); let reqs = transport.requests.filter { $0.url?.path == "/api/health/workouts" }
        #expect(rig.model.pendingCount == 0 && reqs.count == 2)
        #expect(try TestKit.jsonBody(of: reqs[0])["requestId"]?.stringValue == reqId)
        #expect(try TestKit.jsonBody(of: reqs[1])["requestId"]?.stringValue == reqId)
    }
    @Test("completeSignIn tracks mcpStatus and healthTokenStatus independently and reconnectTokens recovers")
    @MainActor func tokenProvisioningStatusAndReconnect() async {
        let failMCP = Mutex(true)
        let rig = TestRig(transport: StubTransport { req in
            switch req.url?.path {
            case "/api/health/tokens": TestKit.json(#"{"token":"hk_tok_1"}"#)
            case "/api/connectors/tokens":
                failMCP.withLock({ $0 }) ? TestKit.json(#"{"error":"mcp_down","message":"PAT service warming up"}"#, status: 503)
                    : TestKit.json(#"{"raw":"mcp_tok_2"}"#, status: 201)
            case "/api/targets": TestKit.needsProfile
            case "/api/today": TestKit.json(TestKit.todayJSON(date: "2026-12-12"))
            case "/api/shopping/periods": TestKit.emptyPeriods
            default: TestKit.notFound()
            }
        })
        await rig.model.completeSignIn(serverURL: Self.baseURL, accountId: "u-tokens", cookieHeader: "sb=sess")
        #expect(rig.model.healthTokenStatus == .ready && rig.model.mcpStatus == .failed("PAT service warming up"))
        failMCP.withLock { $0 = false }; await rig.model.reconnectTokens()
        #expect(rig.model.healthTokenStatus == .ready && rig.model.mcpStatus == .ready && rig.model.hasSecret(.mcp))
    }
    @Test("Offline queue preserves mutations on 401 (sessionNeedsReauth) and 409 (conflict metadata)")
    @MainActor func offlineQueueRetains401And409() async {
        let mode = Mutex(401)
        let rig = TestRig(baseURL: Self.baseURL, accountId: "u-queue", cookie: "sb=expired", transport: StubTransport { req in
            switch (req.url?.path, mode.withLock { $0 }) {
            case ("/api/today/water", 401): TestKit.json(#"{"error":"unauthorized","message":"Session expired"}"#, status: 401)
            case (let p?, 409) where p.contains("/lines/"):
                TestKit.json(#"{"error":"conflict","message":"Line updated on another device"}"#, status: 409)
            default: TestKit.ok
            }
        })
        await rig.model.logWater(240)
        #expect(rig.model.sessionNeedsReauth && rig.model.queuePausedForAuth && rig.model.pendingCount == 1)
        mode.withLock { $0 = 409 }
        await rig.model.setChecked(.init(id: "line-1", periodId: "p-1", origin: .manual, name: "Oats", category: "pantry",
                                         buyGrams: 500, checked: false, note: nil, revision: 1), true)
        await rig.model.retryQueuedMutations()
        #expect(rig.model.pendingCount == 1 && rig.model.conflictMutations.count == 1)
        #expect(rig.model.conflictMutations.first?.lastHTTPStatus == 409)
        #expect(rig.model.conflictMutations.first?.conflictDetail == "Line updated on another device")
        await rig.model.discardConflict(id: rig.model.conflictMutations[0].id)
        #expect(rig.model.conflictMutations.isEmpty && rig.model.pendingCount == 0)
    }
    @Test("AG-UI decodes ACTIVITY_SNAPSHOT cards, requires RUN_FINISHED/RUN_ERROR, and surfaces real HTTP error")
    @MainActor func aguiActivitySnapshotAndRealErrors() async throws {
        let secrets = InMemorySecretStore([.session: "sb=sess"], account: "u-coach", baseURL: Self.baseURL)
        let cards = #"{"cards":[{"wish":"Chicken & Rice","slot":"meal-1","fitsTarget":true,"#
            + #""totals":{"kcal":620,"protein":50,"carbs":72,"fat":14},"#
            + #""items":[{"name":"Chicken breast","foodRefId":"f1","grams":180,"verdict":"allowed"}]},"#
            + #"{"kind":"quick_replies","id":"qr-1","options":["Swap for salmon","Add avocado"]}]}"#
        let rig = TestRig(baseURL: Self.baseURL, accountId: "u-coach", secrets: secrets, transport: TestKit.sseTransport { i in [
            #"data: {"type":"RUN_STARTED","threadId":"\#(i.threadId)","runId":"\#(i.runId)"}"#,
            #"data: {"type":"ACTIVITY_SNAPSHOT","messageId":"msg-42:cards","activityType":"COACH_CARDS","#
                + #""replace":true,"content":\#(cards)}"#,
            #"data: {"type":"TEXT_MESSAGE_START","messageId":"msg-42","role":"assistant"}"#,
            #"data: {"type":"TEXT_MESSAGE_CONTENT","messageId":"msg-42","delta":"Here is your meal."}"#,
            #"data: {"type":"TEXT_MESSAGE_END","messageId":"msg-42"}"#,
            #"data: {"type":"RUN_FINISHED","threadId":"\#(i.threadId)","runId":"\#(i.runId)"}"#,
        ] })
        await rig.model.sendCoach("Make lunch")
        let line = try #require(rig.model.coachLines.last { $0.role == "assistant" })
        #expect(rig.model.errorText == nil && line.text == "Here is your meal." && line.cards.count == 2)
        #expect(line.cards[0].title == "Chicken & Rice" && line.cards[0].badge == "Fits target")
        #expect(line.cards[0].items.first?.label == "Chicken breast" && line.cards[1].quickReplies == ["Swap for salmon", "Add avocado"])
        let msg = [RunAgentInput.Message(role: "user", content: "Hi")]
        let cut = TestKit.sseTransport { i in [
            #"data: {"type":"RUN_STARTED","threadId":"\#(i.threadId)","runId":"\#(i.runId)"}"#,
            #"data: {"type":"TEXT_MESSAGE_START","messageId":"m2","role":"assistant"}"#,
            #"data: {"type":"TEXT_MESSAGE_CONTENT","messageId":"m2","delta":"Cut off"}"#,
        ] }
        let stream = try await TestKit.makeClient(baseURL: Self.baseURL, accountId: "u-coach", secrets: secrets, transport: cut)
            .runAgent(.init(threadId: "t1", messages: msg))
        await #expect(throws: MealAPIError.self) { for try await _ in stream {} }
        let e429 = TestKit.sseTransport(status: 429, contentType: "application/json") { _ in
            [#"{"error":"rate_limited","message":"Daily coach limit reached; try again in 5 min."}"#]
        }
        do {
            _ = try await TestKit.makeClient(baseURL: Self.baseURL, accountId: "u-coach", secrets: secrets, transport: e429)
                .runAgent(.init(threadId: "t1", messages: msg)); Issue.record("Expected HTTP 429")
        } catch MealAPIError.http(let status, let code, let message) {
            #expect(status == 429 && code == "rate_limited" && message == "Daily coach limit reached; try again in 5 min.")
        }
    }
    @Test("TargetDeriveRequestDTO encodes exact deriveSchema fields with explicit nulls and posts to /api/targets")
    @MainActor func onboardingDeriveTargetDTOAndSubmit() async throws {
        let dto = Self.deriveDTO("44444444-5555-4666-8777-888888888888", birthYear: 1997, weekdays: [5, 1, 3, 1])
        let enc = try JSONValue.from(dto, encoder: MealAPIClient.encoder)
        #expect(enc["operation"]?.stringValue == "derive" && enc["source"]?.stringValue == "derived")
        #expect(enc["effectiveFrom"]?.stringValue == "2026-12-12")
        #expect(enc["trainingWeekdays"]?.arrayValue?.compactMap(\.intValue) == [1, 3, 5])
        for k in ["bodyFatPct", "trainingKcal", "restKcal", "proteinG"] { #expect(enc["settings"]?[k]?.isNull == true) }
        let rig = TestRig(baseURL: Self.baseURL, accountId: "u-onboard", transport: TestKit.routes([
            "/api/targets": TestKit.json(TestKit.targetsObj(id: "rev-1", train: (2350, 170, 260, 70), rest: (2050, 170, 190, 68))),
        ]))
        rig.model.beginOnboarding(); let derived = try await rig.model.submitOnboardingTargets(dto)
        #expect(derived.resolved.training.kcal == 2350 && rig.model.snapshot.targets?.id == "rev-1")
        #expect(!rig.model.snapshot.needsProfile && rig.model.shouldPresentOnboarding)
        let day = TestKit.day("2026-12-12")
        #expect(AgeGate.isAdult(birthDay: TestKit.day("2008-12-12"), on: day))
        #expect(!AgeGate.isAdult(birthDay: TestKit.day("2008-12-13"), on: day))
    }
    @Test("Social DTOs decode cleanly, signed PUT omits session cookies, and 422 jadas_quality_gate maps to rephrase copy")
    func socialDTOsUploadAndQualityGate() async throws {
        let badge = #"{"metric":"active_streak","label":"Active streak","displayValue":"14d","windowLabel":"30d","asOf":"2026-12-12"}"#
        let author = #"{"publicProfileId":"auth-1","handle":"sweetchef","displayName":"Sweet Chef","bio":"Macro waffles","#
            + #""tribe":"sweet","city":"LA","followerCount":42,"followingCount":8,"isFollowing":true,"badges":[\#(badge)]}"#
        let feedJSON = #"{"items":[{"id":"post-1","author":\#(author),"kind":"video","caption":"Protein banana pancakes","#
            + #""mediaUrl":"https://cdn.example.com/pancake.mp4","posterUrl":"https://cdn.example.com/pancake.jpg","#
            + #""mimeType":"video/mp4","durationSec":18,"tribe":"sweet","city":"LA","tags":["breakfast","sweet"],"#
            + #""recipePayload":{"title":"Protein Pancakes","kcal":410,"proteinG":36,"ingredients":[{"name":"Oats","grams":50}]},"#
            + #""mealCostCents":425,"spectrumScore":0.91,"likeCount":19,"commentCount":3,"saveCount":7,"#
            + #""viewerLiked":true,"viewerSaved":false,"createdAt":"2026-12-12T10:00:00Z"}],"nextCursor":"cur-2","totalEligible":1}"#
        let peer = #"{"publicProfileId":"auth-1","handle":"sweetchef","displayName":"Sweet Chef","tribe":"sweet""#
        let comments = #"{"items":[{"id":"c1","postId":"post-1","author":\#(peer)},"body":"Looks delicious!","#
            + #""spectrumScore":0.95,"createdAt":"2026-12-12T11:00:00Z"}]}"#
        let dms = #"{"conversations":[{"conversationId":"conv-1","peer":\#(peer),"followerCount":1,"followingCount":1,"badges":[]},"#
            + #""lastMessage":{"id":"m1","conversationId":"conv-1","senderProfileId":"auth-1","senderHandle":"sweetchef","#
            + #""body":"Hey!","createdAt":"2026-12-12T11:05:00Z"},"updatedAt":"2026-12-12T11:05:00Z"}]}"#
        let map: [String: HTTPResponse] = [
            "/api/social/feed": TestKit.json(feedJSON),
            "/api/social/media/upload-url": TestKit.json(
                #"{"bucket":"social-media","path":"p1/1.jpg","signedUrl":"https://storage.example.com/upload/1?sig=xyz","token":"tok"}"#),
            "/api/social/posts": TestKit.json(#"{"error":"jadas_quality_gate","message":"Blocked"}"#, status: 422),
            "/api/social/profile": TestKit.json(Self.profileJSON("p1", "sweetchef", "Sweet Chef", "salty",
                                                                 bio: "Savory bowls", city: "LA", f: 10, g: 4)),
            "/api/social/posts/post-1/interact": TestKit.json(#"{"ok":true,"action":"save_recipe","saved":true}"#),
            "/api/social/posts/post-1/comments": TestKit.json(comments), "/api/social/messages": TestKit.json(dms),
            "/api/social/circles": TestKit.json(
                #"{"circle":{"id":"circ-1","slug":"sugar","name":"Sugar Tribe","tribe":"sweet","memberCount":12,"joined":true}}"#),
        ]
        let transport = StubTransport { req in
            req.url?.host == "storage.example.com" ? TestKit.json("") : (req.url.flatMap { map[$0.path] } ?? TestKit.notFound())
        }
        let client = TestKit.makeClient(baseURL: Self.baseURL, accountId: "u-social",
                                        secrets: InMemorySecretStore([.session: "sb=sess"], account: "u-social", baseURL: Self.baseURL),
                                        transport: transport)
        let feed = try await client.fetchSocialFeed(filter: .circles, circle: "sugar", city: "LA")
        let post = try #require(feed.posts.first)
        #expect(feed.nextCursor == "cur-2" && post.tribe == .sweet && post.authorHandle == "sweetchef" && post.mediaType == .video)
        #expect(post.thumbnailUrl == "https://cdn.example.com/pancake.jpg" && post.recipe?.ingredients.first?.name == "Oats")
        #expect(post.formattedCost == "$4.25" && post.flexChips.first?.formattedBadge == "Active streak · 14d" && post.isLiked)
        let q = TestKit.queryMap(of: try #require(transport.requests.first { $0.url?.path == "/api/social/feed" }).url!)
        #expect(q["filter"] == "for_you" && q["circle"] == "sugar" && q["city"] == "LA")
        let profile = try await client.fetchSocialProfile()
        #expect(profile.tribe == .salty && profile.isAdult)
        #expect(profile.flexChips == .init(showWeightMilestone: false, showMealCost: false, showStreak: false))
        let saved = try await client.upsertSocialProfile(
            .init(handle: "Sweet_Chef!", displayName: "Sweet Chef", bio: "Macro bowls", tribe: .salty, city: "LA"))
        let profilePut = try #require(transport.requests.last { $0.url?.path == "/api/social/profile" && $0.httpMethod == "PUT" })
        let putBody = try TestKit.jsonBody(of: profilePut)
        #expect(saved.handle == "sweetchef" && putBody["handle"]?.stringValue == "sweet_chef_")
        #expect(putBody["consents"]?["weight_milestone"]?.boolValue == false)
        #expect(try await client.interactSocialPost(postId: "post-1", request: .init(action: .saveRecipe)).isSaved == true)
        #expect(try await client.fetchSocialComments(postId: "post-1").first?.authorHandle == "sweetchef")
        let dm = try await client.fetchSocialMessages().conversations.first
        #expect(dm?.conversationId == "conv-1" && dm?.lastMessage == "Hey!")
        #expect(try await client.circleAction(.init(circleId: "circ-1", join: true)).isMember)
        let sign = try await client.requestSocialUploadURL(.init(mimeType: "image/jpeg", byteLength: 4))
        try await client.uploadBinaryToSignedURL(data: Data([1, 2, 3, 4]), uploadURL: URL(string: sign.signedUrl)!,
                                                 contentType: "image/jpeg")
        let putReq = try #require(transport.requests.first { $0.url?.host == "storage.example.com" })
        #expect(sign.path == "p1/1.jpg" && putReq.httpMethod == "PUT")
        #expect(putReq.value(forHTTPHeaderField: "Cookie") == nil && putReq.value(forHTTPHeaderField: "x-smc-account") == nil)
        do {
            _ = try await client.createSocialPost(.init(kind: .photo, caption: "bad text", mediaPath: sign.path,
                                                        mimeType: "image/jpeg", previewFramesBase64: ["ZmFrZQ=="], tribe: .sweet))
            Issue.record("Expected jadasQualityGate error")
        } catch let e as MealAPIError {
            #expect(e.isJadasQualityGate
                    && e.description == "Sorry, this message does not meet JADOS standards. Try rephrasing your message.")
        }
    }
    @Test("BLOCK #2: Onboarding stays mounted across Step 1 -> Step 2 -> Step 3 until finishOnboarding or dismissOnboarding")
    @MainActor func onboardingStaysMountedAcrossAllThreeSteps() async throws {
        let derived = Mutex(false)
        let tgt = TestKit.targetsObj(id: "rev-step1", train: (2350, 170, 260, 70), rest: (2050, 170, 190, 68))
        let rig = TestRig(baseURL: Self.baseURL, accountId: "u-onboard-3step", transport: StubTransport { req in
            switch req.url?.path {
            case "/api/targets":
                if req.httpMethod == "POST" { derived.withLock { $0 = true }; return TestKit.json(tgt) }
                return derived.withLock({ $0 }) ? TestKit.json(#"{"status":"ready","target":\#(tgt)}"#) : TestKit.needsProfile
            case "/api/today":
                let ok = derived.withLock { $0 }
                return TestKit.json(TestKit.todayJSON(date: "2026-12-12", status: ok ? "ready" : "needs_profile",
                                                      target: ok ? tgt : "null"))
            case "/api/social/profile": return TestKit.json(Self.profileJSON("p-1", "dasher", "Dasher", "sweet"))
            case "/api/shopping/periods": return TestKit.emptyPeriods
            case "/api/nutrition/dynamic": return TestKit.json(TestKit.dynamicJSON(status: "off", baseline: (2050, 170, 190, 68)))
            default: return TestKit.notFound()
            }
        })
        await rig.model.refresh()
        #expect(rig.model.needsOnboarding && rig.model.shouldShowOnboarding && rig.model.shouldPresentOnboarding)
        #expect(!rig.model.onboardingInProgress)
        _ = try await rig.model.submitOnboardingTargets(
            Self.deriveDTO("55555555-6666-4777-8888-999999999999", birthYear: 1995, weekdays: [1, 3, 5], goal: .maintain, rate: 0))
        #expect(rig.model.snapshot.today?.status == "ready" && !rig.model.snapshot.needsProfile)
        #expect(rig.model.onboardingInProgress && rig.model.shouldShowOnboarding && rig.model.shouldPresentOnboarding)
        await rig.model.refresh(); #expect(rig.model.shouldShowOnboarding)
        rig.model.updateCachedSocialProfile(try await rig.model.apiClient().upsertSocialProfile(
            .init(handle: "dasher", displayName: "Dasher", tribe: .sweet)))
        #expect(rig.model.socialProfile?.handle == "dasher" && rig.model.shouldShowOnboarding)
        await rig.model.finishOnboarding()
        #expect(!rig.model.onboardingInProgress && !rig.model.shouldShowOnboarding && !rig.model.shouldPresentOnboarding)
        rig.model.beginOnboarding(); #expect(rig.model.shouldShowOnboarding); rig.model.dismissOnboarding()
        #expect(!rig.model.onboardingInProgress && rig.model.onboardingDismissed && !rig.model.shouldShowOnboarding)
    }
    @Test("WARN #1: OnboardingBasicsDraft has no invented defaults and preserves exact values across unit toggles")
    func onboardingBasicsDraftNoDefaultsAndExactUnitToggles() {
        let ref = TestKit.day("2026-12-12").start(in: .current)
        var d = OnboardingBasicsDraft()
        #expect(d.birthDate == nil && d.sex == nil && d.activityLevel == nil && d.goal == nil && d.goalRateBpWeek == nil)
        #expect(d.trainingWeekdays.isEmpty && !d.canContinue(referenceDate: ref))
        #expect([d.heightFeet, d.heightInches, d.heightCmText, d.weightLbText, d.weightKgText].allSatisfy { $0.isEmpty })
        d.birthDate = TestKit.day("2012-01-01").start(in: .current); d.sex = .male; d.heightFeet = "5"
        d.heightInches = "10"; d.weightLbText = "165"; d.activityLevel = .moderate; d.goal = .loseFat
        #expect(!d.canContinue(referenceDate: ref)); d.birthDate = TestKit.day("1994-05-10").start(in: .current)
        #expect(!d.canContinue(referenceDate: ref)); d.goalRateBpWeek = -50; #expect(d.canContinue(referenceDate: ref))
        let (cm, kg) = (d.computedHeightCm!, d.computedWeightKg!)
        #expect(abs(cm - 177.8) < 0.0001 && abs(kg - (165.0 * 0.45359237)) < 0.0001); d.setUseMetric(true)
        #expect(d.heightCmText == "177.8" && d.weightKgText == "74.8" && d.computedHeightCm == cm && d.computedWeightKg == kg)
        d.setUseMetric(false); #expect(d.heightFeet == "5" && d.heightInches == "10" && d.weightLbText == "165")
        #expect(d.computedHeightCm == cm && d.computedWeightKg == kg)
        d.setUseMetric(true); d.heightCmText = "173"; d.weightKgText = "75"; #expect(d.computedHeightCm == 173 && d.computedWeightKg == 75)
        d.setUseMetric(false); #expect(d.computedHeightCm == 173 && d.computedWeightKg == 75)
        d.setUseMetric(true); #expect(d.heightCmText == "173" && d.weightKgText == "75")
    }
    @Test("BLOCK #4: SocialFeedMutationHelper re-looks up postID after async removal/reorder without crashing")
    func socialFeedMutationHelperCrashSafeAfterReload() {
        func post(_ id: String, _ auth: String, _ handle: String, _ tribe: JadasTribe, _ likes: Int, _ saves: Int = 0,
                  recipe: SocialRecipeSummary? = nil, liked: Bool = false, saved: Bool = false) -> SocialPost {
            .init(id: id, authorId: auth, authorHandle: handle, tribe: tribe, caption: String(handle.prefix(1)).uppercased(),
                  mediaType: .photo, mediaUrl: "https://cdn.example.com/\(handle.prefix(1)).jpg", recipe: recipe,
                  likesCount: likes, savesCount: saves, isLiked: liked, isSaved: saved)
        }
        let a = post("post-a", "auth-a", "alpha", .sweet, 4)
        let b = post("post-b", "auth-b", "bravo", .salty, 10, 2, recipe: .init(title: "Oat Bowl", kcal: 380))
        let c = post("post-c", "auth-c", "charlie", .sweet, 99, 55, liked: true, saved: true)
        var posts = [a, b]; let likeSnap = SocialFeedMutationHelper.beginLikeToggle(posts: &posts, postID: "post-b")!
        guard case .started(let saveSnap) = SocialFeedMutationHelper.beginSaveRecipe(posts: &posts, postID: "post-b") else {
            Issue.record("Expected save to start"); return
        }
        #expect(posts[1].isLiked && posts[1].likesCount == 11 && posts[1].isSaved && posts[1].savesCount == 3)
        posts = [c]
        SocialFeedMutationHelper.finishLikeToggle(posts: &posts, postID: "post-b", serverIsLiked: true)
        SocialFeedMutationHelper.rollbackLikeToggle(posts: &posts, postID: "post-b", snapshot: likeSnap)
        SocialFeedMutationHelper.finishSaveRecipe(posts: &posts, postID: "post-b", serverIsSaved: true)
        SocialFeedMutationHelper.rollbackSaveRecipe(posts: &posts, postID: "post-b", snapshot: saveSnap)
        #expect(posts == [c])
        var reordered = [b, a]; let likeSnap2 = SocialFeedMutationHelper.beginLikeToggle(posts: &reordered, postID: "post-b")!
        reordered = [a, reordered[0]]
        SocialFeedMutationHelper.rollbackLikeToggle(posts: &reordered, postID: "post-b", snapshot: likeSnap2)
        #expect(!reordered[1].isLiked && reordered[1].likesCount == 10 && reordered[0].id == "post-a")
    }
    @Test("WARN #3: SocialMediaPreviewSizer bounds large photos to <= 768px and validates video/photo payloads before upload")
    func socialPreviewBoundsAndValidatesBeforeUpload() throws {
        let thumb = try #require(SocialMediaPreviewSizer.boundedPreviewJPEG(from: try Self.makeLargePNG()))
        let src = try #require(CGImageSourceCreateWithData(thumb as CFData, nil))
        let img = try #require(CGImageSourceCreateImageAtIndex(src, 0, nil))
        #expect(max(img.width, img.height) <= 768 && thumb.base64EncodedString().count < 1_500_000)
        func validate(_ k: SocialMediaType, _ d: Data?, _ city: String? = nil, _ tags: [String] = []) throws -> [String]? {
            try SocialMediaPreviewSizer.validatedPreviewFrames(kind: k, previewData: d, caption: "c", tribe: .sweet,
                                                               city: city, tags: tags, recipe: nil, mealCostCents: nil)
        }
        let frames = try validate(.photo, thumb, "LA", ["sweet"]), noPhoto = try validate(.photo, nil)
        #expect(frames?.count == 1 && (frames?.first?.count ?? Int.max) < 1_500_000 && noPhoto == nil)
        #expect(throws: SocialMediaPreviewError.missingVideoKeyframes) { _ = try validate(.video, nil) }
    }
    @Test("WARN #6: Offline queue skips 409 conflicts on auto-drain, skips drain when sessionNeedsReauth, and serializes concurrent drains")
    @MainActor func offlineQueueSkipsConflictsSerializesAndPausesReauth() async throws {
        let patchCalls = Mutex(0), waterCalls = Mutex(0)
        let rig = TestRig(baseURL: Self.baseURL, accountId: "u-warn6", transport: StubTransport { req in
            switch req.url?.path {
            case let p? where p.contains("/lines/"):
                patchCalls.withLock { $0 += 1 }; return TestKit.json(#"{"error":"conflict","message":"Revision mismatch"}"#, status: 409)
            case "/api/today/water":
                waterCalls.withLock { $0 += 1 }; try await Task.sleep(for: .milliseconds(35)); return TestKit.ok
            case "/api/targets": return TestKit.needsProfile
            case "/api/today": return TestKit.json(TestKit.todayJSON(date: "2026-12-12"))
            case "/api/shopping/periods": return TestKit.emptyPeriods
            default: return TestKit.notFound()
            }
        })
        await rig.model.setChecked(.init(id: "line-9", periodId: "p-9", origin: .manual, name: "Eggs", category: "protein",
                                         buyGrams: 500, checked: false, note: nil, revision: 1), true)
        #expect(patchCalls.withLock { $0 } == 1 && rig.model.conflictMutations.count == 1)
        #expect(rig.model.conflictMutations.first?.hasConflict == true && rig.model.conflictMutations.first?.lastHTTPStatus == 409)
        await rig.model.logWater(240); await rig.model.refresh()
        #expect(waterCalls.withLock { $0 } == 1 && patchCalls.withLock { $0 } == 1)
        #expect(rig.model.conflictMutations.count == 1 && rig.model.pendingCount == 1)
        let water: (Int, String) -> PendingMutation = {
            .init(kind: .water, payload: ["date": .string("2026-12-12"), "cups": .number(Double($0)), "requestId": .string($1)])
        }
        let store = try #require(rig.model.store), sends = Mutex(0); _ = try await store.enqueue(water(2, "req-serial-1"))
        try await withThrowingTaskGroup(of: DrainReport.self) { g in
            for _ in 0..<4 { g.addTask { try await store.drain { _ in
                sends.withLock { $0 += 1 }; try? await Task.sleep(for: .milliseconds(30)); return .sent
            } } }
            for try await _ in g {}
        }
        #expect(sends.withLock { $0 } == 1)
        rig.model.noteAPIError(.http(status: 401, code: "unauthorized", message: "Expired")); #expect(rig.model.sessionNeedsReauth)
        _ = try await store.enqueue(water(3, "req-paused-1"))
        let before = waterCalls.withLock { $0 }; await rig.model.refresh(); #expect(waterCalls.withLock { $0 } == before)
    }
    @Test("WARN #7: mcp_http 401 sets mcpStatus = .failed without setting sessionNeedsReauth = true")
    @MainActor func mcp401SetsFailedMCPStatusWithoutSessionReauth() async {
        let secrets = InMemorySecretStore([.session: "sb=sess", .mcp: "bad-mcp"], account: "u-mcp401", baseURL: Self.baseURL)
        let transport = TestKit.routes(["/api/mcp": TestKit.json(#"{"error":"unauthorized"}"#, status: 401)], base: true)
        let expired = TokenProvisionStatus.failed("Coach & MCP connection expired. Tap Reconnect Tokens.")
        let rig = TestRig(baseURL: Self.baseURL, accountId: "u-mcp401", secrets: secrets, transport: transport)
        await rig.model.refresh(); #expect(rig.model.mcpStatus == expired && !rig.model.sessionNeedsReauth)
        let m2 = TestRig(secrets: secrets, transport: transport).model
        m2.noteAPIError(.http(status: 401, code: "mcp_http", message: "MCP token rejected"))
        #expect(m2.mcpStatus == expired && !m2.sessionNeedsReauth)
        m2.noteAPIError(.http(status: 401, code: "unauthorized", message: "Session expired")); #expect(m2.sessionNeedsReauth)
    }
    @Test("WARN #8: Concurrent HTTP responses across MealAPIClient instances serialize cookie refresh without overwriting chunks")
    func concurrentCookieRefreshPreservesAllRefreshedChunks() async throws {
        let id = "11111111-2222-4333-8444-555555555555"
        let (p0, p1) = TestKit.splitHalf(TestKit.sessionCookieValue(userId: id, token: "concurrent.jwt.sig"))
        let delayed = DelayedSecretStore([.session: "theme=light; sb-proj-auth-token.0=stale0; sb-proj-auth-token.1=stale1"],
                                         account: id, baseURL: Self.baseURL)
        let transport = TestKit.routes([
            "/api/targets": TestKit.json(TestKit.needsProfileJSON, cookies: [
                .init(name: "sb-proj-auth-token.0", value: p0), .init(name: "sb-proj-auth-token.1", value: p1),
            ]),
            "/api/shopping/periods": TestKit.json(TestKit.emptyPeriodsJSON, cookies: [.init(name: "jadas_edge", value: "sticky2")]),
            "/api/social/circles": TestKit.json(#"{"circles":[]}"#, cookies: [.init(name: "sb-aux-token", value: "aux3")]),
        ])
        let coord = CookieRefreshCoordinator(), day = TestKit.day("2026-12-12")
        func client() -> MealAPIClient {
            TestKit.makeClient(baseURL: Self.baseURL, accountId: id, secrets: delayed, transport: transport, cookieCoordinator: coord)
        }
        let (cA, cB, cC) = (client(), client(), client())
        try await withThrowingTaskGroup(of: Void.self) { group in
            group.addTask { _ = try await cA.targets(on: day) }
            group.addTask { _ = try await cB.shoppingPeriods(from: day, to: day) }
            group.addTask { _ = try await cC.fetchSocialCircles() }
            try await group.waitForAll()
        }
        let persisted = try #require(try delayed.read(.session, baseURL: Self.baseURL, account: id))
        for tok in ["theme=light", "sb-proj-auth-token.0=\(p0)", "sb-proj-auth-token.1=\(p1)",
                    "jadas_edge=sticky2", "sb-aux-token=aux3"] { #expect(persisted.contains(tok)) }
        #expect(!persisted.contains("stale0") && !persisted.contains("stale1"))
    }
}

@Suite("Native Sign-In, Supabase Cookie Parsing & Token Provisioning") struct AuthSignInTests {
    static let baseURL = URL(string: "https://meal.example.com")!
    static func cookie(_ name: String, _ value: String, expires: Date? = nil) -> HTTPCookie {
        var props: [HTTPCookiePropertyKey: Any] = [.name: name, .value: value, .domain: "example.com", .path: "/"]
        if let expires { props[.expires] = expires }
        return HTTPCookie(properties: props)!
    }

    @Test("Default server URL is exported while AppSettings.serverURL remains optional") func defaultServerURL() {
        #expect(MealServerDefaults.defaultServerURL == "https://hf-mc-3320b3f7.vercel.app")
        #expect(AppSettings().serverURL == nil && AppSettings().validatedServerURL == nil)
        #expect(AppSettings(serverURL: MealServerDefaults.defaultServerURL).validatedServerURL?.scheme == "https")
    }
    @Test("Extracts user.id from single base64-prefixed sb-*-auth-token cookie") func singleBase64CookieUserId() {
        let id = "11111111-2222-4333-8444-555555555555", value = TestKit.sessionCookieValue(userId: id, token: "header.payload.sig")
        let c = Self.cookie("sb-projref-auth-token", value)
        #expect(SupabaseSessionCookieParser.extractUserId(from: [c]) == id)
        #expect(SupabaseSessionCookieParser.cookieHeader(from: [c]) == "sb-projref-auth-token=\(value)")
    }
    @Test("Extracts user.id from chunked sb-*-auth-token.0/.1/.2... sorted numerically") func chunkedBase64CookieUserId() {
        let id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", enc = TestKit.sessionCookieValue(userId: id, token: "a.b.c", pad: 80)
        let step = max(1, enc.count / 12)
        var chunks: [HTTPCookie] = [], cursor = enc.startIndex
        while cursor < enc.endIndex {
            let next = enc.index(cursor, offsetBy: step, limitedBy: enc.endIndex) ?? enc.endIndex
            chunks.append(Self.cookie("sb-myproj-auth-token.\(chunks.count)", String(enc[cursor..<next]))); cursor = next
        }
        #expect(chunks.count >= 11 && SupabaseSessionCookieParser.extractUserId(from: Array(chunks.reversed())) == id)
    }
    @Test("Falls back to JWT access_token sub claim when user.id is absent") func jwtSubFallback() {
        let sub = "99999999-8888-4777-8666-555555555555"
        let jwt = "\(TestKit.base64URL(#"{"alg":"HS256","typ":"JWT"}"#)).\(TestKit.base64URL(#"{"sub":"\#(sub)","aud":"authenticated"}"#))"
        let (p0, p1) = TestKit.splitHalf("base64-" + TestKit.base64URL(#"{"access_token":"\#(jwt).sig","refresh_token":"rt"}"#))
        #expect(SupabaseSessionCookieParser.extractUserId(
            from: [Self.cookie("sb-demo-auth-token.1", p1), Self.cookie("sb-demo-auth-token.0", p0)]) == sub)
    }
    @Test("Supports URL-encoded plain JSON cookie fallback and filters expired cookies") func urlEncodedJSONAndExpiredCookies() {
        let id = "12345678-1234-4123-8123-123456789abc"
        let enc = #"{"user":{"id":"\#(id)"}}"#.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed)!
        let cookies = [Self.cookie("sb-old-auth-token", "expired", expires: Date(timeIntervalSinceNow: -3600)),
                       Self.cookie("sb-plain-auth-token", enc)]
        #expect(SupabaseSessionCookieParser.extractUserId(from: cookies) == id)
        #expect(SupabaseSessionCookieParser.cookieHeader(from: cookies) == "sb-plain-auth-token=\(enc)")
    }
    @Test("sendEmailCode, verifyEmailCode, and signInWithPassword send exact wire bodies and parse cookies")
    func authClientSignInFlows() async throws {
        let id = "44444444-5555-4666-8777-888888888888", (p0, p1) = TestKit.splitHalf(TestKit.sessionCookieValue(userId: id))
        let sc = "sb-app-auth-token.0=\(p0); Path=/; HttpOnly; SameSite=Lax, sb-app-auth-token.1=\(p1); Path=/; HttpOnly; SameSite=Lax"
        let transport = TestKit.routes([
            "/api/auth/otp": TestKit.ok, "/api/auth/verify": TestKit.json(TestKit.okJSON, headers: ["Set-Cookie": sc]),
            "/api/auth/password": TestKit.json(TestKit.okJSON, cookies: [
                .init(name: "sb-app-auth-token.0", value: p0), .init(name: "sb-app-auth-token.1", value: p1),
            ]),
        ])
        let auth = MealAuthClient(transport: transport)
        try await auth.sendEmailCode(baseURL: Self.baseURL, email: "  devin@example.com ")
        let otp = try await auth.verifyEmailCode(baseURL: Self.baseURL, email: "devin@example.com", code: "123456")
        let pw = try await auth.signInWithPassword(baseURL: Self.baseURL, email: "devin@example.com", password: "correct-horse")
        let exp = "sb-app-auth-token.0=\(p0); sb-app-auth-token.1=\(p1)", reqs = transport.requests
        #expect(otp.accountId == id && otp.cookieHeader == exp && pw.accountId == id && pw.cookieHeader == exp)
        #expect(reqs.count == 3 && reqs[0].value(forHTTPHeaderField: "Content-Type") == "application/json")
        #expect(reqs.map { $0.url?.path } == ["/api/auth/otp", "/api/auth/verify", "/api/auth/password"])
        let (b0, b1, b2) = (try TestKit.jsonBody(of: reqs[0]), try TestKit.jsonBody(of: reqs[1]), try TestKit.jsonBody(of: reqs[2]))
        #expect(b0["email"]?.stringValue == "devin@example.com" && b0["create"]?.boolValue == true)
        #expect(b1["email"]?.stringValue == "devin@example.com" && b1["code"]?.stringValue == "123456")
        #expect(b2["email"]?.stringValue == "devin@example.com" && b2["password"]?.stringValue == "correct-horse")
    }
    @Test("completeSignIn saves session, auto-provisions tokens, refreshes, and signOut clears everything")
    @MainActor func completeSignInAndSignOut() async throws {
        let id = "11111111-2222-4333-8444-555555555555", secrets = InMemorySecretStore()
        let transport = TestKit.routes([
            "/api/health/tokens": TestKit.json(#"{"token":"hk_live_token","source":{"id":"s1","kind":"apple_healthkit"}}"#),
            "/api/connectors/tokens": TestKit.json(#"{"token":{"id":"t1"},"raw":"mcp_live_token"}"#, status: 201),
            "/api/targets": TestKit.json(TestKit.targetsReady(id: "tp-1", train: (2300, 180, 240, 68), rest: (2000, 180, 175, 64))),
            "/api/nutrition/dynamic": TestKit.json(TestKit.dynamicJSON(status: "off", baseline: (2000, 180, 175, 64))),
        ], base: true)
        let rig = TestRig(secrets: secrets, transport: transport)
        #expect(!rig.model.isSignedIn && rig.model.effectiveServerURL == MealServerDefaults.defaultServerURL)
        await rig.model.completeSignIn(serverURL: Self.baseURL, accountId: id, cookieHeader: "sb-test-auth-token=abc")
        #expect(rig.model.isSignedIn && rig.model.accountId == id && rig.model.snapshot.targets?.id == "tp-1")
        #expect(rig.model.hasSecret(.session) && rig.model.hasSecret(.healthIngest) && rig.model.hasSecret(.mcp))
        #expect(try secrets.read(.healthIngest, baseURL: Self.baseURL, account: id) == "hk_live_token")
        #expect(try secrets.read(.mcp, baseURL: Self.baseURL, account: id) == "mcp_live_token")
        let hReq = try #require(transport.requests.first { $0.url?.path == "/api/health/tokens" })
        #expect(hReq.value(forHTTPHeaderField: "Cookie") == "sb-test-auth-token=abc")
        #expect(hReq.value(forHTTPHeaderField: "x-smc-account") == id)
        #expect(try TestKit.jsonBody(of: hReq)["kind"]?.stringValue == "apple_healthkit")
        let scopes = try TestKit.firstBody(transport.requests, "/api/connectors/tokens")["scopes"]?.arrayValue?.compactMap(\.stringValue)
        #expect(scopes == ["read", "log:write", "shopping:read", "shopping:write", "health:read", "health:write"])
        rig.model.signOut()
        #expect(!rig.model.isSignedIn && rig.model.accountId == nil && rig.model.snapshot.targets == nil)
        for k: SecretKind in [.session, .healthIngest, .mcp] { #expect(try secrets.read(k, baseURL: Self.baseURL, account: id) == nil) }
    }
    @Test("completeSignIn soft-fails token provisioning 503 without blocking sign-in")
    @MainActor func completeSignInSoftFailsTokenProvisioning() async {
        let down = TestKit.json(#"{"error":"tokens_unavailable","message":"Not migrated"}"#, status: 503)
        let rig = TestRig(transport: TestKit.routes(["/api/health/tokens": down, "/api/connectors/tokens": down], base: true))
        await rig.model.completeSignIn(serverURL: Self.baseURL, accountId: "22222222-3333-4444-8555-666666666666",
                                       cookieHeader: "sb-test-auth-token=xyz")
        #expect(rig.model.isSignedIn && rig.model.hasSecret(.session) && !rig.model.hasSecret(.healthIngest))
        #expect(!rig.model.hasSecret(.mcp) && rig.model.snapshot.needsProfile)
    }
    @Test("PKCEPair.s256Challenge matches official RFC 7636 Appendix B test vector") func pkceRFC7636AppendixBVector() {
        #expect(PKCEPair.s256Challenge(for: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk") == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
    }
    @Test("PKCEPair.generate produces 43-char URL-safe base64url verifier and matching S256 challenge")
    func pkceGenerateFormatAndUniqueness() {
        let ok = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")
        let (a, b) = (PKCEPair.generate(), PKCEPair.generate())
        #expect(a.verifier.count == 43 && a.challenge.count == 43 && a.verifier != b.verifier)
        #expect(a.verifier.unicodeScalars.allSatisfy(ok.contains) && a.challenge.unicodeScalars.allSatisfy(ok.contains))
        #expect(PKCEPair.s256Challenge(for: a.verifier) == a.challenge)
    }
    @Test("googleStartURL builds /api/auth/google?native=1&code_challenge=... and validates URL scheme")
    func googleStartURLBuilderAndValidation() throws {
        let auth = MealAuthClient(transport: TestKit.routes([:]))
        let ch = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        #expect(Endpoints.authGoogleStart(codeChallenge: ch) == "/api/auth/google?native=1&code_challenge=\(ch)")
        #expect(Endpoints.authExchange == "/api/auth/exchange")
        let start = try auth.googleStartURL(baseURL: Self.baseURL, codeChallenge: ch), q = TestKit.queryMap(of: start)
        #expect(start.scheme == "https" && start.host == "meal.example.com" && start.path == "/api/auth/google")
        #expect(q["native"] == "1" && q["code_challenge"] == ch)
        #expect(try auth.googleStartURL(baseURL: URL(string: "http://localhost:3521")!, codeChallenge: ch).host == "localhost")
        #expect(throws: MealAPIError.self) {
            _ = try auth.googleStartURL(baseURL: URL(string: "http://meal.example.com")!, codeChallenge: ch)
        }
    }
    @Test("exchangeOAuthCode sends exact {code, codeVerifier}, parses Set-Cookie, and falls back to JSON userId")
    func exchangeOAuthCodeWireAndUserIdFallback() async throws {
        let (cookieUser, fallback) = ("55555555-6666-4777-8888-999999999999", "77777777-8888-4999-8aaa-bbbbbbbbbbbb")
        let cookie = TestKit.sessionCookieValue(userId: cookieUser)
        let transport = StubTransport { req in
            switch try TestKit.jsonBody(of: req)["code"]?.stringValue {
            case "code-with-cookie-user":
                TestKit.json(#"{"ok":true,"userId":"\#(cookieUser)"}"#,
                             headers: ["Set-Cookie": "sb-app-auth-token=\(cookie); Path=/; HttpOnly; SameSite=Lax"])
            case "code-with-opaque-cookie": TestKit.json(#"{"ok":true,"userId":"\#(fallback)"}"#,
                                                         headers: ["Set-Cookie": "sb-app-auth-token=opaque-session-blob; Path=/; HttpOnly"])
            default: TestKit.json(#"{"ok":true,"userId":"\#(fallback)"}"#)
            }
        }
        let auth = MealAuthClient(transport: transport)
        let s1 = try await auth.exchangeOAuthCode(baseURL: Self.baseURL, code: "code-with-cookie-user", codeVerifier: "verifier-1")
        let s2 = try await auth.exchangeOAuthCode(baseURL: Self.baseURL, code: "code-with-opaque-cookie", codeVerifier: "verifier-2")
        #expect(s1.accountId == cookieUser && s1.cookieHeader == "sb-app-auth-token=\(cookie)")
        #expect(s2.accountId == fallback && s2.cookieHeader == "sb-app-auth-token=opaque-session-blob")
        await #expect(throws: MealAPIError.self) {
            _ = try await auth.exchangeOAuthCode(baseURL: Self.baseURL, code: "code-no-cookie", codeVerifier: "verifier-3")
        }
        let first = try #require(transport.requests.first), body = try TestKit.jsonBody(of: first)
        #expect(first.url?.path == "/api/auth/exchange" && first.httpMethod == "POST")
        #expect(first.value(forHTTPHeaderField: "Content-Type") == "application/json")
        #expect(first.value(forHTTPHeaderField: "Accept") == "application/json")
        #expect(body["code"]?.stringValue == "code-with-cookie-user" && body["codeVerifier"]?.stringValue == "verifier-1")
    }
    @Test("GoogleWebAuthSession.parseCallbackURL handles code, error codes, and malformed callbacks")
    func googleCallbackURLParsing() throws {
        #if canImport(AuthenticationServices)
        #expect(try GoogleWebAuthSession.parseCallbackURL(URL(string: "mealcompanion://auth/callback?code=pkce_auth_code_42")!)
            == "pkce_auth_code_42")
        for (exp, needsEmail) in [("oauth_denied", false), ("oauth_unavailable", true)] {
            do {
                _ = try GoogleWebAuthSession.parseCallbackURL(URL(string: "mealcompanion://auth/callback?error=\(exp)")!)
                Issue.record("Expected \(exp)")
            } catch GoogleAuthError.serverError(let code, let msg) {
                #expect(code == exp && !msg.isEmpty && (!needsEmail || msg.localizedCaseInsensitiveContains("email")))
            } catch { Issue.record("Expected serverError, got \(error)") }
        }
        for bad in ["mealcompanion://auth/callback", "https://meal.example.com/auth/callback?code=abc"] {
            #expect(throws: GoogleAuthError.invalidCallback) { _ = try GoogleWebAuthSession.parseCallbackURL(URL(string: bad)!) }
        }
        #endif
    }
    @Test("CompanionModel.signInWithGoogle runs PKCE flow, saves session, provisions tokens, and signs in")
    @MainActor func companionModelSignInWithGoogleEndToEnd() async throws {
        let id = "aaaaaaaa-1111-4222-8333-444444444444", secrets = InMemorySecretStore()
        let sc = "sb-prod-auth-token=\(TestKit.sessionCookieValue(userId: id)); Path=/; HttpOnly; SameSite=Lax"
        let transport = TestKit.routes([
            "/api/auth/exchange": TestKit.json(#"{"ok":true,"userId":"\#(id)"}"#, headers: ["Set-Cookie": sc]),
            "/api/health/tokens": TestKit.json(#"{"token":"hk_google_token","source":{"id":"s1","kind":"apple_healthkit"}}"#),
            "/api/connectors/tokens": TestKit.json(#"{"token":{"id":"t1"},"raw":"mcp_google_token"}"#, status: 201),
        ], base: true)
        let rig = TestRig(secrets: secrets, transport: transport); #expect(!rig.model.isSignedIn); var captured: URL?
        try await rig.model.signInWithGoogle(serverURL: Self.baseURL.absoluteString) { captured = $0; return "google_pkce_code_99" }
        let start = try #require(captured), q = TestKit.queryMap(of: start), challenge = try #require(q["code_challenge"])
        let exBody = try TestKit.firstBody(transport.requests, "/api/auth/exchange")
        #expect(start.path == "/api/auth/google" && q["native"] == "1" && challenge.count == 43)
        #expect(exBody["code"]?.stringValue == "google_pkce_code_99")
        #expect(PKCEPair.s256Challenge(for: try #require(exBody["codeVerifier"]?.stringValue)) == challenge)
        #expect(rig.model.isSignedIn && rig.model.accountId == id)
        #expect(rig.model.hasSecret(.session) && rig.model.hasSecret(.healthIngest) && rig.model.hasSecret(.mcp))
        #expect(try secrets.read(.healthIngest, baseURL: Self.baseURL, account: id) == "hk_google_token")
        #expect(try secrets.read(.mcp, baseURL: Self.baseURL, account: id) == "mcp_google_token")
    }
}
