import Foundation
import MealCore
#if canImport(CryptoKit)
import CryptoKit
#endif
#if canImport(Security)
import Security
#endif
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

public typealias AuthSignInResult = SignedInSession

/// RFC 7636 PKCE verifier + S256 challenge pair for native OAuth sign-in.
public struct PKCEPair: Sendable, Equatable {
    public let verifier: String
    public let challenge: String

    public init(verifier: String, challenge: String) {
        self.verifier = verifier
        self.challenge = challenge
    }

    /// Generates 32 cryptographically random bytes encoded as base64url (43 chars, no padding)
    /// and computes its S256 challenge.
    public static func generate() -> PKCEPair {
        var bytes = [UInt8](repeating: 0, count: 32)
        #if canImport(Security)
        let status = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        if status != errSecSuccess {
            fillSystemRandom(&bytes)
        }
        #else
        fillSystemRandom(&bytes)
        #endif
        let verifier = base64URLEncode(Data(bytes))
        return PKCEPair(verifier: verifier, challenge: s256Challenge(for: verifier))
    }

    /// Computes `BASE64URL-ENCODE(SHA256(ASCII(verifier)))` without `=` padding (RFC 7636 §4.2).
    public static func s256Challenge(for verifier: String) -> String {
        let digest = SHA256.hash(data: Data(verifier.utf8))
        return base64URLEncode(Data(digest))
    }

    private static func fillSystemRandom(_ bytes: inout [UInt8]) {
        var rng = SystemRandomNumberGenerator()
        for index in bytes.indices {
            bytes[index] = UInt8.random(in: 0...UInt8.max, using: &rng)
        }
    }

