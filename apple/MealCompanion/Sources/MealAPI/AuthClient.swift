import Foundation
import MealCore
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// A verified sign-in result ready to persist into settings and Keychain.
public struct SignedInSession: Sendable, Hashable {
    public var serverURL: URL
    public var accountId: String
    public var cookieHeader: String

    public init(serverURL: URL, accountId: String, cookieHeader: String) {
        self.serverURL = serverURL
        self.accountId = accountId
        self.cookieHeader = cookieHeader
    }
}

/// Pure parser for Supabase SSR auth session cookies (`sb-*-auth-token` and chunked `.0`, `.1`, …).
public enum SupabaseSessionCookieParser {
    /// Extracts the Supabase `user.id` (or JWT `access_token` `sub` claim) from `HTTPCookie` values.
    public static func extractUserId(from cookies: [HTTPCookie]) -> String? {
        let now = Date()
        let pairs = cookies.compactMap { cookie -> HTTPCookiePair? in
            guard !cookie.value.isEmpty else { return nil }
            if let expires = cookie.expiresDate, expires <= now { return nil }
            return HTTPCookiePair(name: cookie.name, value: cookie.value)
        }
        return extractUserId(from: pairs)
    }

    /// Extracts the Supabase `user.id` (or JWT `access_token` `sub` claim) from cookie name/value pairs.
    public static func extractUserId(from pairs: [HTTPCookiePair]) -> String? {
        let nonEmpty = deduplicated(pairs)
        var singles: [String: String] = [:]
        var chunks: [String: [(index: Int, value: String)]] = [:]
        var baseOrder: [String] = []

        func recordBase(_ base: String) {
            if !baseOrder.contains(base) { baseOrder.append(base) }
        }

        for pair in nonEmpty {
            guard pair.name.hasPrefix("sb-") else { continue }
            if pair.name.hasSuffix("-auth-token") {
                recordBase(pair.name)
                singles[pair.name] = pair.value
            } else if let dotIndex = pair.name.lastIndex(of: ".") {
                let base = String(pair.name[..<dotIndex])
                let suffix = String(pair.name[pair.name.index(after: dotIndex)...])
                if base.hasPrefix("sb-"), base.hasSuffix("-auth-token"),
                   !suffix.isEmpty, suffix.allSatisfy(\.isASCII), suffix.allSatisfy(\.isNumber),
                   let chunkNum = Int(suffix) {
                    recordBase(base)
                    chunks[base, default: []].append((chunkNum, pair.value))
                }
            }
        }

        for base in baseOrder {
            if let singleValue = singles[base], let userId = extractUserId(fromSessionPayload: singleValue) {
                return userId
            }
            if let parts = chunks[base], !parts.isEmpty {
                let joined = parts.sorted { $0.index < $1.index }.map(\.value).joined()
                if let userId = extractUserId(fromSessionPayload: joined) {
                    return userId
                }
            }
        }
        return nil
    }

    /// Builds a clean HTTP `Cookie` header (`name=value; ...`) from `HTTPCookie` instances.
    public static func cookieHeader(from cookies: [HTTPCookie]) -> String {
        let now = Date()
        let pairs = cookies.compactMap { cookie -> HTTPCookiePair? in
            guard !cookie.value.isEmpty else { return nil }
            if let expires = cookie.expiresDate, expires <= now { return nil }
            return HTTPCookiePair(name: cookie.name, value: cookie.value)
        }
        return cookieHeader(from: pairs)
    }

    /// Builds a clean HTTP `Cookie` header (`name=value; ...`) from cookie name/value pairs.
    public static func cookieHeader(from pairs: [HTTPCookiePair]) -> String {
        deduplicated(pairs)
            .map { "\($0.name)=\($0.value)" }
            .joined(separator: "; ")
    }

    // MARK: Internals

    private static func deduplicated(_ pairs: [HTTPCookiePair]) -> [HTTPCookiePair] {
        var order: [String] = []
        var latest: [String: String] = [:]
        for pair in pairs {
            let name = pair.name.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty, !pair.value.isEmpty else { continue }
            if latest[name] == nil { order.append(name) }
            latest[name] = pair.value
        }
        return order.compactMap { name in
            latest[name].map { HTTPCookiePair(name: name, value: $0) }
        }
    }

    private static func extractUserId(fromSessionPayload raw: String) -> String? {
        guard let json = decodeSessionJSON(raw) else { return nil }

        // 1. Standard Supabase session object: `{ "user": { "id": "<uuid>" }, "access_token": "..." }`
        if let id = json["user"]?["id"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines),
           !id.isEmpty {
            return id
        }

        // 2. JWT `access_token` `sub` claim (object or legacy array format).
        let accessToken = json["access_token"]?.stringValue ?? json.arrayValue?.first?.stringValue
        if let accessToken, let sub = extractJWTSubject(accessToken) {
            return sub
        }

        return nil
    }

    private static func decodeSessionJSON(_ raw: String) -> JSONValue? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        var candidates: [String] = [trimmed]
        if let percentDecoded = trimmed.removingPercentEncoding, percentDecoded != trimmed {
            candidates.append(percentDecoded)
        }

