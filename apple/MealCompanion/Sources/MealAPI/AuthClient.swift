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
public struct SignedInSession: Sendable, Hashable {
    public var serverURL: URL, accountId: String, cookieHeader: String
    public init(serverURL: URL, accountId: String, cookieHeader: String) {
        (self.serverURL, self.accountId, self.cookieHeader) = (serverURL, accountId, cookieHeader)
    }
}
public typealias AuthSignInResult = SignedInSession
public struct PKCEPair: Sendable, Equatable {
    public let verifier: String, challenge: String
    public init(verifier: String, challenge: String) { (self.verifier, self.challenge) = (verifier, challenge) }
    public static func generate() -> PKCEPair {
        var bytes = [UInt8](repeating: 0, count: 32)
        #if canImport(Security)
        let ok = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess
        #else
        let ok = false
        #endif
        if !ok { var rng = SystemRandomNumberGenerator(); for i in bytes.indices { bytes[i] = .random(in: 0...255, using: &rng) } }
        let verifier = base64URLEncode(Data(bytes))
        return PKCEPair(verifier: verifier, challenge: s256Challenge(for: verifier))
    }
    public static func s256Challenge(for verifier: String) -> String { base64URLEncode(Data(SHA256.hash(data: Data(verifier.utf8)))) }
    static func base64URLEncode(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}
public enum SupabaseSessionCookieParser {
    public static func extractUserId(from cookies: [HTTPCookie]) -> String? { extractUserId(from: pairs(from: cookies)) }
    public static func cookieHeader(from cookies: [HTTPCookie]) -> String { cookieHeader(from: pairs(from: cookies)) }
    public static func cookieHeader(from pairs: [HTTPCookiePair]) -> String {
        deduplicated(pairs).map { "\($0.name)=\($0.value)" }.joined(separator: "; ")
    }
    public static func extractUserId(from pairs: [HTTPCookiePair]) -> String? {
        var singles: [String: String] = [:], chunks: [String: [(Int, String)]] = [:], order: [String] = []
        for p in deduplicated(pairs) {
            guard let base = authTokenBase(for: p.name) else { continue }
            if !order.contains(base) { order.append(base) }
            if p.name == base { singles[base] = p.value }
            else if let i = Int(p.name.dropFirst(base.count + 1)) { chunks[base, default: []].append((i, p.value)) }
        }
        for base in order {
            if let s = singles[base], let id = extractUserId(fromSessionPayload: s) { return id }
            if let parts = chunks[base], !parts.isEmpty,
               let id = extractUserId(fromSessionPayload: parts.sorted { $0.0 < $1.0 }.map(\.1).joined()) { return id }
        }
        return nil }
    public static func parseCookieHeader(_ header: String?) -> [HTTPCookiePair] {
        guard let header, !header.isEmpty else { return [] }
        return deduplicated(header.split(separator: ";").compactMap { part in
            let t = part.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let eq = t.firstIndex(of: "=") else { return nil }
            let k = t[..<eq].trimmingCharacters(in: .whitespacesAndNewlines)
            let v = t[t.index(after: eq)...].trimmingCharacters(in: .whitespacesAndNewlines)
            return k.isEmpty || v.isEmpty ? nil : HTTPCookiePair(name: k, value: v)
        })
    }
    public static func authTokenBase(for name: String) -> String? {
        guard name.hasPrefix("sb-") else { return nil }
        if name.hasSuffix("-auth-token") { return name }
        guard let dot = name.lastIndex(of: ".") else { return nil }
        let base = String(name[..<dot]), suffix = name[name.index(after: dot)...]
        return base.hasPrefix("sb-") && base.hasSuffix("-auth-token") && !suffix.isEmpty
            && suffix.allSatisfy({ $0.isASCII && $0.isNumber }) ? base : nil }
    public static func mergeSessionCookies(
        existingHeader: String?, responseCookies: [HTTPCookiePair], responseHeaders: [String: String],
        url: URL?, expectedAccountId: String?, now: Date = Date()
    ) -> String? {
        let incoming = responseCookies.isEmpty
            ? URLSessionTransport.cookies(from: responseHeaders, url: url, now: now) : deduplicated(responseCookies)
        let expired = URLSessionTransport.expiredCookieNames(from: responseHeaders, url: url, now: now)
        guard !incoming.isEmpty || !expired.isEmpty else { return nil }
        if let exp = expectedAccountId?.trimmingCharacters(in: .whitespacesAndNewlines),
           !exp.isEmpty, let id = extractUserId(from: incoming), id != exp { return nil }
        let names = Set(incoming.map(\.name)), bases = Set(incoming.compactMap { authTokenBase(for: $0.name) })
        let kept = parseCookieHeader(existingHeader).filter {
            !names.contains($0.name) && !expired.contains($0.name) && !(authTokenBase(for: $0.name).map(bases.contains) ?? false)
        }
        let merged = cookieHeader(from: kept + incoming)
        return merged.isEmpty || merged == (existingHeader ?? "") ? nil : merged }
    private static func pairs(from cookies: [HTTPCookie]) -> [HTTPCookiePair] {
        let now = Date()
        return cookies.compactMap { !$0.value.isEmpty && ($0.expiresDate.map { $0 > now } ?? true)
            ? HTTPCookiePair(name: $0.name, value: $0.value) : nil }
    }
    private static func deduplicated(_ pairs: [HTTPCookiePair]) -> [HTTPCookiePair] {
        var order: [String] = [], latest: [String: String] = [:]
        for p in pairs {
            let k = p.name.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !k.isEmpty, !p.value.isEmpty else { continue }
            if latest[k] == nil { order.append(k) }; latest[k] = p.value }
        return order.compactMap { k in latest[k].map { HTTPCookiePair(name: k, value: $0) } }
    }
    private static func extractUserId(fromSessionPayload raw: String) -> String? {
        guard let j = decodeSessionJSON(raw) else { return nil }
        if let id = j["user"]?["id"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !id.isEmpty { return id }
        return (j["access_token"]?.stringValue ?? j.arrayValue?.first?.stringValue).flatMap(extractJWTSubject)
    }
    private static func decodeSessionJSON(_ raw: String) -> JSONValue? {
        let t = raw.trimmingCharacters(in: .whitespacesAndNewlines); guard !t.isEmpty else { return nil }
        let cands = t.removingPercentEncoding.flatMap { $0 != t ? [t, $0] : nil } ?? [t]
        for c in cands {
            if c.hasPrefix("base64-"), let d = decodeBase64URL(String(c.dropFirst(7))), let p = try? JSONValue.parse(d) { return p }
            if let p = try? JSONValue.parse(Data(c.utf8)) { return p }
            if !c.hasPrefix("base64-"), let d = decodeBase64URL(c), let p = try? JSONValue.parse(d) { return p }
        }
        return nil }
    private static func extractJWTSubject(_ jwt: String) -> String? {
        let segs = jwt.split(separator: ".", omittingEmptySubsequences: false)
        guard segs.count >= 2, let d = decodeBase64URL(String(segs[1])), let p = try? JSONValue.parse(d),
              let sub = p["sub"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !sub.isEmpty else { return nil }
        return sub }
    static func decodeBase64URL(_ input: String) -> Data? {
        let c = input.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        return [0: "", 2: "==", 3: "="][c.count % 4].flatMap { Data(base64Encoded: c + $0) }
    }
}
public struct MealAuthClient: Sendable {
    private static let badURL = "Use an https address (http only for localhost)"
    private let transport: any HTTPTransport
    public init(transport: any HTTPTransport = URLSessionTransport()) { self.transport = transport }
    public func googleStartURL(baseURL: URL, codeChallenge: String) throws -> URL {
        let valid = try NetUtil.validatedBaseURL(baseURL, errorMessage: Self.badURL)
        let challenge = try nonEmpty(codeChallenge, "Missing PKCE code challenge.")
        var c = URLComponents(url: valid.appending(path: Endpoints.authGoogle), resolvingAgainstBaseURL: false)
        c?.queryItems = [URLQueryItem(name: "native", value: "1"), URLQueryItem(name: "code_challenge", value: challenge)]
        guard let url = c?.url else { throw MealAPIError.notConfigured(Self.badURL) }
        return url }
    public func exchangeOAuthCode(baseURL: URL, code: String, codeVerifier: String) async throws -> SignedInSession {
        try await postSession(baseURL: baseURL, path: Endpoints.authExchange, allowBodyUserId: true, body: [
            "code": .string(try nonEmpty(code, "Google sign-in did not return an authorization code.")),
            "codeVerifier": .string(try nonEmpty(codeVerifier, "Missing PKCE code verifier.")),])
    }
    public func sendEmailCode(baseURL: URL, email: String) async throws {
        _ = try await postJSON(baseURL: baseURL, path: Endpoints.authOTP,
                               body: ["email": .string(try nonEmpty(email, "Enter your email address.")), "create": true])
    }
    public func verifyEmailCode(baseURL: URL, email: String, code: String) async throws -> SignedInSession {
        let cleanEmail = try nonEmpty(email, "Enter your email address.")
        let cleanCode = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (6...10).contains(cleanCode.count), cleanCode.allSatisfy({ $0.isASCII && $0.isNumber }) else {
            throw MealAPIError.decoding("Enter the 6-digit code from your email.")
        }
        return try await postSession(baseURL: baseURL, path: Endpoints.authVerify,
                                     body: ["email": .string(cleanEmail), "code": .string(cleanCode)])
    }
    public func signInWithPassword(baseURL: URL, email: String, password: String) async throws -> SignedInSession {
        let cleanEmail = try nonEmpty(email, "Enter your email address.")
        guard !password.isEmpty else { throw MealAPIError.decoding("Enter your password.") }
        return try await postSession(baseURL: baseURL, path: Endpoints.authPassword,
                                     body: ["email": .string(cleanEmail), "password": .string(password)])
    }
    private func nonEmpty(_ raw: String, _ message: String) throws -> String {
        let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { throw MealAPIError.decoding(message) }
        return clean }
    private func postJSON(baseURL: URL, path: String, body: JSONValue) async throws -> (URL, HTTPResponse) {
        let url = try NetUtil.validatedBaseURL(baseURL, errorMessage: Self.badURL).appending(path: path)
        var req = URLRequest(url: url); req.httpMethod = "POST"; req.httpShouldHandleCookies = false
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type"); req.httpBody = body.data()
        let res = try await NetUtil.send(req, via: transport)
        guard (200..<300).contains(res.status) else { throw MealAPIClient.httpError(from: res, fallbackMessage: "Sign-in failed.") }
        return (url, res)
    }
    private func postSession(baseURL: URL, path: String, allowBodyUserId: Bool = false, body: JSONValue) async throws -> SignedInSession {
        let (url, res) = try await postJSON(baseURL: baseURL, path: path, body: body)
        let pairs = res.cookies.isEmpty ? URLSessionTransport.cookies(from: res.headers, url: url) : res.cookies
        let header = SupabaseSessionCookieParser.cookieHeader(from: pairs)
        let missing = "Sign-in succeeded, but the server did not return a readable session cookie."
        guard !header.isEmpty else { throw MealAPIError.decoding(missing) }
        var userId = SupabaseSessionCookieParser.extractUserId(from: pairs)
        if userId == nil && allowBodyUserId,
           let id = (try? JSONValue.parse(res.body))?["userId"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines),
           !id.isEmpty { userId = id }
        guard let userId else { throw MealAPIError.decoding(missing) }
        return SignedInSession(serverURL: baseURL, accountId: userId, cookieHeader: header)
    }
}
