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

/// The native app's one door to the server. Every call reads its own origin-scoped credential kind.
public actor MealAPIClient {
    public let config: MealServerConfig
    private let transport: any HTTPTransport
    private let secrets: any SecretStore
    public let mcp: MCPHTTPClient

    public init(config: MealServerConfig, transport: any HTTPTransport = URLSessionTransport(),
                secrets: any SecretStore) {
        self.config = config
        self.transport = transport
        self.secrets = secrets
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

    /// Today's targets, logged meals, totals, and water from MCP `get_today` (`lib/mcp/meals-tools.ts`).
    /// Sends `{}` because `get_today` validates with `z.strictObject({})`.
    public func today(on day: CalendarDay? = nil) async throws -> DayPlan {
        _ = day
        let value = try await mcp.callTool(MealMCPTool.getToday.rawValue, arguments: [:])
        do {
            let dto = try value.decode(ServerTodayDTO.self)
            return dto.toDayPlan()
        } catch {
            throw MealAPIError.decoding("get_today: \(error)")
        }
    }

    /// Sets total water cups (`0...30`) for `day` via MCP `log_water`, carrying a stable `requestId`.
    public func logWater(cups: Int, on day: CalendarDay,
                         requestId: String = UUID().uuidString.lowercased()) async throws {
        let clamped = WaterUnits.clampedCups(cups)
        _ = try await mcp.callTool(MealMCPTool.logWater.rawValue, arguments: [
            "date": .string(day.description),
            "cups": .number(Double(clamped)),
            "requestId": .string(requestId),
        ])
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

    // MARK: Coach (AG-UI 1.0, unverified)

    public func runAgent(_ input: RunAgentInput) async throws -> AsyncThrowingStream<AGUIEvent, Error> {
        var request = try makeRequest(.agUI, ids: [:], query: [:], method: "POST")
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.httpBody = try JSONEncoder().encode(input)
        let (status, _, lines) = try await transport.lines(request)
        if status == 404 { throw MealAPIError.notDeployed(MealEndpoint.agUI.path) }
        guard (200..<300).contains(status) else { throw MealAPIError.http(status: status, code: "ag_ui", message: "run failed") }
        return AsyncThrowingStream { continuation in
            let task = Task {
                var parser = SSEParser()
                do {
                    for try await line in lines {
                        if let frame = parser.feed(line), let event = AGUIEvent.decode(frame.data) {
                            continuation.yield(event)
                            if event.isTerminal { break }
                        }
                    }
                    if let frame = parser.finish(), let event = AGUIEvent.decode(frame.data) { continuation.yield(event) }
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
        return request
    }

    private func get<T: Decodable>(_ endpoint: MealEndpoint, ids: [String: String] = [:], query: [String: String] = [:],
                                   as type: T.Type) async throws -> T {
        try await send(endpoint, ids: ids, query: query, method: "GET", body: nil, as: type)
    }

    private func send<T: Decodable>(_ endpoint: MealEndpoint, ids: [String: String] = [:], query: [String: String] = [:],
                                    method: String, body: Data?, as type: T.Type) async throws -> T {
        var request = try makeRequest(endpoint, ids: ids, query: query, method: method)
        request.httpBody = body
        let response: HTTPResponse
        do { response = try await transport.send(request) } catch let error as MealAPIError { throw error } catch {
            throw MealAPIError.transport(error.localizedDescription)
        }
        if response.status == 404, !endpoint.verified { throw MealAPIError.notDeployed(endpoint.path) }
        guard (200..<300).contains(response.status) else {
            let json = try? JSONValue.parse(response.body)
            throw MealAPIError.http(status: response.status,
                                    code: json?["error"]?.stringValue ?? json?["code"]?.stringValue ?? "http_\(response.status)",
                                    message: json?["message"]?.stringValue ?? "request failed")
        }
        do { return try JSONDecoder().decode(T.self, from: response.body) } catch {
            throw MealAPIError.decoding("\(endpoint.path): \(error)")
        }
    }
}