        for candidate in candidates {
            if candidate.hasPrefix("base64-") {
                let encoded = String(candidate.dropFirst("base64-".count))
                if let data = decodeBase64URL(encoded), let parsed = try? JSONValue.parse(data) {
                    return parsed
                }
            }
            if let parsed = try? JSONValue.parse(Data(candidate.utf8)) {
                return parsed
            }
            if !candidate.hasPrefix("base64-"),
               let data = decodeBase64URL(candidate),
               let parsed = try? JSONValue.parse(data) {
                return parsed
            }
        }
        return nil
    }

    private static func extractJWTSubject(_ jwt: String) -> String? {
        let segments = jwt.split(separator: ".", omittingEmptySubsequences: false)
        guard segments.count >= 2 else { return nil }
        guard let payloadData = decodeBase64URL(String(segments[1])),
              let payload = try? JSONValue.parse(payloadData),
              let sub = payload["sub"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines),
              !sub.isEmpty else {
            return nil
        }
        return sub
    }

    static func decodeBase64URL(_ input: String) -> Data? {
        let cleaned = input
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        let remainder = cleaned.count % 4
        let padded: String
        if remainder == 0 {
            padded = cleaned
        } else if remainder == 2 {
            padded = cleaned + "=="
        } else if remainder == 3 {
            padded = cleaned + "="
        } else {
            return nil
        }
        return Data(base64Encoded: padded)
    }
}

/// Native sign-in client for `/api/auth/otp`, `/api/auth/verify`, and `/api/auth/password`.
public struct MealAuthClient: Sendable {
    private let transport: any HTTPTransport

    public init(transport: any HTTPTransport = URLSessionTransport()) {
        self.transport = transport
    }

    /// Sends a 6-digit email sign-in code (`POST /api/auth/otp`).
    public func sendEmailCode(baseURL: URL, email: String) async throws {
        let cleanEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanEmail.isEmpty else {
            throw MealAPIError.decoding("Enter your email address.")
        }
        struct Body: Encodable {
            var email: String
            var create: Bool
        }
        _ = try await postJSON(baseURL: baseURL, path: "/api/auth/otp",
                               body: Body(email: cleanEmail, create: false))
    }

    /// Verifies an emailed code and returns the parsed Supabase session (`POST /api/auth/verify`).
    public func verifyEmailCode(baseURL: URL, email: String, code: String) async throws -> SignedInSession {
        let cleanEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanCode = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanEmail.isEmpty else {
            throw MealAPIError.decoding("Enter your email address.")
        }
        guard (6...10).contains(cleanCode.count), cleanCode.allSatisfy(\.isASCII), cleanCode.allSatisfy(\.isNumber) else {
            throw MealAPIError.decoding("Enter the 6-digit code from your email.")
        }
        struct Body: Encodable {
            var email: String
            var code: String
        }
        let (url, response) = try await postJSON(baseURL: baseURL, path: "/api/auth/verify",
                                                 body: Body(email: cleanEmail, code: cleanCode))
        return try parseSession(from: response, requestURL: url, baseURL: baseURL)
    }

    /// Signs in with email and password and returns the parsed Supabase session (`POST /api/auth/password`).
    public func signInWithPassword(baseURL: URL, email: String, password: String) async throws -> SignedInSession {
        let cleanEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanEmail.isEmpty else {
            throw MealAPIError.decoding("Enter your email address.")
        }
        guard !password.isEmpty else {
            throw MealAPIError.decoding("Enter your password.")
        }
        struct Body: Encodable {
            var email: String
            var password: String
        }
        let (url, response) = try await postJSON(baseURL: baseURL, path: "/api/auth/password",
                                                 body: Body(email: cleanEmail, password: password))
        return try parseSession(from: response, requestURL: url, baseURL: baseURL)
    }

    // MARK: Internals

    private func postJSON<Body: Encodable>(baseURL: URL, path: String, body: Body) async throws -> (URL, HTTPResponse) {
        let url = baseURL.appending(path: path)
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.httpShouldHandleCookies = false
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try MealAPIClient.encoder.encode(body)

        let response: HTTPResponse
        do {
            response = try await transport.send(request)
        } catch let error as MealAPIError {
            throw error
        } catch {
            throw MealAPIError.transport(error.localizedDescription)
        }

        guard (200..<300).contains(response.status) else {
            let json = try? JSONValue.parse(response.body)
            let code = json?["error"]?.stringValue ?? json?["code"]?.stringValue ?? "http_\(response.status)"
            let message = json?["message"]?.stringValue ?? "Sign-in failed."
            throw MealAPIError.http(status: response.status, code: code, message: message)
        }
        return (url, response)
    }

    private func parseSession(from response: HTTPResponse, requestURL: URL, baseURL: URL) throws -> SignedInSession {
        let pairs = response.cookies.isEmpty
            ? URLSessionTransport.cookies(from: response.headers, url: requestURL)
            : response.cookies
        let cookieHeader = SupabaseSessionCookieParser.cookieHeader(from: pairs)
        guard !cookieHeader.isEmpty,
              let userId = SupabaseSessionCookieParser.extractUserId(from: pairs) else {
            throw MealAPIError.decoding("Sign-in succeeded, but the server did not return a readable session cookie.")
        }
        return SignedInSession(serverURL: baseURL, accountId: userId, cookieHeader: cookieHeader)
    }
}
