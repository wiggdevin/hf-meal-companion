import Foundation
import MealCore

public struct MealServerConfig: Sendable, Hashable, Codable {
    /// e.g. https://<your-deployment>; no default ships, so no account points at anyone's server.
    public var baseURL: URL
    /// The signed-in account id (`x-smc-account`).
    public var accountId: String

    public init(baseURL: URL, accountId: String) {
        self.baseURL = baseURL
        self.accountId = accountId
    }

    /// Normalized server origin (`scheme://host[:port]`, lowercased, no trailing slash).
    public var origin: String { ServerOrigin.normalize(baseURL) }

    /// Origin-namespaced Keychain account key so switching servers never leaks credentials.
    public var credentialKey: String {
        ServerOrigin.credentialAccount(baseURL: baseURL, accountId: accountId)
    }
}

/// Serializes cookie read -> merge -> SecretStore write cycles per account+origin so concurrent
/// HTTP responses across `MealAPIClient` instances can never overwrite each other's refreshed cookies.
public actor CookieRefreshCoordinator {
    public static let shared = CookieRefreshCoordinator()

    private var lockedKeys: Set<String> = []
    private var waiters: [String: [CheckedContinuation<Void, Never>]] = [:]

    public init() {}

    public func mergeAndPersist(
        credentialKey: String,
        expectedAccountId: String,
        baseURL: URL,
        secrets: any SecretStore,
        responseHeaders: [String: String],
        responseCookies: [HTTPCookiePair],
        requestURL: URL?,
        usedCredential: SecretKind
    ) async -> String? {
        await withExclusiveAccess(for: credentialKey) {
            guard usedCredential == .session || secrets.has(.session, account: credentialKey) else {
                return nil
            }
            let existing = (try? secrets.read(.session, account: credentialKey)) ?? nil
            guard let merged = SupabaseSessionCookieParser.mergeSessionCookies(
                existingHeader: existing,
                responseCookies: responseCookies,
                responseHeaders: responseHeaders,
                url: requestURL ?? baseURL,
                expectedAccountId: expectedAccountId
            ) else {
                return nil
            }
            do {
                try secrets.write(merged, kind: .session, account: credentialKey)
                return merged
            } catch {
                // Preserve the existing session if SecretStore write fails.
                return nil
            }
        }
    }

    private func withExclusiveAccess<T: Sendable>(
        for key: String,
        _ operation: () -> T
    ) async -> T {
        while lockedKeys.contains(key) {
            await withCheckedContinuation { continuation in
                waiters[key, default: []].append(continuation)
            }
        }
        lockedKeys.insert(key)
        defer {
            lockedKeys.remove(key)
            if var queue = waiters[key], !queue.isEmpty {
                let next = queue.removeFirst()
                if queue.isEmpty {
                    waiters.removeValue(forKey: key)
                } else {
                    waiters[key] = queue
                }
                next.resume()
            }
        }
        return operation()
    }
}

