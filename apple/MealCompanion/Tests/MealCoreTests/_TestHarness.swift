import Foundation
import Synchronization
import Testing
@testable import HarvestUI
@testable import HealthKitBridge
@testable import MealAPI
@testable import MealCore
@testable import MealPersistence

final class StubTransport: HTTPTransport, Sendable {
    typealias Handler = @Sendable (URLRequest) async throws -> HTTPResponse
    typealias StreamHandler = @Sendable (URLRequest) async throws -> (Int, [String: String], AsyncThrowingStream<String, Error>)
    private let handler: Handler
    private let streamHandler: StreamHandler?
    private let recorded = Mutex<[URLRequest]>([])
    init(handler: @escaping Handler, streamHandler: StreamHandler? = nil) { self.handler = handler; self.streamHandler = streamHandler }
    var requests: [URLRequest] { recorded.withLock { $0 } }
    func send(_ req: URLRequest) async throws -> HTTPResponse { recorded.withLock { $0.append(req) }; return try await handler(req) }
    func lines(_ req: URLRequest) async throws -> (status: Int, headers: [String: String], lines: AsyncThrowingStream<String, Error>) {
        recorded.withLock { $0.append(req) }
        return if let streamHandler { try await streamHandler(req) } else { (200, [:], AsyncThrowingStream { $0.finish() }) }
    }
}

final class TempRoot: @unchecked Sendable {
    let url = FileManager.default.temporaryDirectory.appending(path: "meal-test-\(UUID().uuidString)", directoryHint: .isDirectory)
    deinit { try? FileManager.default.removeItem(at: url) }
}

@MainActor final class TestRig {
    let dir = TempRoot()
    let model: CompanionModel
    var root: URL { dir.url }
    init(baseURL: URL? = nil, accountId: String? = nil, secrets: (any SecretStore)? = nil, cookie: String = "sb=sess",
         health: any HealthDataProvider = UnavailableHealthProvider(),
         transport: any HTTPTransport = StubTransport { _ in TestKit.notFound() }) {
        let store: any SecretStore = secrets
            ?? (baseURL.flatMap { u in accountId.map { InMemorySecretStore([.session: cookie], account: $0, baseURL: u) } }
                ?? InMemorySecretStore())
        model = CompanionModel(root: dir.url, secrets: store, health: health, transport: transport)
        if let baseURL, let accountId { model.saveServer(url: baseURL.absoluteString, accountId: accountId) }
    }
}