    static func base64URLEncode(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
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

    /// Parses an existing `Cookie` header (`name=value; name2=value2`) back into pairs.
    public static func parseCookieHeader(_ header: String?) -> [HTTPCookiePair] {
        guard let header, !header.isEmpty else { return [] }
        var pairs: [HTTPCookiePair] = []
        for rawPart in header.split(separator: ";") {
            let trimmed = rawPart.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let eq = trimmed.firstIndex(of: "=") else { continue }
            let name = String(trimmed[..<eq]).trimmingCharacters(in: .whitespacesAndNewlines)
            let value = String(trimmed[trimmed.index(after: eq)...]).trimmingCharacters(in: .whitespacesAndNewlines)
            guard !name.isEmpty, !value.isEmpty else { continue }
            pairs.append(HTTPCookiePair(name: name, value: value))
        }
        return deduplicated(pairs)
    }

    /// Returns the Supabase auth cookie base name (`sb-...-auth-token`) for single or `.N` chunk cookies.
    public static func authTokenBase(for cookieName: String) -> String? {
        guard cookieName.hasPrefix("sb-") else { return nil }
        if cookieName.hasSuffix("-auth-token") { return cookieName }
        if let dotIndex = cookieName.lastIndex(of: ".") {
            let base = String(cookieName[..<dotIndex])
            let suffix = String(cookieName[cookieName.index(after: dotIndex)...])
            if base.hasPrefix("sb-"), base.hasSuffix("-auth-token"),
               !suffix.isEmpty, suffix.allSatisfy(\.isASCII), suffix.allSatisfy(\.isNumber) {
                return base
            }
        }
        return nil
    }

    /// Merges newly received `Set-Cookie` cookies into an existing `Cookie` header, replacing any
    /// previous single or chunked `sb-*-auth-token` entries for refreshed bases and rejecting cross-account swaps.
    /// Returns nil if no update is needed or nothing valid changed.
    public static func mergeSessionCookies(
        existingHeader: String?,
        responseCookies: [HTTPCookiePair],
        responseHeaders: [String: String],
        url: URL?,
        expectedAccountId: String?,
        now: Date = Date()
    ) -> String? {
        let incoming = responseCookies.isEmpty
            ? URLSessionTransport.cookies(from: responseHeaders, url: url, now: now)
            : deduplicated(responseCookies)
        let expiredNames = URLSessionTransport.expiredCookieNames(from: responseHeaders, url: url, now: now)
        guard !incoming.isEmpty || !expiredNames.isEmpty else { return nil }

        if let expected = expectedAccountId?.trimmingCharacters(in: .whitespacesAndNewlines),
           !expected.isEmpty,
           let incomingUserId = extractUserId(from: incoming),
           incomingUserId != expected {
            return nil
        }

        let incomingNames = Set(incoming.map(\.name))
        let incomingAuthBases = Set(incoming.compactMap { authTokenBase(for: $0.name) })
        let existingPairs = parseCookieHeader(existingHeader)

        let keptExisting = existingPairs.filter { pair in
            if incomingNames.contains(pair.name) || expiredNames.contains(pair.name) {
                return false
            }
            if let base = authTokenBase(for: pair.name), incomingAuthBases.contains(base) {
                return false
            }
            return true
        }

        let mergedHeader = cookieHeader(from: keptExisting + incoming)
        guard !mergedHeader.isEmpty, mergedHeader != (existingHeader ?? "") else { return nil }
        return mergedHeader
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

/// Native sign-in client for `/api/auth/google`, `/api/auth/exchange`, `/api/auth/otp`, `/api/auth/verify`, and `/api/auth/password`.
public struct MealAuthClient: Sendable {
    private let transport: any HTTPTransport

    public init(transport: any HTTPTransport = URLSessionTransport()) {
        self.transport = transport
    }

    /// Builds `<server>/api/auth/google?native=1&code_challenge=<S256>` after validating https/localhost.
    public func googleStartURL(baseURL: URL, codeChallenge: String) throws -> URL {
        let validBase = try Self.validatedBaseURL(baseURL)
        let cleanChallenge = codeChallenge.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanChallenge.isEmpty else {
            throw MealAPIError.decoding("Missing PKCE code challenge.")
        }
        var components = URLComponents(url: validBase.appending(path: Endpoints.authGoogle), resolvingAgainstBaseURL: false)
        components?.queryItems = [
            URLQueryItem(name: "native", value: "1"),
            URLQueryItem(name: "code_challenge", value: cleanChallenge),
        ]
        guard let url = components?.url else {
            throw MealAPIError.notConfigured("Use an https address (http only for localhost)")
        }
        return url
    }

    /// Exchanges the PKCE OAuth authorization code for a Supabase cookie session (`POST /api/auth/exchange`).
    public func exchangeOAuthCode(baseURL: URL, code: String, codeVerifier: String) async throws -> SignedInSession {
        let validBase = try Self.validatedBaseURL(baseURL)
        let cleanCode = code.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanVerifier = codeVerifier.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanCode.isEmpty else {
            throw MealAPIError.decoding("Google sign-in did not return an authorization code.")
        }
        guard !cleanVerifier.isEmpty else {
            throw MealAPIError.decoding("Missing PKCE code verifier.")
        }
        struct Body: Encodable {
            var code: String
            var codeVerifier: String
        }
        let (url, response) = try await postJSON(baseURL: validBase, path: Endpoints.authExchange,
                                                 body: Body(code: cleanCode, codeVerifier: cleanVerifier))
        return try parseSession(from: response, requestURL: url, baseURL: validBase, allowBodyUserIdFallback: true)
    }

    /// Sends a 6-digit email sign-in code (`POST /api/auth/otp`), auto-creating an account if needed.
    public func sendEmailCode(baseURL: URL, email: String) async throws {
        let cleanEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanEmail.isEmpty else {
            throw MealAPIError.decoding("Enter your email address.")
        }
        struct Body: Encodable {
            var email: String
            var create: Bool
        }
        _ = try await postJSON(baseURL: baseURL, path: Endpoints.authOTP,
                               body: Body(email: cleanEmail, create: true))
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
        let (url, response) = try await postJSON(baseURL: baseURL, path: Endpoints.authVerify,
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
        let (url, response) = try await postJSON(baseURL: baseURL, path: Endpoints.authPassword,
                                                 body: Body(email: cleanEmail, password: password))
        return try parseSession(from: response, requestURL: url, baseURL: baseURL)
    }

    // MARK: Internals

    private static func validatedBaseURL(_ url: URL) throws -> URL {
        guard let scheme = url.scheme?.lowercased(), let host = url.host?.lowercased(), !host.isEmpty else {
            throw MealAPIError.notConfigured("Use an https address (http only for localhost)")
        }
        if scheme == "https" { return url }
        if scheme == "http", host == "localhost" || host == "127.0.0.1" { return url }
        throw MealAPIError.notConfigured("Use an https address (http only for localhost)")
    }

    private func postJSON<Body: Encodable>(baseURL: URL, path: String, body: Body) async throws -> (URL, HTTPResponse) {
        let validBase = try Self.validatedBaseURL(baseURL)
        let url = validBase.appending(path: path)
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
            let rawMsg = json?["message"]?.stringValue
            let retrySeconds = UserErrorFormatter.extractRetrySeconds(
                retryAfterSeconds: json?["retryAfterSeconds"]?.intValue,
                retryAfterHeader: response.header("Retry-After"),
                message: rawMsg
            )
            let message: String
            if response.status == 429 || code == "rate_limited" || code == "auth_rate_limited", let retrySeconds {
                message = "Try again in \(retrySeconds) s."
            } else {
                message = rawMsg ?? "Sign-in failed."
            }
            throw MealAPIError.http(status: response.status, code: code, message: message)
        }
        return (url, response)
    }

    private func parseSession(
        from response: HTTPResponse,
        requestURL: URL,
        baseURL: URL,
        allowBodyUserIdFallback: Bool = false
    ) throws -> SignedInSession {
        let pairs = response.cookies.isEmpty
            ? URLSessionTransport.cookies(from: response.headers, url: requestURL)
            : response.cookies
        let cookieHeader = SupabaseSessionCookieParser.cookieHeader(from: pairs)
        guard !cookieHeader.isEmpty else {
            throw MealAPIError.decoding("Sign-in succeeded, but the server did not return a readable session cookie.")
        }
        var userId = SupabaseSessionCookieParser.extractUserId(from: pairs)
        if userId == nil && allowBodyUserIdFallback {
            let json = try? JSONValue.parse(response.body)
            if let fallback = json?["userId"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines),
               !fallback.isEmpty {
                userId = fallback
            }
        }
        guard let userId else {
            throw MealAPIError.decoding("Sign-in succeeded, but the server did not return a readable session cookie.")
        }
        return SignedInSession(serverURL: baseURL, accountId: userId, cookieHeader: cookieHeader)
    }
}