/// The native app's one door to the server. Every call reads its own origin-scoped credential kind.
public actor MealAPIClient {
    public let config: MealServerConfig
    private let transport: any HTTPTransport
    private let secrets: any SecretStore
    private let cookieCoordinator: CookieRefreshCoordinator
    private let onCookiesRefreshed: (@Sendable (String) -> Void)?
    public let mcp: MCPHTTPClient

    public init(config: MealServerConfig, transport: any HTTPTransport = URLSessionTransport(),
                secrets: any SecretStore,
                cookieCoordinator: CookieRefreshCoordinator = .shared,
                onCookiesRefreshed: (@Sendable (String) -> Void)? = nil) {
        self.config = config
        self.transport = transport
        self.secrets = secrets
        self.cookieCoordinator = cookieCoordinator
        self.onCookiesRefreshed = onCookiesRefreshed
        let credentialKey = config.credentialKey
        self.mcp = MCPHTTPClient(baseURL: config.baseURL, transport: transport) {
            try secrets.read(.mcp, account: credentialKey)
        }
    }

    // MARK: Targets (authority: the server revision)

    /// `GET /api/targets?date=` with the session; nil session falls back to the MCP `get_targets` tool.
    public func targets(on day: CalendarDay) async throws -> TargetsStatus {
        if secrets.has(.session, account: config.credentialKey) {
            return try await get(.targets, query: ["date": day.description], as: TargetsStatus.self)
        }
        let value = try await mcp.callTool(MealMCPTool.getTargets.rawValue)
        return try value.decode(TargetsStatus.self)
    }

    /// `POST /api/targets` (`deriveSchema`) for native onboarding target revision creation.
    public func deriveTargets(_ input: TargetDeriveRequestDTO) async throws -> TargetsResponse {
        struct Wrapped: Decodable {
            var target: TargetsResponse?
        }
        let body = try Self.encoder.encode(input)
        let data = try await sendRaw(.targets, method: "POST", body: body)
        if let direct = try? JSONDecoder().decode(TargetsResponse.self, from: data) {
            return direct
        }
        if let wrapped = try? JSONDecoder().decode(Wrapped.self, from: data), let target = wrapped.target {
            return target
        }
        throw MealAPIError.decoding("/api/targets: invalid derive target response")
    }

    /// Today's full server DTO from session `GET /api/today?date=YYYY-MM-DD`, falling back to MCP
    /// `get_today` only when no session exists or `/api/today` is 404 and an MCP token is available.
    public func todayDTO(on day: CalendarDay? = nil) async throws -> ServerTodayDTO {
        if secrets.has(.session, account: config.credentialKey) {
            let query = day.map { ["date": $0.description] } ?? [:]
            do {
                return try await get(.today, query: query, as: ServerTodayDTO.self)
            } catch let error as MealAPIError {
                if case .http(let status, _, _) = error, status == 404 {
                    if secrets.has(.mcp, account: config.credentialKey) {
                        do {
                            return try await todayViaMCP(on: day)
                        } catch let mcpError as MealAPIError {
                            if case .http(let mcpStatus, _, _) = mcpError, mcpStatus == 404 {
                                throw MealAPIError.notDeployed(MealEndpoint.today.path)
                            }
                            throw mcpError
                        }
                    }
                    throw MealAPIError.notDeployed(MealEndpoint.today.path)
                }
                throw error
            }
        }
        return try await todayViaMCP(on: day)
    }

    private func todayViaMCP(on day: CalendarDay?) async throws -> ServerTodayDTO {
        let arguments: JSONValue = day.map { ["date": .string($0.description)] } ?? [:]
        let value = try await mcp.callTool(MealMCPTool.getToday.rawValue, arguments: arguments)
        do {
            return try value.decode(ServerTodayDTO.self)
        } catch {
            throw MealAPIError.decoding("get_today: \(error)")
        }
    }

    /// Today's targets, logged meals, totals, and water for `day`.
    public func today(on day: CalendarDay? = nil) async throws -> DayPlan {
        try await todayDTO(on: day).toDayPlan()
    }

    /// Sets total water cups (`0...30`) for `day` via session `POST /api/today/water` (falling back
    /// to MCP `log_water` when no session exists or `/api/today/water` returns 404 with an MCP token).
    public func logWater(cups: Int, on day: CalendarDay,
                         requestId: String = UUID().uuidString.lowercased()) async throws {
        let clamped = WaterUnits.clampedCups(cups)
        let args: JSONValue = [
            "date": .string(day.description),
            "cups": .number(Double(clamped)),
            "requestId": .string(requestId),
        ]
        if secrets.has(.session, account: config.credentialKey) {
            do {
                _ = try await send(.todayWater, method: "POST", body: args.data(), as: JSONValue.self)
                return
            } catch let error as MealAPIError {
                if case .http(let status, _, _) = error, status == 404 {
                    if secrets.has(.mcp, account: config.credentialKey) {
                        _ = try await mcp.callTool(MealMCPTool.logWater.rawValue, arguments: args)
                        return
                    }
                    throw MealAPIError.notDeployed(MealEndpoint.todayWater.path)
                }
                throw error
            }
        }
        _ = try await mcp.callTool(MealMCPTool.logWater.rawValue, arguments: args)
    }

    // MARK: Health

    /// Posts a single already-bounded batch, enforcing the 2 MiB wire cap.
    public func ingestBatch(_ batch: HealthIngestV2Payload, mode: HealthIngestMode) async throws -> HealthIngestResult? {
        let body: Data
        switch mode {
        case .v1Compatible:
            let v1 = batch.v1Envelope()
            if v1.samples.isEmpty { return nil }
            body = try Self.encoder.encode(v1)
        case .v2:
            if batch.isEmpty { return nil }
            body = try batch.encoded()
        }
        guard body.count <= HealthContract.maxIngestBytes else {
            throw MealAPIError.decoding("ingest body over 2 MiB")
        }
        return try await send(.healthIngest, method: "POST", body: body, as: HealthIngestResult.self)
    }

    public func ingest(_ payload: HealthIngestV2Payload, mode: HealthIngestMode = .v2) async throws -> [HealthIngestResult] {
        var results: [HealthIngestResult] = []
        for batch in payload.batches() {
            if let result = try await ingestBatch(batch, mode: mode) {
                results.append(result)
            }
        }
        return results
    }

    public func dynamicNutrition(on day: CalendarDay, today: CalendarDay? = nil,
                                 timeZone: TimeZone = .current) async throws -> LiquidDynamicState {
        let todayDay = today ?? CalendarDay(Date(), in: timeZone)
        let dto = try await get(.dynamicNutrition, query: [
            "date": day.description,
            "today": todayDay.description,
            "tz": timeZone.identifier,
        ], as: ServerLiquidDynamicDTO.self)
        do {
            return try dto.toState()
        } catch {
            throw MealAPIError.decoding("dynamicNutrition: \(error)")
        }
    }

    /// `POST /api/health/workouts` matching `workoutCreateSchema` (`lib/health/workouts.ts`).
    public func logWorkout(_ workout: ManualWorkoutCreateDTO) async throws {
        guard workout.isValid else {
            throw MealAPIError.decoding("invalid manual workout payload")
        }
        _ = try await send(.workouts, method: "POST", body: try Self.encoder.encode(workout), as: JSONValue.self)
    }

    /// `POST /api/health/sleep` matching `sleepCreateSchema` (`lib/health/workouts.ts`).
    public func logSleep(_ sleep: ManualSleepCreateDTO) async throws {
        guard sleep.isValid else {
            throw MealAPIError.decoding("invalid manual sleep payload")
        }
        _ = try await send(.sleep, method: "POST", body: try Self.encoder.encode(sleep), as: JSONValue.self)
    }

    // MARK: Token provisioning (cookie session)

    /// Issues an `apple_healthkit` ingest token via `POST /api/health/tokens`.
    public func provisionHealthToken(deviceLabel: String) async throws -> String {
        struct Body: Encodable {
            var kind: String
            var device_label: String
        }
        struct Reply: Decodable {
            var token: String
        }
        let body = try Self.encoder.encode(Body(kind: "apple_healthkit", device_label: deviceLabel))
        return try await send(.healthTokens, method: "POST", body: body, as: Reply.self).token
    }

    /// Issues a personal MCP bearer token via `POST /api/connectors/tokens`.
    public func provisionMCPToken(
        label: String,
        scopes: [String] = ["read", "log:write", "shopping:read", "shopping:write", "health:read", "health:write"]
    ) async throws -> String {
        struct Body: Encodable {
            var label: String
            var scopes: [String]
        }
        struct Reply: Decodable {
            var raw: String
        }
        let body = try Self.encoder.encode(Body(label: label, scopes: scopes))
        return try await send(.connectorTokens, method: "POST", body: body, as: Reply.self).raw
    }

    // MARK: Shopping (`requireRecipeUser`)

    public func shoppingPeriods(from start: CalendarDay, to end: CalendarDay) async throws -> [ShoppingList] {
        struct Reply: Decodable { var periods: [ShoppingList] }
        return try await get(.shoppingPeriods, query: ["start": start.description, "end": end.description],
                             as: Reply.self).periods
    }

    /// One period with its lines, purchase windows, and `readComplete` flag (`lib/shopping/repository.ts`).
    public func shoppingList(id: String) async throws -> ShoppingList {
        let dto = try await get(.shoppingPeriod, ids: ["id": id], query: ["partial": "1"],
                                as: ShoppingPeriodDetailDTO.self)
        return dto.toShoppingList()
    }

    public func addShoppingLine(periodId: String, name: String, grams: Double?, note: String?,
                                requestId: String = UUID().uuidString.lowercased()) async throws -> ShoppingItem {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...160).contains(trimmed.count) else { throw MealAPIError.decoding("name must be 1-160 characters") }
        let line: JSONValue = [
            "origin": "manual", "name": .string(trimmed), "identity": .null, "category": "manual",
            "needGrams": grams.map(JSONValue.number) ?? .null, "confirmedStockGrams": .null,
            "buyGrams": grams.map(JSONValue.number) ?? .null, "packageGrams": .null,
            "purchaseConversionStatus": "unknown", "sources": [], "pinned": false, "checked": false,
            "note": note.map(JSONValue.string) ?? .null,
        ]
        struct Reply: Decodable { var line: ShoppingItem }
        return try await send(.shoppingLines, ids: ["id": periodId], method: "POST",
                              body: (["requestId": .string(requestId), "line": line] as JSONValue).data(),
                              as: Reply.self).line
    }

    public func setShoppingChecked(periodId: String, lineId: String, expectedRevision: Int, checked: Bool,
                                   requestId: String = UUID().uuidString.lowercased()) async throws -> ShoppingItem {
        struct Reply: Decodable { var line: ShoppingItem }
        let body: JSONValue = ["expectedRevision": .number(Double(expectedRevision)), "requestId": .string(requestId),
                               "patch": ["checked": .bool(checked)]]
        return try await send(.shoppingLine, ids: ["id": periodId, "lineId": lineId], method: "PATCH",
                              body: body.data(), as: Reply.self).line
    }

    public func deleteShoppingLine(periodId: String, lineId: String, expectedRevision: Int,
                                   requestId: String = UUID().uuidString.lowercased()) async throws {
        let body: JSONValue = ["expectedRevision": .number(Double(expectedRevision)), "requestId": .string(requestId)]
        _ = try await send(.shoppingLine, ids: ["id": periodId, "lineId": lineId], method: "DELETE",
                           body: body.data(), as: JSONValue.self)
    }

    // MARK: JADOS Social & Media Upload

    /// Fetches the signed-in user's JADOS social onboarding/profile envelope (`GET /api/social/profile`),
    /// or another member's public profile when `handle` is provided (`GET /api/social/profiles/{handle}`).
    public func fetchSocialProfile(handle: String? = nil) async throws -> SocialProfile {
        if let handle = handle?.trimmingCharacters(in: .whitespacesAndNewlines), !handle.isEmpty {
            let clean = SocialProfileUpdateDTO.sanitizeHandle(handle)
            let publicResp = try await fetchSocialPublicProfile(handle: clean)
            let p = publicResp.profile
            return SocialProfile(
                id: p.publicProfileId,
                hasProfile: true,
                socialOptedIn: true,
                handle: p.handle,
                displayName: p.displayName,
                bio: p.bio,
                city: p.city,
                tribe: p.tribe,
                isAdult: true,
                verifiedFlexChips: p.badges,
                followersCount: p.followerCount,
                followingCount: p.followingCount,
                postsCount: publicResp.posts.count,
                isFollowing: p.isFollowing ?? false
            )
        }
        return try await get(.socialProfile, as: SocialProfile.self)
    }

    public func fetchSocialPublicProfile(handle: String) async throws -> SocialPublicProfileResponse {
        let clean = SocialProfileUpdateDTO.sanitizeHandle(handle)
        return try await get(.socialProfileByHandle, ids: ["handle": clean], as: SocialPublicProfileResponse.self)
    }

    public func upsertSocialProfile(_ update: SocialProfileUpdateDTO) async throws -> SocialProfile {
        try await send(.socialProfile, method: "PUT", body: try Self.encoder.encode(update), as: SocialProfile.self)
    }

    public func fetchSocialFeed(
        filter: SocialFeedFilter = .forYou,
        circle: String? = nil,
        city: String? = nil,
        tag: String? = nil,
        cursor: String? = nil,
        limit: Int? = nil
    ) async throws -> SocialFeedResponse {
        let serverFilter = filter == .circles ? SocialFeedFilter.forYou.rawValue : filter.rawValue
        var query: [String: String] = ["filter": serverFilter]
        if let circle = circle?.trimmingCharacters(in: .whitespacesAndNewlines), !circle.isEmpty {
            query["circle"] = circle
        }
        if let city = city?.trimmingCharacters(in: .whitespacesAndNewlines), !city.isEmpty {
            query["city"] = city
        }
        if let tag = tag?.trimmingCharacters(in: .whitespacesAndNewlines), !tag.isEmpty {
            query["tag"] = tag
        }
        if let cursor, !cursor.isEmpty {
            query["cursor"] = cursor
        }
        if let limit {
            query["limit"] = String(limit)
        }
        return try await get(.socialFeed, query: query, as: SocialFeedResponse.self)
    }

    public func requestSocialUploadURL(_ req: SocialUploadURLRequest) async throws -> SocialUploadURLResponse {
        try await send(.socialMediaUploadURL, method: "POST", body: try Self.encoder.encode(req), as: SocialUploadURLResponse.self)
    }

    /// Uploads raw photo/video/thumbnail bytes directly to the signed storage URL (`PUT`),
    /// never attaching JADOS cookies or `x-smc-account`.
    public func uploadBinaryToSignedURL(
        data: Data,
        uploadURL: URL,
        contentType: String,
        headers: [String: String] = [:]
    ) async throws {
        guard let scheme = uploadURL.scheme?.lowercased(),
              let host = uploadURL.host?.lowercased(),
              scheme == "https" || (scheme == "http" && (host == "localhost" || host == "127.0.0.1")) else {
            throw MealAPIError.notConfigured("signed upload URL")
        }
        var request = URLRequest(url: uploadURL)
        request.httpMethod = "PUT"
        request.httpShouldHandleCookies = false
        request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        for (key, value) in headers where !key.isEmpty {
            request.setValue(value, forHTTPHeaderField: key)
        }
        request.httpBody = data
        let response: HTTPResponse
        do {
            response = try await transport.send(request)
        } catch let error as MealAPIError {
            throw error
        } catch {
            throw MealAPIError.transport(error.localizedDescription)
        }
        guard (200..<300).contains(response.status) else {
            throw Self.httpError(from: response)
        }
    }

    public func createSocialPost(_ post: SocialPostCreateDTO) async throws -> SocialPost {
        struct Wrapped: Decodable { var post: SocialPost? }
        let data = try await sendRaw(.socialPosts, method: "POST", body: try Self.encoder.encode(post))
        if let wrapped = try? JSONDecoder().decode(Wrapped.self, from: data), let created = wrapped.post {
            return created
        }
        do {
            return try JSONDecoder().decode(SocialPost.self, from: data)
        } catch {
            throw MealAPIError.decoding("\(MealEndpoint.socialPosts.path): \(error)")
        }
    }

    public func interactSocialPost(postId: String, request: SocialInteractionRequest) async throws -> SocialInteractionResponse {
        try await send(.socialPostInteract, ids: ["id": postId], method: "POST",
                       body: try Self.encoder.encode(request), as: SocialInteractionResponse.self)
    }

    public func fetchSocialComments(postId: String) async throws -> [SocialComment] {
        let data = try await sendRaw(.socialPostComments, ids: ["id": postId], method: "GET", body: nil)
        if let wrapped = try? JSONDecoder().decode(SocialCommentsResponse.self, from: data) {
            return wrapped.items
        }
        do {
            return try JSONDecoder().decode([SocialComment].self, from: data)
        } catch {
            throw MealAPIError.decoding("\(MealEndpoint.socialPostComments.path): \(error)")
        }
    }

    public func createSocialComment(postId: String, body: String) async throws -> SocialComment {
        let payload = try Self.encoder.encode(SocialCommentCreateDTO(body: body))
        let data = try await sendRaw(.socialPostComments, ids: ["id": postId], method: "POST", body: payload)
        if let wrapped = try? JSONDecoder().decode(SocialCommentEnvelope.self, from: data) {
            return wrapped.comment
        }
        do {
            return try JSONDecoder().decode(SocialComment.self, from: data)
        } catch {
            throw MealAPIError.decoding("\(MealEndpoint.socialPostComments.path): \(error)")
        }
    }

    public func fetchSocialMessages(conversationId: String? = nil) async throws -> SocialMessagesResponse {
        var query: [String: String] = [:]
        if let conversationId, !conversationId.isEmpty {
            query["conversationId"] = conversationId
        }
        return try await get(.socialMessages, query: query, as: SocialMessagesResponse.self)
    }

    public func sendSocialMessage(_ message: SocialMessageSendDTO) async throws -> SocialMessage {
        struct Wrapped: Decodable { var message: SocialMessage? }
        let data = try await sendRaw(.socialMessages, method: "POST", body: try Self.encoder.encode(message))
        if let wrapped = try? JSONDecoder().decode(Wrapped.self, from: data), let sent = wrapped.message {
            return sent
        }
        do {
            return try JSONDecoder().decode(SocialMessage.self, from: data)
        } catch {
            throw MealAPIError.decoding("\(MealEndpoint.socialMessages.path): \(error)")
        }
    }

    public func fetchSocialCircles() async throws -> [SocialCircle] {
        struct Wrapped: Decodable { var circles: [SocialCircle] }
        let data = try await sendRaw(.socialCircles, method: "GET", body: nil)
        if let wrapped = try? JSONDecoder().decode(Wrapped.self, from: data) {
            return wrapped.circles
        }
        do {
            return try JSONDecoder().decode([SocialCircle].self, from: data)
        } catch {
            throw MealAPIError.decoding("\(MealEndpoint.socialCircles.path): \(error)")
        }
    }

    public func circleAction(_ action: SocialCircleActionDTO) async throws -> SocialCircle {
        struct Wrapped: Decodable { var circle: SocialCircle? }
        let data = try await sendRaw(.socialCircles, method: "POST", body: try Self.encoder.encode(action))
        if let wrapped = try? JSONDecoder().decode(Wrapped.self, from: data), let circle = wrapped.circle {
            return circle
        }
        do {
            return try JSONDecoder().decode(SocialCircle.self, from: data)
        } catch {
            throw MealAPIError.decoding("\(MealEndpoint.socialCircles.path): \(error)")
        }
    }

    // MARK: Coach (AG-UI 1.0)

    public func runAgent(_ input: RunAgentInput) async throws -> AsyncThrowingStream<AGUIEvent, Error> {
        var (request, usedCredential) = try makeRequestWithCredential(.agUI, ids: [:], query: [:], method: "POST")
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.httpBody = try JSONEncoder().encode(input)
        let (status, headers, lines) = try await transport.lines(request)
        await persistRefreshedCookiesIfNeeded(
            responseHeaders: headers,
            responseCookies: [],
            requestURL: request.url,
            usedCredential: usedCredential
        )
        if status == 404 {
            throw MealAPIError.notDeployed(MealEndpoint.agUI.path)
        }
        guard (200..<300).contains(status) else {
            var chunks: [String] = []
            for try await line in lines {
                chunks.append(line)
            }
            let bodyData = Data(chunks.joined(separator: "\n").utf8)
            let retryAfter = headers.first { $0.key.caseInsensitiveCompare("Retry-After") == .orderedSame }?.value
            throw Self.httpError(
                fromStatus: status,
                body: bodyData,
                retryAfterHeader: retryAfter,
                fallbackMessage: "Coach couldn't finish that reply. Try again."
            )
        }
        return AsyncThrowingStream { continuation in
            let task = Task {
                var parser = SSEParser()
                var sawTerminal = false
                do {
                    for try await line in lines {
                        if let frame = parser.feed(line), let event = AGUIEvent.decode(frame.data) {
                            continuation.yield(event)
                            if event.isTerminal {
                                sawTerminal = true
                                break
                            }
                        }
                    }
                    if !sawTerminal, let frame = parser.finish(), let event = AGUIEvent.decode(frame.data) {
                        continuation.yield(event)
                        if event.isTerminal {
                            sawTerminal = true
                        }
                    }
                    guard sawTerminal else {
                        continuation.finish(throwing: MealAPIError.http(
                            status: status,
                            code: "incomplete_stream",
                            message: "Coach stream ended before RUN_FINISHED or RUN_ERROR."
                        ))
                        return
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { @Sendable _ in task.cancel() }
        }
    }

    // MARK: Plumbing

    static let encoder: JSONEncoder = {
        let e = JSONEncoder()
        e.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return e
    }()

    func makeRequest(_ endpoint: MealEndpoint, ids: [String: String], query: [String: String],
                     method: String) throws -> URLRequest {
        try makeRequestWithCredential(endpoint, ids: ids, query: query, method: method).request
    }

    private func makeRequestWithCredential(
        _ endpoint: MealEndpoint,
        ids: [String: String],
        query: [String: String],
        method: String
    ) throws -> (request: URLRequest, credential: SecretKind) {
        var path = endpoint.path
        for (key, value) in ids {
            let safe = value.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(["/"])) ?? value
            path = path.replacingOccurrences(of: "{\(key)}", with: safe)
        }
        var components = URLComponents(url: config.baseURL.appending(path: path), resolvingAgainstBaseURL: false)
        if !query.isEmpty { components?.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) } }
        guard let url = components?.url else { throw MealAPIError.notConfigured("server URL") }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if method != "GET" { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        var resolved: (SecretKind, String)?
        for kind in endpoint.acceptedCredentials {
            if let secret = try secrets.read(kind, account: config.credentialKey), !secret.isEmpty {
                resolved = (kind, secret)
                break
            }
        }
        guard let (kind, secret) = resolved else {
            throw MealAPIError.notSignedIn(endpoint.credential)
        }
        switch kind {
        case .session:
            // `requireUser` reads the Supabase cookie and checks `x-smc-account` against it.
            request.httpShouldHandleCookies = false
            request.setValue(secret, forHTTPHeaderField: "Cookie")
            request.setValue(config.accountId, forHTTPHeaderField: "x-smc-account")
        case .healthIngest, .mcp:
            request.setValue("Bearer \(secret)", forHTTPHeaderField: "Authorization")
        }
        return (request, kind)
    }

    private func get<T: Decodable>(_ endpoint: MealEndpoint, ids: [String: String] = [:], query: [String: String] = [:],
                                   as type: T.Type) async throws -> T {
        try await send(endpoint, ids: ids, query: query, method: "GET", body: nil, as: type)
    }

    private func send<T: Decodable>(_ endpoint: MealEndpoint, ids: [String: String] = [:], query: [String: String] = [:],
                                    method: String, body: Data?, as type: T.Type) async throws -> T {
        let data = try await sendRaw(endpoint, ids: ids, query: query, method: method, body: body)
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw MealAPIError.decoding("\(endpoint.path): \(error)")
        }
    }

    private func sendRaw(
        _ endpoint: MealEndpoint,
        ids: [String: String] = [:],
        query: [String: String] = [:],
        method: String,
        body: Data?
    ) async throws -> Data {
        var (request, usedCredential) = try makeRequestWithCredential(endpoint, ids: ids, query: query, method: method)
        request.httpBody = body
        let response: HTTPResponse
        do {
            response = try await transport.send(request)
        } catch let error as MealAPIError {
            throw error
        } catch {
            throw MealAPIError.transport(error.localizedDescription)
        }
        await persistRefreshedCookiesIfNeeded(
            responseHeaders: response.headers,
            responseCookies: response.cookies,
            requestURL: request.url,
            usedCredential: usedCredential
        )
        if response.status == 404, !endpoint.verified {
            throw MealAPIError.notDeployed(endpoint.path)
        }
        guard (200..<300).contains(response.status) else {
            throw Self.httpError(from: response)
        }
        return response.body
    }

    private func persistRefreshedCookiesIfNeeded(
        responseHeaders: [String: String],
        responseCookies: [HTTPCookiePair],
        requestURL: URL?,
        usedCredential: SecretKind
    ) async {
        if let merged = await cookieCoordinator.mergeAndPersist(
            credentialKey: config.credentialKey,
            expectedAccountId: config.accountId,
            baseURL: config.baseURL,
            secrets: secrets,
            responseHeaders: responseHeaders,
            responseCookies: responseCookies,
            requestURL: requestURL,
            usedCredential: usedCredential
        ) {
            onCookiesRefreshed?(merged)
        }
    }

    static func httpError(from response: HTTPResponse) -> MealAPIError {
        httpError(
            fromStatus: response.status,
            body: response.body,
            retryAfterHeader: response.header("Retry-After")
        )
    }

    static func httpError(
        fromStatus status: Int,
        body: Data,
        retryAfterHeader: String? = nil,
        fallbackMessage: String = "request failed"
    ) -> MealAPIError {
        let json = try? JSONValue.parse(body)
        let code = json?["error"]?.stringValue
            ?? json?["code"]?.stringValue
            ?? "http_\(status)"
        if status == 422 && code == "jadas_quality_gate" {
            return .jadasQualityGate(MealAPIError.jadasQualityGateMessage)
        }
        let rawText = String(decoding: body, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        let jsonMsg = json?["message"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines)
        let retrySeconds = UserErrorFormatter.extractRetrySeconds(
            retryAfterSeconds: json?["retryAfterSeconds"]?.intValue,
            retryAfterHeader: retryAfterHeader,
            message: jsonMsg ?? rawText
        )
        let message: String
        if status == 429 || code == "rate_limited" || code == "auth_rate_limited" {
            if let retrySeconds {
                message = "Try again in \(retrySeconds) s."
            } else {
                message = jsonMsg ?? fallbackMessage
            }
        } else if let jsonMsg, !jsonMsg.isEmpty {
            message = jsonMsg
        } else if !rawText.isEmpty && !rawText.hasPrefix("<") && rawText.count <= 280 && json == nil {
            message = rawText
        } else {
            message = fallbackMessage
        }
        return .http(status: status, code: code, message: message)
    }
}
