import Foundation
import Testing
@testable import MealCore
@testable import MealAPI
@testable import MealPersistence
@testable import HealthKitBridge
@testable import HarvestUI

@Suite("Loop 053: Plain-language user-facing error formatting")
struct UserErrorFormattingTests {
    private static let leakedTokenRegex = try! NSRegularExpression(
        pattern: #"\b(?:401|403|408|409|413|429|500|502|503|504|rate_limited|nous_unconfirmed|stale_preview|social_unavailable|rate_limit_unavailable|http_\d+|mcp_http|supabase|openrouter|postgres|vercel|server answered|hkerrordomain|nsurlerrordomain|keychain error)\b|\b\d+\s*s\b"#,
        options: [.caseInsensitive]
    )

    private static func hasLeak(_ text: String) -> Bool {
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        return leakedTokenRegex.firstMatch(in: text, options: [], range: range) != nil
    }

    @Test("formatRetryDuration produces calm human durations including 2837 s -> about 47 minutes")
    func humanRetryDurations() {
        #expect(UserErrorFormatter.formatRetryDuration(seconds: nil) == "a moment")
        #expect(UserErrorFormatter.formatRetryDuration(seconds: 0) == "a moment")
        #expect(UserErrorFormatter.formatRetryDuration(seconds: 45) == "a moment")
        #expect(UserErrorFormatter.formatRetryDuration(seconds: 89) == "a moment")
        #expect(UserErrorFormatter.formatRetryDuration(seconds: 90) == "about 2 minutes")
        #expect(UserErrorFormatter.formatRetryDuration(seconds: 600) == "about 10 minutes")
        #expect(UserErrorFormatter.formatRetryDuration(seconds: 2837) == "about 47 minutes")
        #expect(UserErrorFormatter.formatRetryDuration(seconds: 3600) == "about 1 hour")
        #expect(UserErrorFormatter.formatRetryDuration(seconds: 7200) == "about 2 hours")
        #expect(UserErrorFormatter.formatRetryDuration(seconds: 86400) == "about 1 day")
        #expect(UserErrorFormatter.formatRetryDuration(seconds: 172800) == "about 2 days")
    }

    @Test("MealAPIError.http 429 rate_limited formats calmly with zero raw tokens")
    func rateLimitedMealAPIError() {
        let err = MealAPIError.http(
            status: 429,
            code: "rate_limited",
            message: "Too many requests. Try again in 2837 s."
        )
        let appleHealth = err.userMessage(subject: "Apple Health")
        #expect(appleHealth == "Apple Health synced several times recently — try again in about 47 minutes.")
        #expect(!Self.hasLeak(appleHealth))

        let generic = err.description
        #expect(generic == "Too many requests right now — try again in about 47 minutes.")
        #expect(!Self.hasLeak(generic))
    }

    @Test("5xx, internal snake_case codes, transport, decoding, HealthKit, and Keychain errors never leak internals")
    func internalErrorsStayPlainLanguage() {
        let samples: [String] = [
            MealAPIError.http(status: 500, code: "internal", message: "Supabase Postgres failure 500").description,
            MealAPIError.http(status: 502, code: "http_error", message: "OpenRouter bad gateway 502").description,
            MealAPIError.http(status: 503, code: "nous_unconfirmed", message: "Your conditions and notes cannot reach JADOS until the provider's retention terms are recorded.").description,
            MealAPIError.http(status: 409, code: "stale_preview", message: "stale_preview").description,
            MealAPIError.http(status: 503, code: "social_unavailable", message: "social_unavailable").description,
            MealAPIError.http(status: 503, code: "rate_limit_unavailable", message: "Busy right now. Try again in 5 s.").description,
            MealAPIError.http(status: 504, code: "timeout", message: "Gateway timeout 504").description,
            MealAPIError.http(status: 429, code: "spend_cap", message: "daily AI spend cap reached for today. Try again tomorrow.").description,
            MealAPIError.transport("The Internet connection appears to be offline.").description,
            MealAPIError.transport("The request timed out.").description,
            MealAPIError.decoding("/api/nutrition/dynamic: keyNotFound").description,
            MealAPIError.notDeployed("/api/health/ingest/v2").description,
            HealthBridgeError.healthKit("Error Domain=com.apple.healthkit Code=5").description,
            SecretStoreError(status: -25300).description,
        ]

        for copy in samples {
            #expect(!copy.isEmpty)
            #expect(!Self.hasLeak(copy), "Unexpected technical token leaked in: \(copy)")
        }
    }

    @Test("CompanionModel.syncHealth surfaces calm Apple Health rate-limit copy on HTTP 429")
    @MainActor
    func companionModelHealthSyncRateLimited() async throws {
        let root = FileManager.default.temporaryDirectory
            .appending(path: "loop053-\(UUID().uuidString)", directoryHint: .isDirectory)
        defer { try? FileManager.default.removeItem(at: root) }

        let baseURL = URL(string: "https://jadas.example.com")!
        let accountId = "u-health-429"
        let secrets = InMemorySecretStore(
            [.session: "sb=sess", .healthIngest: "health-tok"],
            account: accountId,
            baseURL: baseURL
        )

        let transport = StubTransport { _ in
            HTTPResponse(
                status: 429,
                headers: [
                    "Content-Type": "application/json",
                    "Retry-After": "2837",
                ],
                body: Data(#"{"error":"rate_limited","message":"Too many requests. Try again in 2837 s."}"#.utf8)
            )
        }

        let now = Date(timeIntervalSince1970: 1_765_872_000)
        let sample = HealthIngestSample(
            type: .stepCount,
            value: 5200,
            start: now.addingTimeInterval(-3600),
            end: now,
            vendorSampleId: "step-1",
            vendorUpdatedAt: now
        )
        let provider = FixtureHealthProvider(samples: [sample])
        let model = CompanionModel(root: root, secrets: secrets, health: provider, transport: transport)
        model.saveServer(url: baseURL.absoluteString, accountId: accountId)

        _ = await model.syncHealth()

        #expect(model.healthStatus == "Apple Health synced several times recently — try again in about 47 minutes.")
        #expect(!Self.hasLeak(model.healthStatus ?? ""))
    }

    @Test("GoogleWebAuthSession.friendlyErrorMessage never leaks unknown internal codes")
    func googleWebAuthNeverLeaksCodes() {
        #if canImport(AuthenticationServices)
        let copy = GoogleWebAuthSession.friendlyErrorMessage(for: "social_unavailable")
        #expect(!Self.hasLeak(copy))
        #expect(!copy.contains("social_unavailable"))
        #endif
    }
}
