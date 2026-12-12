import Foundation
import MealCore

public struct MealServerConfig: Sendable, Hashable, Codable {
    /// e.g. https://<your-deployment>; no default ships, so no account points at anyone's server.
    public var baseURL: URL
    /// The signed-in account id (`x-smc-account`), also the Keychain account key.
    public var accountId: String

    public init(baseURL: URL, accountId: String) {
        self.baseURL = baseURL
        self.accountId = accountId
    }
}

/// `POST /api/health/ingest` answer (`lib/server/health-ingest.ts`).
public struct HealthIngestResult: Sendable, Hashable, Codable {
    public struct Rejected: Sendable, Hashable, Codable {
        public var index: Int
        public var reason: String?
    }

    public var eventId: String?
    public var status: String
    public var accepted: Int
    public var updated: Int
    public var skipped: Int
    public var rejected: [Rejected]

    private enum CodingKeys: String, CodingKey {
        case status, accepted, updated, skipped, rejected
        case eventId = "event_id"
    }
}

/// How the health payload is posted.
public enum HealthIngestMode: String, Sendable, Codable, CaseIterable {
    /// Today's server: the v1 body, sent with an `apple_health_shortcut` source token.
    case v1Compatible = "v1"
    /// The native v2 body (Lane 4, unverified).
    case v2
}

/// The native app's one door to the server. Every call reads its own credential kind.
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
        let account = config.accountId
        self.mcp = MCPHTTPClient(baseURL: config.baseURL, transport: transport) {
            try secrets.read(.mcp, account: account)
        }
    }

    // MARK: Targets (authority: the server revision)

    /// `GET /api/targets?date=` with the session; nil session falls back to the MCP `get_targets` tool.
    public func targets(on day: CalendarDay) async throws -> TargetsStatus {
        if secrets.has(.session, account: config.accountId) {
            return try await get(.targets, query: ["date": day.description], as: TargetsStatus.self)
        }
        let value = try await mcp.callTool(MealMCPTool.getTargets.rawValue)
        return try value.decode(TargetsStatus.self)
    }

    /// The day's plan from the server (Lane 3 `get_today`, unverified). Never composed on device.
    public func today(on day: CalendarDay) async throws -> DayPlan {
        let value = try await mcp.callTool(MealMCPTool.getToday.rawValue, arguments: ["date": .string(day.description)])
        do { return try value.decode(DayPlan.self) } catch { throw MealAPIError.decoding("get_today: \(error)") }
    }

    public func logWater(ml: Double, on day: CalendarDay) async throws {
        _ = try await mcp.callTool(MealMCPTool.logWater.rawValue,
                                   arguments: ["ml": .number(ml), "date": .string(day.description)])
    }

    // MARK: Health

    public func ingest(_ payload: HealthIngestV2Payload, mode: HealthIngestMode) async throws -> [HealthIngestResult] {
        var results: [HealthIngestResult] = []
        for batch in payload.batches() {
            let body: Data
            switch mode {
            case .v1Compatible:
                let v1 = batch.v1Envelope()
                if v1.samples.isEmpty { continue }
                body = try Self.encoder.encode(v1)
            case .v2:
                body = try batch.encoded()
            }
            guard body.count <= HealthContract.maxIngestBytes else {
                throw MealAPIError.decoding("ingest body over 2 MiB")
            }
            results.append(try await send(.healthIngest, method: "POST", body: body, as: HealthIngestResult.self))
        }
        return results
    }

    public func dynamicNutrition(on day: CalendarDay) async throws -> LiquidDynamicState {
        try await get(.dynamicNutrition, query: ["date": day.description], as: LiquidDynamicState.self)
    }

    public func logWorkout(_ workout: WorkoutRecord) async throws {
        let body = HealthIngestWorkout(vendorWorkoutId: workout.id, modality: workout.modality, start: workout.start,
                                       end: workout.end, activeKcal: workout.activeKcal, distanceM: workout.distanceM)
        _ = try await send(.workouts, method: "POST", body: try Self.encoder.encode(body), as: JSONValue.self)
    }

    public func logSleep(_ sleep: SleepSummary) async throws {
        _ = try await send(.sleep, method: "POST", body: try Self.encoder.encode(sleep), as: JSONValue.self)
    }

    // MARK: Shopping (`requireRecipeUser`)

    public func shoppingPeriods(from start: CalendarDay, to end: CalendarDay) async throws -> [ShoppingList] {
        struct Reply: Decodable { var periods: [ShoppingList] }
        return try await get(.shoppingPeriods, query: ["start": start.description, "end": end.description],
                             as: Reply.self).periods
    }

    /// One period with its lines. `partial=1` so an incomplete read still shows what loaded.
    public func shoppingList(id: String) async throws -> ShoppingList {
        struct Reply: Decodable {
            var id: String
            var title: String?
            var startDate: CalendarDay
            var endDate: CalendarDay
            var timezone: String
            var revision: Int
            var lines: [ShoppingItem]
        }
        let r = try await get(.shoppingPeriod, ids: ["id": id], query: ["partial": "1"], as: Reply.self)
        return ShoppingList(id: r.id, title: r.title, startDate: r.startDate, endDate: r.endDate,
                            timezone: r.timezone, revision: r.revision, items: r.lines)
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
        let kind = endpoint.credential
        guard let secret = try secrets.read(kind, account: config.accountId), !secret.isEmpty else {
            throw MealAPIError.notSignedIn(kind)
        }
        switch kind {
        case .session:
            // `requireUser` reads the Supabase cookie and checks `x-smc-account` against it.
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
