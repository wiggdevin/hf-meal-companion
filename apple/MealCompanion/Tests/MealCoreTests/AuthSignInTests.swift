import Foundation
import Testing
@testable import MealCore
@testable import MealAPI
@testable import MealPersistence
@testable import HealthKitBridge
@testable import HarvestUI

@Suite("Native Sign-In, Supabase Cookie Parsing & Token Provisioning")
struct AuthSignInTests {
    static func tempRoot() -> URL {
        FileManager.default.temporaryDirectory
            .appending(path: "meal-companion-auth-tests-\(UUID().uuidString)", directoryHint: .isDirectory)
    }

    static func base64URL(_ text: String) -> String {
        Data(text.utf8)
            .base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    static func makeCookie(name: String, value: String, domain: String = "example.com", expires: Date? = nil) -> HTTPCookie {
        var props: [HTTPCookiePropertyKey: Any] = [
            .name: name,
            .value: value,
            .domain: domain,
            .path: "/",
        ]
        if let expires { props[.expires] = expires }
        return HTTPCookie(properties: props)!
    }

    // MARK: Default server URL & optional AppSettings

    @Test("Default server URL is exported while AppSettings.serverURL remains optional")
    func defaultServerURL() {
        #expect(MealServerDefaults.defaultServerURL == "https://hf-meal-companion-git-feat-meal-c-fe39c1-devin-wiggins-projects.vercel.app")
        let empty = AppSettings()
        #expect(empty.serverURL == nil)
        #expect(empty.validatedServerURL == nil)
        let configured = AppSettings(serverURL: MealServerDefaults.defaultServerURL)
        #expect(configured.validatedServerURL?.scheme == "https")
    }

    // MARK: SupabaseSessionCookieParser

    @Test("Extracts user.id from single base64-prefixed sb-*-auth-token cookie")
    func singleBase64CookieUserId() {
        let userId = "11111111-2222-4333-8444-555555555555"
        let sessionJSON = #"{"access_token":"header.payload.sig","user":{"id":"\#(userId)"}}"#
        let value = "base64-" + Self.base64URL(sessionJSON)
        let cookie = Self.makeCookie(name: "sb-projref-auth-token", value: value)

        #expect(SupabaseSessionCookieParser.extractUserId(from: [cookie]) == userId)
        #expect(SupabaseSessionCookieParser.cookieHeader(from: [cookie]) == "sb-projref-auth-token=\(value)")
    }

    @Test("Extracts user.id from chunked sb-*-auth-token.0/.1/.2... sorted numerically")
    func chunkedBase64CookieUserId() {
        let userId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
        let padding = String(repeating: "x", count: 80)
        let sessionJSON = #"{"access_token":"a.b.c","pad":"\#(padding)","user":{"id":"\#(userId)"}}"#
        let encoded = "base64-" + Self.base64URL(sessionJSON)

        // Split into 12 chunks so index 10 & 11 verify numeric sorting (not lexicographical).
        let step = max(1, encoded.count / 12)
        var chunks: [HTTPCookie] = []
        var cursor = encoded.startIndex
        var idx = 0
        while cursor < encoded.endIndex {
            let next = encoded.index(cursor, offsetBy: step, limitedBy: encoded.endIndex) ?? encoded.endIndex
            chunks.append(Self.makeCookie(name: "sb-myproj-auth-token.\(idx)", value: String(encoded[cursor..<next])))
            cursor = next
            idx += 1
        }
        #expect(chunks.count >= 11)

        // Shuffle / reverse order to prove numeric index sorting works.
        let scrambled = Array(chunks.reversed())
        #expect(SupabaseSessionCookieParser.extractUserId(from: scrambled) == userId)
    }

    @Test("Falls back to JWT access_token sub claim when user.id is absent")
    func jwtSubFallback() {
        let sub = "99999999-8888-4777-8666-555555555555"
        let jwtHeader = Self.base64URL(#"{"alg":"HS256","typ":"JWT"}"#)
        let jwtPayload = Self.base64URL(#"{"sub":"\#(sub)","aud":"authenticated"}"#)
        let jwt = "\(jwtHeader).\(jwtPayload).signature"
        let sessionJSON = #"{"access_token":"\#(jwt)","refresh_token":"rt"}"#
        let value = "base64-" + Self.base64URL(sessionJSON)

        // Split across two chunks.
        let mid = value.index(value.startIndex, offsetBy: value.count / 2)
        let c0 = Self.makeCookie(name: "sb-demo-auth-token.0", value: String(value[..<mid]))
        let c1 = Self.makeCookie(name: "sb-demo-auth-token.1", value: String(value[mid...]))

        #expect(SupabaseSessionCookieParser.extractUserId(from: [c1, c0]) == sub)
    }

    @Test("Supports URL-encoded plain JSON cookie fallback and filters expired cookies")
    func urlEncodedJSONAndExpiredCookies() {
        let userId = "12345678-1234-4123-8123-123456789abc"
        let rawJSON = #"{"user":{"id":"\#(userId)"}}"#
        let percentEncoded = rawJSON.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed)!
        let liveCookie = Self.makeCookie(name: "sb-plain-auth-token", value: percentEncoded)
        let expiredCookie = Self.makeCookie(
            name: "sb-old-auth-token",
            value: "expired",
            expires: Date(timeIntervalSinceNow: -3600)
        )

        #expect(SupabaseSessionCookieParser.extractUserId(from: [expiredCookie, liveCookie]) == userId)
        #expect(SupabaseSessionCookieParser.cookieHeader(from: [expiredCookie, liveCookie]) == "sb-plain-auth-token=\(percentEncoded)")
    }

    // MARK: MealAuthClient

    @Test("sendEmailCode, verifyEmailCode, and signInWithPassword send exact wire bodies and parse cookies")
    func authClientSignInFlows() async throws {
        let baseURL = URL(string: "https://meal.example.com")!
        let userId = "44444444-5555-4666-8777-888888888888"
        let sessionJSON = #"{"access_token":"h.p.s","user":{"id":"\#(userId)"}}"#
        let fullValue = "base64-" + Self.base64URL(sessionJSON)
        let splitAt = fullValue.index(fullValue.startIndex, offsetBy: fullValue.count / 2)
        let part0 = String(fullValue[..<splitAt])
        let part1 = String(fullValue[splitAt...])

        let transport = StubTransport { req in
            switch req.url?.path {
            case "/api/auth/otp":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(#"{"ok":true}"#.utf8))
            case "/api/auth/verify":
                let setCookie = "sb-app-auth-token.0=\(part0); Path=/; HttpOnly; SameSite=Lax, sb-app-auth-token.1=\(part1); Path=/; HttpOnly; SameSite=Lax"
                return HTTPResponse(
                    status: 200,
                    headers: ["Content-Type": "application/json", "Set-Cookie": setCookie],
                    body: Data(#"{"ok":true}"#.utf8)
                )
            case "/api/auth/password":
                return HTTPResponse(
                    status: 200,
                    headers: ["Content-Type": "application/json"],
                    cookies: [
                        HTTPCookiePair(name: "sb-app-auth-token.0", value: part0),
                        HTTPCookiePair(name: "sb-app-auth-token.1", value: part1),
                    ],
                    body: Data(#"{"ok":true}"#.utf8)
                )
            default:
                return HTTPResponse(status: 404, body: Data())
            }
        }

        let auth = MealAuthClient(transport: transport)
        try await auth.sendEmailCode(baseURL: baseURL, email: "  devin@example.com ")
        let otpSession = try await auth.verifyEmailCode(baseURL: baseURL, email: "devin@example.com", code: "123456")
        let pwSession = try await auth.signInWithPassword(baseURL: baseURL, email: "devin@example.com", password: "correct-horse")

        #expect(otpSession.accountId == userId)
        #expect(otpSession.cookieHeader == "sb-app-auth-token.0=\(part0); sb-app-auth-token.1=\(part1)")
        #expect(pwSession.accountId == userId)
        #expect(pwSession.cookieHeader == "sb-app-auth-token.0=\(part0); sb-app-auth-token.1=\(part1)")

        let reqs = transport.requests
        #expect(reqs.count == 3)

        let otpBody = try JSONValue.parse(try #require(reqs[0].httpBody))
        #expect(reqs[0].url?.path == "/api/auth/otp")
        #expect(reqs[0].value(forHTTPHeaderField: "Content-Type") == "application/json")
        #expect(otpBody["email"]?.stringValue == "devin@example.com")
        #expect(otpBody["create"]?.boolValue == true)

        let verifyBody = try JSONValue.parse(try #require(reqs[1].httpBody))
        #expect(reqs[1].url?.path == "/api/auth/verify")
        #expect(verifyBody["email"]?.stringValue == "devin@example.com")
        #expect(verifyBody["code"]?.stringValue == "123456")

        let pwBody = try JSONValue.parse(try #require(reqs[2].httpBody))
        #expect(reqs[2].url?.path == "/api/auth/password")
        #expect(pwBody["email"]?.stringValue == "devin@example.com")
        #expect(pwBody["password"]?.stringValue == "correct-horse")
    }

    // MARK: CompanionModel.completeSignIn & signOut

    @Test("completeSignIn saves session, auto-provisions tokens, refreshes, and signOut clears everything")
    @MainActor
    func completeSignInAndSignOut() async throws {
        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let baseURL = URL(string: "https://meal.example.com")!
        let accountId = "11111111-2222-4333-8444-555555555555"
        let secrets = InMemorySecretStore()

        let transport = StubTransport { req in
            switch req.url?.path {
            case "/api/health/tokens":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"token":"hk_live_token","source":{"id":"s1","kind":"apple_healthkit"}}"#.utf8))
            case "/api/connectors/tokens":
                return HTTPResponse(status: 201, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"token":{"id":"t1"},"raw":"mcp_live_token"}"#.utf8))
            case "/api/targets":
                let body = """
                {"status":"ready","target":{"id":"tp-1","mode":"grams","raisedToFloor":false,
                  "resolved":{"training":{"kcal":2300,"protein":180,"carbs":240,"fat":68},
                              "rest":{"kcal":2000,"protein":180,"carbs":175,"fat":64}}}}
                """
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(body.utf8))
            case "/api/shopping/periods":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(#"{"periods":[]}"#.utf8))
            case "/api/nutrition/dynamic":
                let body = """
                {"version":"liquid-1.0.0","date":"2026-12-12","status":"off","mode":"balanced",
                 "baseline":{"kcal":2000,"protein":180,"carbs":175,"fat":64},"dynamic":null,"delta":null,
                 "band":null,"preview":null,"recoveryState":"steady","dominantModality":"strength",
                 "exercise":{"sessions":0,"minutes":0,"addedKcal":0,"loadKcal":0,"expectedKcal":null},
                 "week":{"days":[],"rollKcal":0,"loggedDays":0},"drivers":[],"summary":"Off"}
                """
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"], body: Data(body.utf8))
            default:
                return HTTPResponse(status: 404, body: Data())
            }
        }

        let model = CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider(), transport: transport)
        #expect(model.isSignedIn == false)
        #expect(model.effectiveServerURL == MealServerDefaults.defaultServerURL)

        await model.completeSignIn(serverURL: baseURL, accountId: accountId, cookieHeader: "sb-test-auth-token=abc")

        #expect(model.isSignedIn == true)
        #expect(model.accountId == accountId)
        #expect(model.hasSecret(.session) == true)
        #expect(model.hasSecret(.healthIngest) == true)
        #expect(model.hasSecret(.mcp) == true)
        #expect(try secrets.read(.healthIngest, baseURL: baseURL, account: accountId) == "hk_live_token")
        #expect(try secrets.read(.mcp, baseURL: baseURL, account: accountId) == "mcp_live_token")
        #expect(model.snapshot.targets?.id == "tp-1")

        // Verify provisioning request headers & bodies.
        let healthReq = try #require(transport.requests.first { $0.url?.path == "/api/health/tokens" })
        #expect(healthReq.value(forHTTPHeaderField: "Cookie") == "sb-test-auth-token=abc")
        #expect(healthReq.value(forHTTPHeaderField: "x-smc-account") == accountId)
        let healthBody = try JSONValue.parse(try #require(healthReq.httpBody))
        #expect(healthBody["kind"]?.stringValue == "apple_healthkit")

        let mcpReq = try #require(transport.requests.first { $0.url?.path == "/api/connectors/tokens" })
        let mcpBody = try JSONValue.parse(try #require(mcpReq.httpBody))
        let scopes = mcpBody["scopes"]?.arrayValue?.compactMap(\.stringValue) ?? []
        #expect(scopes == ["read", "log:write", "shopping:read", "shopping:write", "health:read", "health:write"])

        // Sign out must clear all secrets and state cleanly.
        model.signOut()
        #expect(model.isSignedIn == false)
        #expect(model.accountId == nil)
        #expect(model.snapshot.targets == nil)
        #expect(try secrets.read(.session, baseURL: baseURL, account: accountId) == nil)
        #expect(try secrets.read(.healthIngest, baseURL: baseURL, account: accountId) == nil)
        #expect(try secrets.read(.mcp, baseURL: baseURL, account: accountId) == nil)
    }

    @Test("completeSignIn soft-fails token provisioning 503 without blocking sign-in")
    @MainActor
    func completeSignInSoftFailsTokenProvisioning() async throws {
        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let baseURL = URL(string: "https://meal.example.com")!
        let accountId = "22222222-3333-4444-8555-666666666666"
        let secrets = InMemorySecretStore()

        let transport = StubTransport { req in
            switch req.url?.path {
            case "/api/health/tokens", "/api/connectors/tokens":
                return HTTPResponse(status: 503, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"error":"tokens_unavailable","message":"Not migrated"}"#.utf8))
            case "/api/targets":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"status":"needs_profile","target":null}"#.utf8))
            case "/api/shopping/periods":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"periods":[]}"#.utf8))
            default:
                return HTTPResponse(status: 404, body: Data())
            }
        }

        let model = CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider(), transport: transport)
        await model.completeSignIn(serverURL: baseURL, accountId: accountId, cookieHeader: "sb-test-auth-token=xyz")

        #expect(model.isSignedIn == true)
        #expect(model.hasSecret(.session) == true)
        #expect(model.hasSecret(.healthIngest) == false)
        #expect(model.hasSecret(.mcp) == false)
        #expect(model.snapshot.needsProfile == true)
    }

    // MARK: Google OAuth + PKCE (RFC 7636)

    @Test("PKCEPair.s256Challenge matches official RFC 7636 Appendix B test vector")
    func pkceRFC7636AppendixBVector() {
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
        let expectedChallenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        #expect(PKCEPair.s256Challenge(for: verifier) == expectedChallenge)
    }

    @Test("PKCEPair.generate produces 43-char URL-safe base64url verifier and matching S256 challenge")
    func pkceGenerateFormatAndUniqueness() {
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_")
        let first = PKCEPair.generate()
        let second = PKCEPair.generate()

        #expect(first.verifier.count == 43)
        #expect(first.challenge.count == 43)
        #expect(first.verifier.unicodeScalars.allSatisfy { allowed.contains($0) })
        #expect(first.challenge.unicodeScalars.allSatisfy { allowed.contains($0) })
        #expect(PKCEPair.s256Challenge(for: first.verifier) == first.challenge)
        #expect(first.verifier != second.verifier)
    }

    @Test("googleStartURL builds /api/auth/google?native=1&code_challenge=... and validates URL scheme")
    func googleStartURLBuilderAndValidation() throws {
        let auth = MealAuthClient(transport: StubTransport { _ in HTTPResponse(status: 200, body: Data()) })
        let challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"

        #expect(Endpoints.authGoogleStart(codeChallenge: challenge) == "/api/auth/google?native=1&code_challenge=\(challenge)")
        #expect(Endpoints.authExchange == "/api/auth/exchange")

        let httpsStart = try auth.googleStartURL(baseURL: URL(string: "https://meal.example.com")!, codeChallenge: challenge)
        let components = try #require(URLComponents(url: httpsStart, resolvingAgainstBaseURL: false))
        #expect(components.scheme == "https")
        #expect(components.host == "meal.example.com")
        #expect(components.path == "/api/auth/google")
        let items = Dictionary(uniqueKeysWithValues: (components.queryItems ?? []).map { ($0.name, $0.value ?? "") })
        #expect(items["native"] == "1")
        #expect(items["code_challenge"] == challenge)

        // Localhost HTTP is permitted for local dev.
        let localStart = try auth.googleStartURL(baseURL: URL(string: "http://localhost:3521")!, codeChallenge: challenge)
        #expect(localStart.host == "localhost")

        // Non-localhost HTTP must be rejected.
        #expect(throws: MealAPIError.self) {
            _ = try auth.googleStartURL(baseURL: URL(string: "http://meal.example.com")!, codeChallenge: challenge)
        }
    }

    @Test("exchangeOAuthCode sends exact {code, codeVerifier}, parses Set-Cookie, and falls back to JSON userId")
    func exchangeOAuthCodeWireAndUserIdFallback() async throws {
        let baseURL = URL(string: "https://meal.example.com")!
        let cookieUserId = "55555555-6666-4777-8888-999999999999"
        let fallbackUserId = "77777777-8888-4999-8aaa-bbbbbbbbbbbb"
        let sessionJSON = #"{"access_token":"h.p.s","user":{"id":"\#(cookieUserId)"}}"#
        let encodedCookie = "base64-" + Self.base64URL(sessionJSON)

        let transport = StubTransport { req in
            let body = try JSONValue.parse(try #require(req.httpBody))
            switch body["code"]?.stringValue {
            case "code-with-cookie-user":
                return HTTPResponse(
                    status: 200,
                    headers: [
                        "Content-Type": "application/json",
                        "Set-Cookie": "sb-app-auth-token=\(encodedCookie); Path=/; HttpOnly; SameSite=Lax",
                    ],
                    body: Data(#"{"ok":true,"userId":"\#(cookieUserId)"}"#.utf8)
                )
            case "code-with-opaque-cookie":
                return HTTPResponse(
                    status: 200,
                    headers: [
                        "Content-Type": "application/json",
                        "Set-Cookie": "sb-app-auth-token=opaque-session-blob; Path=/; HttpOnly",
                    ],
                    body: Data(#"{"ok":true,"userId":"\#(fallbackUserId)"}"#.utf8)
                )
            default:
                // No Set-Cookie at all — must fail even when JSON userId is present.
                return HTTPResponse(
                    status: 200,
                    headers: ["Content-Type": "application/json"],
                    body: Data(#"{"ok":true,"userId":"\#(fallbackUserId)"}"#.utf8)
                )
            }
        }

        let auth = MealAuthClient(transport: transport)
        let session1 = try await auth.exchangeOAuthCode(
            baseURL: baseURL,
            code: "code-with-cookie-user",
            codeVerifier: "verifier-1"
        )
        #expect(session1.accountId == cookieUserId)
        #expect(session1.cookieHeader == "sb-app-auth-token=\(encodedCookie)")

        let session2 = try await auth.exchangeOAuthCode(
            baseURL: baseURL,
            code: "code-with-opaque-cookie",
            codeVerifier: "verifier-2"
        )
        #expect(session2.accountId == fallbackUserId)
        #expect(session2.cookieHeader == "sb-app-auth-token=opaque-session-blob")

        await #expect(throws: MealAPIError.self) {
            _ = try await auth.exchangeOAuthCode(baseURL: baseURL, code: "code-no-cookie", codeVerifier: "verifier-3")
        }

        let firstReq = try #require(transport.requests.first)
        #expect(firstReq.url?.path == "/api/auth/exchange")
        #expect(firstReq.httpMethod == "POST")
        #expect(firstReq.value(forHTTPHeaderField: "Content-Type") == "application/json")
        #expect(firstReq.value(forHTTPHeaderField: "Accept") == "application/json")
        let reqBody = try JSONValue.parse(try #require(firstReq.httpBody))
        #expect(reqBody["code"]?.stringValue == "code-with-cookie-user")
        #expect(reqBody["codeVerifier"]?.stringValue == "verifier-1")
    }

    @Test("GoogleWebAuthSession.parseCallbackURL handles code, error codes, and malformed callbacks")
    func googleCallbackURLParsing() throws {
        #if canImport(AuthenticationServices)
        let validURL = URL(string: "mealcompanion://auth/callback?code=pkce_auth_code_42")!
        #expect(try GoogleWebAuthSession.parseCallbackURL(validURL) == "pkce_auth_code_42")

        let deniedURL = URL(string: "mealcompanion://auth/callback?error=oauth_denied")!
        do {
            _ = try GoogleWebAuthSession.parseCallbackURL(deniedURL)
            Issue.record("Expected oauth_denied error")
        } catch let error as GoogleAuthError {
            guard case .serverError(let code, let message) = error else {
                Issue.record("Expected serverError, got \(error)")
                return
            }
            #expect(code == "oauth_denied")
            #expect(!message.isEmpty)
        }

        let unavailableURL = URL(string: "mealcompanion://auth/callback?error=oauth_unavailable")!
        do {
            _ = try GoogleWebAuthSession.parseCallbackURL(unavailableURL)
            Issue.record("Expected oauth_unavailable error")
        } catch let error as GoogleAuthError {
            guard case .serverError(let code, let message) = error else {
                Issue.record("Expected serverError, got \(error)")
                return
            }
            #expect(code == "oauth_unavailable")
            #expect(message.localizedCaseInsensitiveContains("email"))
        }

        let missingCodeURL = URL(string: "mealcompanion://auth/callback")!
        #expect(throws: GoogleAuthError.invalidCallback) {
            _ = try GoogleWebAuthSession.parseCallbackURL(missingCodeURL)
        }

        let wrongSchemeURL = URL(string: "https://meal.example.com/auth/callback?code=abc")!
        #expect(throws: GoogleAuthError.invalidCallback) {
            _ = try GoogleWebAuthSession.parseCallbackURL(wrongSchemeURL)
        }
        #endif
    }

    @Test("CompanionModel.signInWithGoogle runs PKCE flow, saves session, provisions tokens, and signs in")
    @MainActor
    func companionModelSignInWithGoogleEndToEnd() async throws {
        let root = Self.tempRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let baseURLString = "https://meal.example.com"
        let baseURL = URL(string: baseURLString)!
        let userId = "aaaaaaaa-1111-4222-8333-444444444444"
        let sessionJSON = #"{"access_token":"h.p.s","user":{"id":"\#(userId)"}}"#
        let encodedCookie = "base64-" + Self.base64URL(sessionJSON)
        let secrets = InMemorySecretStore()

        let transport = StubTransport { req in
            switch req.url?.path {
            case "/api/auth/exchange":
                return HTTPResponse(
                    status: 200,
                    headers: [
                        "Content-Type": "application/json",
                        "Set-Cookie": "sb-prod-auth-token=\(encodedCookie); Path=/; HttpOnly; SameSite=Lax",
                    ],
                    body: Data(#"{"ok":true,"userId":"\#(userId)"}"#.utf8)
                )
            case "/api/health/tokens":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"token":"hk_google_token","source":{"id":"s1","kind":"apple_healthkit"}}"#.utf8))
            case "/api/connectors/tokens":
                return HTTPResponse(status: 201, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"token":{"id":"t1"},"raw":"mcp_google_token"}"#.utf8))
            case "/api/targets":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"status":"needs_profile","target":null}"#.utf8))
            case "/api/shopping/periods":
                return HTTPResponse(status: 200, headers: ["Content-Type": "application/json"],
                                    body: Data(#"{"periods":[]}"#.utf8))
            default:
                return HTTPResponse(status: 404, body: Data())
            }
        }

        let model = CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider(), transport: transport)
        #expect(model.isSignedIn == false)

        var capturedStartURL: URL?
        try await model.signInWithGoogle(serverURL: baseURLString) { startURL in
            capturedStartURL = startURL
            return "google_pkce_code_99"
        }

        let startURL = try #require(capturedStartURL)
        let startComponents = try #require(URLComponents(url: startURL, resolvingAgainstBaseURL: false))
        #expect(startComponents.path == "/api/auth/google")
        let query = Dictionary(uniqueKeysWithValues: (startComponents.queryItems ?? []).map { ($0.name, $0.value ?? "") })
        #expect(query["native"] == "1")
        let sentChallenge = try #require(query["code_challenge"])
        #expect(sentChallenge.count == 43)

        // Verify the verifier posted to /api/auth/exchange matches the S256 challenge sent to /api/auth/google.
        let exchangeReq = try #require(transport.requests.first { $0.url?.path == "/api/auth/exchange" })
        let exchangeBody = try JSONValue.parse(try #require(exchangeReq.httpBody))
        #expect(exchangeBody["code"]?.stringValue == "google_pkce_code_99")
        let sentVerifier = try #require(exchangeBody["codeVerifier"]?.stringValue)
        #expect(PKCEPair.s256Challenge(for: sentVerifier) == sentChallenge)

        // Session & provisioned tokens persisted and model signed in.
        #expect(model.isSignedIn == true)
        #expect(model.accountId == userId)
        #expect(model.hasSecret(.session) == true)
        #expect(model.hasSecret(.healthIngest) == true)
        #expect(model.hasSecret(.mcp) == true)
        #expect(try secrets.read(.healthIngest, baseURL: baseURL, account: userId) == "hk_google_token")
        #expect(try secrets.read(.mcp, baseURL: baseURL, account: userId) == "mcp_google_token")
    }
}