enum TestKit {
    static let okJSON = #"{"ok":true}"#
    static let needsProfileJSON = #"{"status":"needs_profile","target":null}"#
    static let emptyPeriodsJSON = #"{"periods":[]}"#
    static let ok = json(okJSON), needsProfile = json(needsProfileJSON), emptyPeriods = json(emptyPeriodsJSON),
               t2025 = Date(timeIntervalSince1970: 1_765_526_400)
    static func day(_ s: String) -> CalendarDay { CalendarDay(s)! }
    static func notFound() -> HTTPResponse { HTTPResponse(status: 404, body: Data()) }
    static func packageRoot(from path: String = #filePath) -> URL {
        URL(fileURLWithPath: path).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    }
    static func base64URL(_ text: String) -> String {
        Data(text.utf8).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    static func sessionCookieValue(userId: String, token: String = "h.p.s", pad: Int = 0) -> String {
        let extra = pad > 0 ? #","pad":"\#(String(repeating: "x", count: pad))""# : ""
        return "base64-" + base64URL(#"{"access_token":"\#(token)"\#(extra),"user":{"id":"\#(userId)"}}"#)
    }
    static func splitHalf(_ text: String) -> (String, String) {
        let mid = text.index(text.startIndex, offsetBy: text.count / 2)
        return (String(text[..<mid]), String(text[mid...]))
    }
    static func json(_ body: String, status: Int = 200, headers: [String: String] = [:],
                     cookies: [HTTPCookiePair] = []) -> HTTPResponse {
        HTTPResponse(status: status, headers: ["Content-Type": "application/json"].merging(headers) { _, n in n },
                     cookies: cookies, body: Data(body.utf8))
    }
    static func routes(_ map: [String: HTTPResponse], base: Bool = false) -> StubTransport {
        let defaults: [String: HTTPResponse] = base ? ["/api/targets": needsProfile, "/api/shopping/periods": emptyPeriods] : [:]
        let table = defaults.merging(map) { _, override in override }
        return StubTransport { req in req.url.flatMap { table[$0.path] } ?? notFound() }
    }
    static func targetsObj(id: String, train: (Int, Int, Int, Int), rest: (Int, Int, Int, Int)) -> String {
        let t = #"{"kcal":\#(train.0),"protein":\#(train.1),"carbs":\#(train.2),"fat":\#(train.3)}"#
        let r = #"{"kcal":\#(rest.0),"protein":\#(rest.1),"carbs":\#(rest.2),"fat":\#(rest.3)}"#
        return #"{"id":"\#(id)","mode":"grams","raisedToFloor":false,"resolved":{"training":\#(t),"rest":\#(r)}}"#
    }
    static func targetsReady(id: String, train: (Int, Int, Int, Int), rest: (Int, Int, Int, Int)) -> String {
        #"{"status":"ready","target":\#(targetsObj(id: id, train: train, rest: rest))}"#
    }
    static func todayJSON(date: String, status: String = "needs_profile", target: String = "null",
                          waterCups: Int? = nil, zone: String? = nil, meals: String = "[]") -> String {
        let z = zone.map { #","zone":"\#($0)""# } ?? ""
        let w = waterCups.map { #","water":{"cups":\#($0),"rev":1}"# } ?? ""
        return #"{"date":"\#(date)"\#(z),"status":"\#(status)","target":\#(target)\#(w),"meals":\#(meals)}"#
    }
    static func dynamicJSON(status: String, date: String = "2026-12-12", baseline: (Int, Int, Int, Int) = (2100, 160, 210, 68),
                            dynamic: String = "null", delta: String = "null", loadKcal: String = "500") -> String {
        let b = #"{"kcal":\#(baseline.0),"protein":\#(baseline.1),"carbs":\#(baseline.2),"fat":\#(baseline.3)}"#
        let ex = #"{"sessions":1,"minutes":45,"addedKcal":200,"loadKcal":\#(loadKcal),"expectedKcal":300}"#
        let drv = #"[{"kind":"exercise","label":"1 session, 45 min","deltaKcal":100,"detail":"Logged sessions count once."}]"#
        return #"{"version":"liquid-1.0.0","date":"\#(date)","status":"\#(status)","mode":"balanced","baseline":\#(b),"#
            + #""dynamic":\#(dynamic),"delta":\#(delta),"band":null,"preview":null,"recoveryState":"steady","#
            + #""dominantModality":"strength","exercise":\#(ex),"week":{"days":[],"rollKcal":0,"loggedDays":5},"#
            + #""drivers":\#(drv),"summary":"Status \#(status)"}"#
    }
    static func mcpReply(id: Int, result: String) -> HTTPResponse {
        let esc = String(decoding: try! JSONEncoder().encode(result), as: UTF8.self)
        return json(#"{"jsonrpc":"2.0","id":\#(id),"result":{"content":[{"type":"text","text":\#(esc)}],"isError":false}}"#)
    }
    static func handleMCP(_ req: URLRequest, onTool: (String, Int) -> HTTPResponse?) throws -> HTTPResponse {
        let body = try JSONValue.parse(req.httpBody ?? Data())
        let id = body["id"]?.intValue ?? 1
        return switch body["method"]?.stringValue ?? "" {
        case "initialize": json(#"{"jsonrpc":"2.0","id":\#(id),"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}}}}"#)
        case "notifications/initialized": HTTPResponse(status: 202, body: Data())
        default: onTool(body["params"]?["name"]?.stringValue ?? "", id) ?? HTTPResponse(status: 400, body: Data())
        }
    }
    static func sseTransport(status: Int = 200, contentType: String = "text/event-stream", delayAfterFirstMs: Int? = nil,
                             events: @escaping @Sendable (RunAgentInput) -> [String]) -> StubTransport {
        StubTransport(handler: { _ in HTTPResponse(status: status, body: Data()) }, streamHandler: { req in
            let lines = events(try JSONDecoder().decode(RunAgentInput.self, from: req.httpBody ?? Data()))
            return (status, ["Content-Type": contentType], AsyncThrowingStream { cont in Task {
                for (i, line) in lines.enumerated() {
                    if let delayAfterFirstMs, i == 1 { try? await Task.sleep(for: .milliseconds(delayAfterFirstMs)) }
                    cont.yield(line); if contentType == "text/event-stream" { cont.yield("") }
                }
                cont.finish()
            } })
        })
    }
    static func jsonBody(of req: URLRequest) throws -> JSONValue { try JSONValue.parse(try #require(req.httpBody)) }
    static func firstBody(_ reqs: [URLRequest], _ path: String) throws -> JSONValue {
        try jsonBody(of: try #require(reqs.first { $0.url?.path == path }))
    }
    static func queryMap(of url: URL) -> [String: String] {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        return Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value ?? "") })
    }
    static func makeClient(baseURL: URL, accountId: String = "u1", secrets: any SecretStore, transport: any HTTPTransport,
                           cookieCoordinator: CookieRefreshCoordinator? = nil,
                           onCookiesRefreshed: (@Sendable (String) -> Void)? = nil) -> MealAPIClient {
        let cfg = MealServerConfig(baseURL: baseURL, accountId: accountId)
        return cookieCoordinator.map { MealAPIClient(config: cfg, transport: transport, secrets: secrets, cookieCoordinator: $0) }
            ?? MealAPIClient(config: cfg, transport: transport, secrets: secrets, onCookiesRefreshed: onCookiesRefreshed)
    }
}
