import Foundation
import MealCore
public struct MealServerConfig: Sendable, Hashable, Codable {
    public var baseURL: URL, accountId: String
    public init(baseURL: URL, accountId: String) { (self.baseURL, self.accountId) = (baseURL, accountId) }
    public var origin: String { ServerOrigin.normalize(baseURL) }
    public var credentialKey: String { ServerOrigin.credentialAccount(baseURL: baseURL, accountId: accountId) }
}
/// Serializes cookie read -> merge -> write per origin+account so concurrent replies never clobber chunks.
public actor CookieRefreshCoordinator {
    public static let shared = CookieRefreshCoordinator()
    private var locked: Set<String> = [], waiters: [String: [CheckedContinuation<Void, Never>]] = [:]
    public init() {}
    public func mergeAndPersist(
        credentialKey: String, expectedAccountId: String, baseURL: URL, secrets: any SecretStore,
        responseHeaders: [String: String], responseCookies: [HTTPCookiePair], requestURL: URL?, usedCredential: SecretKind
    ) async -> String? {
        while locked.contains(credentialKey) { await withCheckedContinuation { waiters[credentialKey, default: []].append($0) } }
        locked.insert(credentialKey)
        defer {
            locked.remove(credentialKey)
            if var q = waiters[credentialKey], !q.isEmpty {
                let next = q.removeFirst(); waiters[credentialKey] = q.isEmpty ? nil : q; next.resume()
            }
        }
        guard usedCredential == .session || secrets.has(.session, account: credentialKey),
              let merged = SupabaseSessionCookieParser.mergeSessionCookies(
                  existingHeader: (try? secrets.read(.session, account: credentialKey)) ?? nil,
                  responseCookies: responseCookies, responseHeaders: responseHeaders,
                  url: requestURL ?? baseURL, expectedAccountId: expectedAccountId) else { return nil }
        do { try secrets.write(merged, kind: .session, account: credentialKey); return merged } catch { return nil }
    }
}
public actor MealAPIClient {
    public let config: MealServerConfig
    private let transport: any HTTPTransport, secrets: any SecretStore
    private let cookieCoordinator: CookieRefreshCoordinator
    private let onCookiesRefreshed: (@Sendable (String) -> Void)?
    public let mcp: MCPHTTPClient
    static let encoder = NetUtil.encoder
    public init(config: MealServerConfig, transport: any HTTPTransport = URLSessionTransport(), secrets: any SecretStore,
                cookieCoordinator: CookieRefreshCoordinator = .shared,
                onCookiesRefreshed: (@Sendable (String) -> Void)? = nil) {
        self.config = config; self.transport = transport; self.secrets = secrets
        self.cookieCoordinator = cookieCoordinator; self.onCookiesRefreshed = onCookiesRefreshed
        let key = config.credentialKey
        mcp = MCPHTTPClient(baseURL: config.baseURL, transport: transport) { try secrets.read(.mcp, account: key) }
    }
    public func targets(on day: CalendarDay) async throws -> TargetsStatus {
        guard secrets.has(.session, account: config.credentialKey) else {
            return try await mcp.callTool(MealMCPTool.getTargets.rawValue).decode(TargetsStatus.self)
        }
        return try await send(.targets, query: ["date": day.description], as: TargetsStatus.self)
    }
    public func deriveTargets(_ input: TargetDeriveRequestDTO) async throws -> TargetsResponse {
        struct W: Decodable { var target: TargetsResponse? }
        return try await unwrap(.targets, method: "POST", body: try NetUtil.encoder.encode(input), directFirst: true) {
            (w: W) in w.target }
    }
    public func todayDTO(on day: CalendarDay? = nil) async throws -> ServerTodayDTO {
        try await withMCPFallback(.today, {
            try await send(.today, query: day.map { ["date": $0.description] } ?? [:], as: ServerTodayDTO.self)
        }) {
            let value = try await mcp.callTool(MealMCPTool.getToday.rawValue,
                                               arguments: day.map { ["date": .string($0.description)] } ?? [:])
            do { return try value.decode(ServerTodayDTO.self) } catch { throw MealAPIError.decoding("get_today: \(error)") }
        }
    }
    public func today(on day: CalendarDay? = nil) async throws -> DayPlan { try await todayDTO(on: day).toDayPlan() }
    public func logWater(cups: Int, on day: CalendarDay, requestId: String = UUID().uuidString.lowercased()) async throws {
        let args: JSONValue = ["date": .string(day.description), "cups": .number(Double(WaterUnits.clampedCups(cups))),
                               "requestId": .string(requestId)]
        try await withMCPFallback(.todayWater, { _ = try await send(.todayWater, method: "POST", body: args.data(), as: JSONValue.self) }) {
            _ = try await mcp.callTool(MealMCPTool.logWater.rawValue, arguments: args) }
    }
    public func ingestBatch(_ batch: HealthIngestV2Payload, mode: HealthIngestMode) async throws -> HealthIngestResult? {
        let body: Data
        if mode == .v1Compatible {
            let v1 = batch.v1Envelope(); if v1.samples.isEmpty { return nil }; body = try NetUtil.encoder.encode(v1)
        } else { if batch.isEmpty { return nil }; body = try batch.encoded() }
        guard body.count <= HealthContract.maxIngestBytes else { throw MealAPIError.decoding("ingest body over 2 MiB") }
        return try await send(.healthIngest, method: "POST", body: body, as: HealthIngestResult.self)
    }
    public func ingest(_ payload: HealthIngestV2Payload, mode: HealthIngestMode = .v2) async throws -> [HealthIngestResult] {
        var out: [HealthIngestResult] = []
        for b in payload.batches() { if let r = try await ingestBatch(b, mode: mode) { out.append(r) } }
        return out }
    public func dynamicNutrition(on day: CalendarDay, today: CalendarDay? = nil,
                                 timeZone: TimeZone = .current) async throws -> LiquidDynamicState {
        let dto = try await send(.dynamicNutrition, query: [
            "date": day.description, "today": (today ?? CalendarDay(Date(), in: timeZone)).description, "tz": timeZone.identifier,
        ], as: ServerLiquidDynamicDTO.self)
        do { return try dto.toState() } catch { throw MealAPIError.decoding("dynamicNutrition: \(error)") }
    }
    public func logWorkout(_ w: ManualWorkoutCreateDTO) async throws {
        guard w.isValid else { throw MealAPIError.decoding("invalid manual workout payload") }
        _ = try await encSend(.workouts, w, as: JSONValue.self) }
    public func logSleep(_ s: ManualSleepCreateDTO) async throws {
        guard s.isValid else { throw MealAPIError.decoding("invalid manual sleep payload") }
        _ = try await encSend(.sleep, s, as: JSONValue.self) }
    public func provisionHealthToken(deviceLabel: String) async throws -> String {
        struct B: Encodable { var kind: String; var device_label: String }; struct R: Decodable { var token: String }
        return try await encSend(.healthTokens, B(kind: "apple_healthkit", device_label: deviceLabel), as: R.self).token }
    public func provisionMCPToken(label: String, scopes: [String] = [
        "read", "log:write", "shopping:read", "shopping:write", "health:read", "health:write",
    ]) async throws -> String {
        struct B: Encodable { var label: String; var scopes: [String] }; struct R: Decodable { var raw: String }
        return try await encSend(.connectorTokens, B(label: label, scopes: scopes), as: R.self).raw }
    public func shoppingPeriods(from start: CalendarDay, to end: CalendarDay) async throws -> [ShoppingList] {
        struct R: Decodable { var periods: [ShoppingList] }
        return try await send(.shoppingPeriods, query: ["start": start.description, "end": end.description], as: R.self).periods }
    public func shoppingList(id: String) async throws -> ShoppingList {
        try await send(.shoppingPeriod, ids: ["id": id], query: ["partial": "1"], as: ShoppingPeriodDetailDTO.self).toShoppingList()
    }
    public func addShoppingLine(periodId: String, name: String, grams: Double?, note: String?,
                                requestId: String = UUID().uuidString.lowercased()) async throws -> ShoppingItem {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...160).contains(trimmed.count) else { throw MealAPIError.decoding("name must be 1-160 characters") }
        let g = grams.map(JSONValue.number) ?? .null
        let line: JSONValue = [
            "origin": "manual", "name": .string(trimmed), "identity": .null, "category": "manual", "needGrams": g,
            "confirmedStockGrams": .null, "buyGrams": g, "packageGrams": .null, "purchaseConversionStatus": "unknown",
            "sources": [], "pinned": false, "checked": false, "note": note.map(JSONValue.string) ?? .null,]
        return try await lineOp(.shoppingLines, ["id": periodId], "POST", ["requestId": .string(requestId), "line": line])
    }
    public func setShoppingChecked(periodId: String, lineId: String, expectedRevision: Int, checked: Bool,
                                   requestId: String = UUID().uuidString.lowercased()) async throws -> ShoppingItem {
        try await lineOp(.shoppingLine, ["id": periodId, "lineId": lineId], "PATCH", [
            "expectedRevision": .number(Double(expectedRevision)), "requestId": .string(requestId), "patch": ["checked": .bool(checked)],
        ])
    }
    public func deleteShoppingLine(periodId: String, lineId: String, expectedRevision: Int,
                                   requestId: String = UUID().uuidString.lowercased()) async throws {
        let b: JSONValue = ["expectedRevision": .number(Double(expectedRevision)), "requestId": .string(requestId)]
        _ = try await send(.shoppingLine, ids: ["id": periodId, "lineId": lineId], method: "DELETE", body: b.data(), as: JSONValue.self)
    }
    public func fetchSocialProfile(handle: String? = nil) async throws -> SocialProfile {
        guard let h = handle?.trimmingCharacters(in: .whitespacesAndNewlines), !h.isEmpty else {
            return try await send(.socialProfile, as: SocialProfile.self)
        }
        let resp = try await fetchSocialPublicProfile(handle: h), p = resp.profile
        return SocialProfile(id: p.publicProfileId, hasProfile: true, socialOptedIn: true, handle: p.handle, displayName: p.displayName,
                             bio: p.bio, city: p.city, tribe: p.tribe, isAdult: true, verifiedFlexChips: p.badges,
                             followersCount: p.followerCount, followingCount: p.followingCount,
                             postsCount: resp.posts.count, isFollowing: p.isFollowing ?? false)
    }
    public func fetchSocialPublicProfile(handle: String) async throws -> SocialPublicProfileResponse {
        try await send(.socialProfileByHandle, ids: ["handle": SocialProfileUpdateDTO.sanitizeHandle(handle)],
                       as: SocialPublicProfileResponse.self)
    }
    public func upsertSocialProfile(_ u: SocialProfileUpdateDTO) async throws -> SocialProfile {
        try await encSend(.socialProfile, u, method: "PUT", as: SocialProfile.self)
    }
    public func fetchSocialFeed(filter: SocialFeedFilter = .forYou, circle: String? = nil, city: String? = nil,
                                tag: String? = nil, cursor: String? = nil, limit: Int? = nil) async throws -> SocialFeedResponse {
        var q = ["filter": filter == .circles ? SocialFeedFilter.forYou.rawValue : filter.rawValue]
        let opt = [("circle", circle), ("city", city), ("tag", tag), ("cursor", cursor), ("limit", limit.map(String.init))]
        for (k, raw) in opt { if let v = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !v.isEmpty { q[k] = v } }
        return try await send(.socialFeed, query: q, as: SocialFeedResponse.self)
    }
    public func requestSocialUploadURL(_ req: SocialUploadURLRequest) async throws -> SocialUploadURLResponse {
        try await encSend(.socialMediaUploadURL, req, as: SocialUploadURLResponse.self)
    }
    public func uploadBinaryToSignedURL(data: Data, uploadURL: URL, contentType: String, headers: [String: String] = [:]) async throws {
        _ = try NetUtil.validatedBaseURL(uploadURL, errorMessage: "signed upload URL")
        var req = URLRequest(url: uploadURL); req.httpMethod = "PUT"; req.httpShouldHandleCookies = false; req.httpBody = data
        req.setValue(contentType, forHTTPHeaderField: "Content-Type")
        for (k, v) in headers where !k.isEmpty { req.setValue(v, forHTTPHeaderField: k) }
        let res = try await NetUtil.send(req, via: transport)
        guard (200..<300).contains(res.status) else { throw Self.httpError(from: res) }
    }
    public func createSocialPost(_ post: SocialPostCreateDTO) async throws -> SocialPost {
        struct W: Decodable { var post: SocialPost? }
        return try await unwrapEnc(.socialPosts, post) { (w: W) in w.post }
    }
    public func interactSocialPost(postId: String, request: SocialInteractionRequest) async throws -> SocialInteractionResponse {
        try await encSend(.socialPostInteract, request, ids: ["id": postId], as: SocialInteractionResponse.self)
    }
    public func fetchSocialComments(postId: String) async throws -> [SocialComment] {
        try await unwrap(.socialPostComments, method: "GET", ids: ["id": postId]) { (w: SocialCommentsResponse) in w.items }
    }
    public func createSocialComment(postId: String, body: String) async throws -> SocialComment {
        try await unwrapEnc(.socialPostComments, SocialCommentCreateDTO(body: body), ids: ["id": postId]) {
            (w: SocialCommentEnvelope) in w.comment }
    }
    public func fetchSocialMessages(conversationId: String? = nil) async throws -> SocialMessagesResponse {
        try await send(.socialMessages, query: conversationId.flatMap { $0.isEmpty ? nil : ["conversationId": $0] } ?? [:],
                       as: SocialMessagesResponse.self)
    }
    public func sendSocialMessage(_ message: SocialMessageSendDTO) async throws -> SocialMessage {
        struct W: Decodable { var message: SocialMessage? }
        return try await unwrapEnc(.socialMessages, message) { (w: W) in w.message }
    }
    public func fetchSocialCircles() async throws -> [SocialCircle] {
        struct W: Decodable { var circles: [SocialCircle] }
        return try await unwrap(.socialCircles, method: "GET") { (w: W) in w.circles }
    }
    public func circleAction(_ action: SocialCircleActionDTO) async throws -> SocialCircle {
        struct W: Decodable { var circle: SocialCircle? }
        return try await unwrapEnc(.socialCircles, action) { (w: W) in w.circle }
    }
    public func runAgent(_ input: RunAgentInput) async throws -> AsyncThrowingStream<AGUIEvent, Error> {
        var (req, cred) = try makeRequestWithCredential(.agUI, ids: [:], query: [:], method: "POST")
        req.setValue("text/event-stream", forHTTPHeaderField: "Accept"); req.httpBody = try NetUtil.encoder.encode(input)
        let (status, headers, lines) = try await transport.lines(req)
        await persistCookies(headers: headers, cookies: [], url: req.url, cred: cred)
        if status == 404 { throw MealAPIError.notDeployed(MealEndpoint.agUI.path) }
        guard (200..<300).contains(status) else {
            var chunks: [String] = []; for try await l in lines { chunks.append(l) }
            let retry = headers.first { $0.key.caseInsensitiveCompare("Retry-After") == .orderedSame }?.value
            throw Self.httpError(fromStatus: status, body: Data(chunks.joined(separator: "\n").utf8),
                                 retryAfterHeader: retry, fallbackMessage: "Coach couldn't finish that reply. Try again.")
        }
        return AsyncThrowingStream { cont in
            let task = Task {
                var parser = SSEParser(), sawTerminal = false
                do {
                    for try await line in lines {
                        if let f = parser.feed(line), let ev = AGUIEvent.decode(f.data) {
                            cont.yield(ev); if ev.isTerminal { sawTerminal = true; break }
                        }
                    }
                    if !sawTerminal, let f = parser.finish(), let ev = AGUIEvent.decode(f.data) {
                        cont.yield(ev); sawTerminal = ev.isTerminal }
                    guard sawTerminal else {
                        return cont.finish(throwing: MealAPIError.http(
                            status: status, code: "incomplete_stream", message: "Coach stream ended before RUN_FINISHED or RUN_ERROR."))
                    }
                    cont.finish()
                } catch { cont.finish(throwing: error) }
            }
            cont.onTermination = { @Sendable _ in task.cancel() }
        }
    }
    private func lineOp(_ ep: MealEndpoint, _ ids: [String: String], _ method: String, _ body: JSONValue) async throws -> ShoppingItem {
        struct R: Decodable { var line: ShoppingItem }
        return try await send(ep, ids: ids, method: method, body: body.data(), as: R.self).line }
    private func encSend<B: Encodable, R: Decodable>(_ ep: MealEndpoint, _ body: B, ids: [String: String] = [:],
                                                     method: String = "POST", as type: R.Type) async throws -> R {
        try await send(ep, ids: ids, method: method, body: try NetUtil.encoder.encode(body), as: type)
    }
    private func unwrapEnc<B: Encodable, W: Decodable, T: Decodable>(
        _ ep: MealEndpoint, _ body: B, ids: [String: String] = [:], _ pick: (W) -> T?
    ) async throws -> T { try await unwrap(ep, method: "POST", ids: ids, body: try NetUtil.encoder.encode(body), pick) }
    func makeRequest(_ endpoint: MealEndpoint, ids: [String: String], query: [String: String], method: String) throws -> URLRequest {
        try makeRequestWithCredential(endpoint, ids: ids, query: query, method: method).request }
    private func makeRequestWithCredential(_ ep: MealEndpoint, ids: [String: String], query: [String: String],
                                           method: String) throws -> (request: URLRequest, credential: SecretKind) {
        let path = ids.reduce(ep.path) { $0.replacingOccurrences(of: "{\($1.key)}", with: Endpoints.encodeSegment($1.value)) }
        var comps = URLComponents(url: config.baseURL.appending(path: path), resolvingAgainstBaseURL: false)
        if !query.isEmpty { comps?.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) } }
        guard let url = comps?.url else { throw MealAPIError.notConfigured("server URL") }
        var req = URLRequest(url: url); req.httpMethod = method; req.setValue("application/json", forHTTPHeaderField: "Accept")
        if method != "GET" { req.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        guard let (kind, secret) = try ep.acceptedCredentials.lazy.compactMap({ k in
            (try secrets.read(k, account: config.credentialKey)).flatMap { $0.isEmpty ? nil : (k, $0) }
        }).first else { throw MealAPIError.notSignedIn(ep.credential) }
        if kind == .session {
            req.httpShouldHandleCookies = false; req.setValue(secret, forHTTPHeaderField: "Cookie")
            req.setValue(config.accountId, forHTTPHeaderField: "x-smc-account")
        } else { req.setValue("Bearer \(secret)", forHTTPHeaderField: "Authorization") }
        return (req, kind)
    }
    private func withMCPFallback<T>(_ ep: MealEndpoint, _ sessionOp: () async throws -> T,
                                    _ mcpOp: () async throws -> T) async throws -> T {
        guard secrets.has(.session, account: config.credentialKey) else { return try await mcpOp() }
        do { return try await sessionOp() } catch let err as MealAPIError {
            guard case .http(404, _, _) = err else { throw err }
            guard secrets.has(.mcp, account: config.credentialKey) else { throw MealAPIError.notDeployed(ep.path) }
            do { return try await mcpOp() } catch let m as MealAPIError {
                if case .http(404, _, _) = m { throw MealAPIError.notDeployed(ep.path) }; throw m }
        }
    }
    private func unwrap<W: Decodable, T: Decodable>(_ ep: MealEndpoint, method: String, ids: [String: String] = [:],
                                                    body: Data? = nil, directFirst: Bool = false, _ pick: (W) -> T?) async throws -> T {
        let data = try await sendRaw(ep, ids: ids, method: method, body: body)
        if directFirst, let d = try? NetUtil.decoder.decode(T.self, from: data) { return d }
        if let w = try? NetUtil.decoder.decode(W.self, from: data), let v = pick(w) { return v }
        if directFirst { throw MealAPIError.decoding("\(ep.path): invalid response") }
        do { return try NetUtil.decoder.decode(T.self, from: data) } catch { throw MealAPIError.decoding("\(ep.path): \(error)") }
    }
    private func send<T: Decodable>(_ ep: MealEndpoint, ids: [String: String] = [:], query: [String: String] = [:],
                                    method: String = "GET", body: Data? = nil, as type: T.Type) async throws -> T {
        let data = try await sendRaw(ep, ids: ids, query: query, method: method, body: body)
        do { return try NetUtil.decoder.decode(T.self, from: data) } catch { throw MealAPIError.decoding("\(ep.path): \(error)") }
    }
    private func sendRaw(_ ep: MealEndpoint, ids: [String: String] = [:], query: [String: String] = [:],
                         method: String, body: Data?) async throws -> Data {
        var (req, cred) = try makeRequestWithCredential(ep, ids: ids, query: query, method: method); req.httpBody = body
        let res = try await NetUtil.send(req, via: transport)
        await persistCookies(headers: res.headers, cookies: res.cookies, url: req.url, cred: cred)
        if res.status == 404, !ep.verified { throw MealAPIError.notDeployed(ep.path) }
        guard (200..<300).contains(res.status) else { throw Self.httpError(from: res) }
        return res.body }
    private func persistCookies(headers: [String: String], cookies: [HTTPCookiePair], url: URL?, cred: SecretKind) async {
        if let merged = await cookieCoordinator.mergeAndPersist(
            credentialKey: config.credentialKey, expectedAccountId: config.accountId, baseURL: config.baseURL,
            secrets: secrets, responseHeaders: headers, responseCookies: cookies, requestURL: url, usedCredential: cred
        ) { onCookiesRefreshed?(merged) }
    }
    static func httpError(from res: HTTPResponse, fallbackMessage: String = "request failed") -> MealAPIError {
        httpError(fromStatus: res.status, body: res.body, retryAfterHeader: res.header("Retry-After"), fallbackMessage: fallbackMessage)
    }
    static func httpError(fromStatus status: Int, body: Data, retryAfterHeader: String? = nil,
                          fallbackMessage: String = "request failed") -> MealAPIError {
        let json = try? JSONValue.parse(body)
        let code = json?["error"]?.stringValue ?? json?["code"]?.stringValue ?? "http_\(status)"
        if status == 422 && code == "jadas_quality_gate" { return .jadasQualityGate(MealAPIError.jadasQualityGateMessage) }
        let raw = String(decoding: body, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        let jMsg = json?["message"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines)
        let retry = UserErrorFormatter.extractRetrySeconds(
            retryAfterSeconds: json?["retryAfterSeconds"]?.intValue, retryAfterHeader: retryAfterHeader, message: jMsg ?? raw)
        let msg = (status == 429 || code == "rate_limited" || code == "auth_rate_limited")
            ? (retry.map { "Try again in \($0) s." } ?? jMsg ?? fallbackMessage)
            : (jMsg?.isEmpty == false ? jMsg!
               : (!raw.isEmpty && !raw.hasPrefix("<") && raw.count <= 280 && json == nil ? raw : fallbackMessage))
        return .http(status: status, code: code, message: msg)
    }
}
