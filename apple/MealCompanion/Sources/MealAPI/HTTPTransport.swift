import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// One parsed HTTP cookie name/value pair returned by a server response.
public struct HTTPCookiePair: Sendable, Hashable, Codable {
    public var name: String
    public var value: String

    public init(name: String, value: String) {
        self.name = name
        self.value = value
    }
}

public struct HTTPResponse: Sendable {
    public var status: Int
    public var headers: [String: String]
    public var cookies: [HTTPCookiePair]
    public var body: Data

    public init(status: Int, headers: [String: String] = [:], cookies: [HTTPCookiePair] = [], body: Data) {
        self.status = status
        self.headers = headers
        self.cookies = cookies
        self.body = body
    }

    public func header(_ name: String) -> String? {
        headers.first { $0.key.caseInsensitiveCompare(name) == .orderedSame }?.value
    }
}

/// The network seam: tests inject a stub; the app uses URLSession.
public protocol HTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> HTTPResponse
    /// Streams the body line by line (for SSE).
    func lines(_ request: URLRequest) async throws -> (status: Int, headers: [String: String], lines: AsyncThrowingStream<String, Error>)
}

public struct URLSessionTransport: HTTPTransport {
    private let session: URLSession

    public init(session: URLSession = .shared) { self.session = session }

    public func send(_ request: URLRequest) async throws -> HTTPResponse {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw MealAPIError.transport("not an HTTP response") }
        let headerMap = Self.headers(http)
        let parsedCookies = Self.cookies(from: headerMap, url: http.url ?? request.url)
        return HTTPResponse(status: http.statusCode, headers: headerMap, cookies: parsedCookies, body: data)
    }

    public func lines(_ request: URLRequest) async throws -> (status: Int, headers: [String: String], lines: AsyncThrowingStream<String, Error>) {
        let (bytes, response) = try await session.bytes(for: request)
        guard let http = response as? HTTPURLResponse else { throw MealAPIError.transport("not an HTTP response") }
        let stream = AsyncThrowingStream<String, Error> { continuation in
            let task = Task {
                do {
                    // `AsyncLineSequence` drops empty lines, which SSE needs as frame ends, so split by hand.
                    var buffer = Data()
                    for try await byte in bytes {
                        if byte == UInt8(ascii: "\n") {
                            var line = String(decoding: buffer, as: UTF8.self)
                            if line.hasSuffix("\r") { line.removeLast() }
                            continuation.yield(line)
                            buffer.removeAll(keepingCapacity: true)
                        } else {
                            buffer.append(byte)
                        }
                    }
                    if !buffer.isEmpty { continuation.yield(String(decoding: buffer, as: UTF8.self)) }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { @Sendable _ in task.cancel() }
        }
        return (http.statusCode, Self.headers(http), stream)
    }

    private static func headers(_ http: HTTPURLResponse) -> [String: String] {
        var out: [String: String] = [:]
        for (key, value) in http.allHeaderFields {
            out[String(describing: key)] = String(describing: value)
        }
        return out
    }

    /// Parses combined `Set-Cookie` headers with Foundation's `HTTPCookie` parser so chunked
    /// Supabase cookies (`sb-*-auth-token.0`, `.1`, …) and dates with commas stay intact.
    public static func cookies(from headers: [String: String], url: URL?, now: Date = Date()) -> [HTTPCookiePair] {
        guard let url else { return [] }
        return HTTPCookie.cookies(withResponseHeaderFields: headers, for: url)
            .filter { cookie in
                guard !cookie.value.isEmpty else { return false }
                if let expires = cookie.expiresDate, expires <= now { return false }
                return true
            }
            .map { HTTPCookiePair(name: $0.name, value: $0.value) }
    }
}

public enum MealAPIError: Error, Sendable, Hashable, CustomStringConvertible {
    case notConfigured(String)
    case notSignedIn(SecretKind)
    case http(status: Int, code: String, message: String)
    /// A route from the Lane 3/4 plan that this server does not have yet.
    case notDeployed(String)
    case decoding(String)
    case transport(String)

    public var description: String {
        switch self {
        case .notConfigured(let what): "Not set up: \(what)."
        case .notSignedIn(let kind): "No \(kind.title) saved on this device."
        case .http(let status, let code, let message): "Server answered \(status) \(code): \(message)"
        case .notDeployed(let path): "\(path) is not on this server yet."
        case .decoding(let detail): "Unexpected answer: \(detail)"
        case .transport(let detail): "Network error: \(detail)"
        }
    }

    /// Worth retrying later from the offline queue.
    public var isRetryable: Bool {
        switch self {
        case .transport: true
        case .http(let status, _, _): status == 429 || status >= 500
        default: false
        }
    }
}
