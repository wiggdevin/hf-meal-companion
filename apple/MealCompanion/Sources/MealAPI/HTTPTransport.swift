import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
public struct HTTPCookiePair: Sendable, Hashable, Codable {
    public var name: String, value: String
    public init(name: String, value: String) { (self.name, self.value) = (name, value) }
}
public struct HTTPResponse: Sendable {
    public var status: Int, headers: [String: String], cookies: [HTTPCookiePair], body: Data
    public init(status: Int, headers: [String: String] = [:], cookies: [HTTPCookiePair] = [], body: Data) {
        (self.status, self.headers, self.cookies, self.body) = (status, headers, cookies, body)
    }
    public func header(_ name: String) -> String? {
        headers.first { $0.key.caseInsensitiveCompare(name) == .orderedSame }?.value }
}
public protocol HTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> HTTPResponse
    func lines(_ request: URLRequest) async throws -> (status: Int, headers: [String: String], lines: AsyncThrowingStream<String, Error>)
}
public struct URLSessionTransport: HTTPTransport {
    private let session: URLSession
    public init(session: URLSession = .shared) { self.session = session }
    public func send(_ request: URLRequest) async throws -> HTTPResponse {
        let (data, res) = try await session.data(for: request)
        guard let http = res as? HTTPURLResponse else { throw MealAPIError.transport("not an HTTP response") }
        let hdrs = Self.headers(http)
        let cookies = Self.cookies(from: hdrs, url: http.url ?? request.url)
        return HTTPResponse(status: http.statusCode, headers: hdrs, cookies: cookies, body: data)
    }
    public func lines(_ request: URLRequest) async throws -> (
        status: Int, headers: [String: String], lines: AsyncThrowingStream<String, Error>
    ) {
        let (bytes, res) = try await session.bytes(for: request)
        guard let http = res as? HTTPURLResponse else { throw MealAPIError.transport("not an HTTP response") }
        let stream = AsyncThrowingStream<String, Error> { cont in
            let task = Task {
                do {
                    var buf = Data()
                    for try await byte in bytes {
                        if byte == UInt8(ascii: "\n") {
                            var line = String(decoding: buf, as: UTF8.self)
                            if line.hasSuffix("\r") { line.removeLast() }
                            cont.yield(line); buf.removeAll(keepingCapacity: true)
                        } else { buf.append(byte) }
                    }
                    if !buf.isEmpty { cont.yield(String(decoding: buf, as: UTF8.self)) }
                    cont.finish()
                } catch { cont.finish(throwing: error) }
            }
            cont.onTermination = { @Sendable _ in task.cancel() }
        }
        return (http.statusCode, Self.headers(http), stream)
    }
    private static func headers(_ http: HTTPURLResponse) -> [String: String] {
        Dictionary(uniqueKeysWithValues: http.allHeaderFields.map { (String(describing: $0.key), String(describing: $0.value)) })
    }
    public static func cookies(from headers: [String: String], url: URL?, now: Date = Date()) -> [HTTPCookiePair] {
        parsedCookies(from: headers, url: url).filter { !$0.value.isEmpty && ($0.expiresDate.map { $0 > now } ?? true) }
            .map { HTTPCookiePair(name: $0.name, value: $0.value) }
    }
    public static func expiredCookieNames(from headers: [String: String], url: URL?, now: Date = Date()) -> Set<String> {
        Set(parsedCookies(from: headers, url: url).filter { $0.value.isEmpty || ($0.expiresDate.map { $0 <= now } ?? false) }.map(\.name))
    }
    private static func parsedCookies(from headers: [String: String], url: URL?) -> [HTTPCookie] {
        guard let url else { return [] }
        var out: [String: String] = [:]
        for (k, v) in headers {
            if k.caseInsensitiveCompare("Set-Cookie") == .orderedSame {
                out["Set-Cookie"] = out["Set-Cookie"].flatMap { $0.isEmpty ? nil : "\($0), \(v)" } ?? v
            } else { out[k] = v }
        }
        return out.isEmpty ? [] : HTTPCookie.cookies(withResponseHeaderFields: out, for: url)
    }
}
public enum MealAPIError: Error, LocalizedError, Sendable, Hashable, CustomStringConvertible {
    public static let jadasQualityGateMessage = "Sorry, this message does not meet JADOS standards. Try rephrasing your message."
    case notConfigured(String), notSignedIn(SecretKind), http(status: Int, code: String, message: String)
    case jadasQualityGate(String), notDeployed(String), decoding(String), transport(String)
    public var description: String { userMessage() }
    public var errorDescription: String? { description }
    public func userMessage(subject: String? = nil, fallback: String? = nil) -> String {
        UserErrorFormatter.formatAPIError(self, subject: subject, fallback: fallback)
    }
    public var isAuthFailure: Bool { if case .http(401, _, _) = self { true } else { false } }
    public var isConflict: Bool { if case .http(409, _, _) = self { true } else { false } }
    public var isMCPAuthFailure: Bool {
        if case .http(401, let c, let m) = self { return c == "mcp_http" || c == "mcp_unauthorized" || m == "MCP token rejected" }
        return false }
    public var isJadasQualityGate: Bool {
        if case .jadasQualityGate = self { return true }
        if case .http(422, "jadas_quality_gate", _) = self { return true }; return false }
    public var isRetryable: Bool {
        switch self {
        case .transport: true; case .http(let s, _, _): s == 429 || s >= 500; default: false }
    }
}
enum NetUtil {
    static let encoder: JSONEncoder = { let e = JSONEncoder(); e.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]; return e }()
    static let decoder = JSONDecoder()
    static func validatedBaseURL(_ url: URL, errorMessage: String) throws -> URL {
        guard let s = url.scheme?.lowercased(), let h = url.host?.lowercased(), !h.isEmpty,
              s == "https" || (s == "http" && (h == "localhost" || h == "127.0.0.1")) else {
            throw MealAPIError.notConfigured(errorMessage)
        }
        return url }
    static func send(_ request: URLRequest, via transport: any HTTPTransport) async throws -> HTTPResponse {
        do { return try await transport.send(request) }
        catch let e as MealAPIError { throw e }
        catch { throw MealAPIError.transport(error.localizedDescription) }
    }
}
