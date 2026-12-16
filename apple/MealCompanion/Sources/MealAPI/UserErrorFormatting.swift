import Foundation

/// Plain-language user-facing error copy and human-readable retry durations for Apple platforms (Loop 053).
///
/// Wire error codes (`rate_limited`, `nous_unconfirmed`, `stale_preview`, `social_unavailable`, ...) stay
/// intact on the network layer; this mapper ensures raw HTTP status codes, snake_case identifiers,
/// provider/infrastructure names, stack traces, `NSURLErrorDomain` strings, and raw second counts
/// never reach user-facing cards or banners.
public enum UserErrorFormatter {
    public static let defaultFallback = "Something went wrong. Try again in a moment."
    public static let networkCopy = "Couldn't connect. Check your internet connection and try again."
    public static let timeoutCopy = "That took too long. Check your connection and try again."
    public static let unauthorizedCopy = "Your session expired. Sign in again to continue."
    public static let forbiddenCopy = "You don't have permission to do that."
    public static let conflictCopy = "Something changed elsewhere — refresh and try again."
    public static let tooLargeCopy = "That file or message is too large. Shorten it and try again."
    public static let badRequestCopy = "That couldn't be processed. Check your entry and try again."

    /// Formats a wait duration in seconds into calm, human-scale copy:
    /// - `< 90 s` -> `"a moment"`
    /// - `90 s ..< 3600 s` -> `"about N minutes"` (e.g., `2837 s` -> `"about 47 minutes"`)
    /// - `3600 s ..< 86400 s` -> `"about 1 hour"` / `"about N hours"`
    /// - `>= 86400 s` -> `"about 1 day"` / `"about N days"`
    public static func formatRetryDuration(seconds: Int?) -> String {
        guard let seconds, seconds >= 90 else {
            return "a moment"
        }
        if seconds < 3600 {
            let minutes = max(2, Int((Double(seconds) / 60.0).rounded()))
            return "about \(minutes) minutes"
        }
        if seconds < 86400 {
            let hours = max(1, Int((Double(seconds) / 3600.0).rounded()))
            return hours == 1 ? "about 1 hour" : "about \(hours) hours"
        }
        let days = max(1, Int((Double(seconds) / 86400.0).rounded()))
        return days == 1 ? "about 1 day" : "about \(days) days"
    }

    /// Parses a `Retry-After` HTTP header (integer seconds or IMF-fixdate) into positive whole seconds.
    public static func parseRetryAfterHeader(_ value: String?, now: Date = Date()) -> Int? {
        guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return nil
        }
        if let secs = Double(trimmed), secs.isFinite, secs > 0 {
            return Int(ceil(secs))
        }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        if let date = formatter.date(from: trimmed) {
            let delta = Int(ceil(date.timeIntervalSince(now)))
            return delta > 0 ? delta : nil
        }
        return nil
    }

    /// Extracts retry wait seconds from structured fields, a `Retry-After` header, or embedded text
    /// such as `"Too many requests. Try again in 2837 s."`.
    public static func extractRetrySeconds(
        retryAfterSeconds: Int? = nil,
        retryAfterHeader: String? = nil,
        message: String? = nil,
        now: Date = Date()
    ) -> Int? {
        if let retryAfterSeconds, retryAfterSeconds > 0 {
            return retryAfterSeconds
        }
        if let fromHeader = parseRetryAfterHeader(retryAfterHeader, now: now) {
            return fromHeader
        }
        if let message, !message.isEmpty {
            if let regex = try? NSRegularExpression(
                pattern: #"\bin\s+(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\b"#,
                options: [.caseInsensitive]
            ) {
                let range = NSRange(message.startIndex..<message.endIndex, in: message)
                if let match = regex.firstMatch(in: message, options: [], range: range),
                   let valueRange = Range(match.range(at: 1), in: message),
                   let secs = Double(message[valueRange]),
                   secs.isFinite, secs > 0 {
                    return Int(ceil(secs))
                }
            }
        }
        return nil
    }

    /// True when `message` is already plain human copy with no leaked status codes, snake_case codes,
    /// provider names, raw second counts, or framework error domains.
    public static func isCleanUserMessage(_ message: String?) -> Bool {
        guard let trimmed = message?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty,
              trimmed.count <= 240 else {
            return false
        }
        if isNetworkNoise(trimmed) { return false }
        if containsEmbeddedSeconds(trimmed) { return false }
        if containsLeakedTechnicalTokens(trimmed) { return false }
        return true
    }

    public static func formatHTTP(
        status: Int,
        code: String,
        message: String,
        retryAfterSeconds: Int? = nil,
        retryAfterHeader: String? = nil,
        subject: String? = nil,
        fallback: String? = nil
    ) -> String {
        let normalizedCode = code.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let trimmedMessage = message.trimmingCharacters(in: .whitespacesAndNewlines)
        let waitSeconds = extractRetrySeconds(
            retryAfterSeconds: retryAfterSeconds,
            retryAfterHeader: retryAfterHeader,
            message: trimmedMessage
        )

        if normalizedCode == "spend_cap" {
            return "You've reached today's assistant limit. Try again tomorrow."
        }

        if status == 429 || normalizedCode == "rate_limited" || normalizedCode == "auth_rate_limited" {
            return rateLimitCopy(wait: formatRetryDuration(seconds: waitSeconds), subject: subject)
        }

        if isCleanUserMessage(trimmedMessage) {
            return trimmedMessage
        }

        if let mapped = codeSpecificCopy(code: normalizedCode, waitSeconds: waitSeconds, subject: subject) {
            return mapped
        }

        switch status {
        case 401: return unauthorizedCopy
        case 403: return forbiddenCopy
        case 408, 504: return timeoutCopy
        case 409: return conflictCopy
        case 413: return tooLargeCopy
        case 500...599: return unavailableCopy(subject: subject)
        default: break
        }

        if !trimmedMessage.isEmpty {
            if isTimeoutNoise(trimmedMessage) { return timeoutCopy }
            if isNetworkNoise(trimmedMessage) { return networkCopy }
        }

        return fallback ?? defaultFallback
    }

    public static func formatTransport(_ detail: String) -> String {
        let trimmed = detail.trimmingCharacters(in: .whitespacesAndNewlines)
        if isTimeoutNoise(trimmed) { return timeoutCopy }
        return networkCopy
    }

    public static func formatAPIError(
        _ error: MealAPIError,
        subject: String? = nil,
        fallback: String? = nil
    ) -> String {
        switch error {
        case .notConfigured(let detail):
            if isCleanUserMessage(detail), detail.contains("https") {
                return detail.hasSuffix(".") ? detail : "\(detail)."
            }
            return "Finish setting up your account in Settings and try again."
        case .notSignedIn(let kind):
            return "Sign in to connect your \(kind.title)."
        case .http(let status, let code, let message):
            return formatHTTP(
                status: status,
                code: code,
                message: message,
                subject: subject,
                fallback: fallback
            )
        case .jadasQualityGate(let message):
            return message.isEmpty ? MealAPIError.jadasQualityGateMessage : message
        case .notDeployed:
            return "This feature isn't available on this server yet."
        case .decoding(let detail):
            if isCleanUserMessage(detail), detail.lowercased().contains("sign-in") {
                return detail
            }
            return "Unexpected answer from the server. Try again in a moment."
        case .transport(let detail):
            return formatTransport(detail)
        }
    }

    /// Formats any Swift `Error` (API, URLSession, Keychain, Decoding, HealthKit, or generic)
    /// into calm, plain-language UI copy.
    public static func format(
        _ error: Error,
        subject: String? = nil,
        fallback: String? = nil
    ) -> String {
        if let apiError = error as? MealAPIError {
            return formatAPIError(apiError, subject: subject, fallback: fallback)
        }
        if let urlError = error as? URLError {
            switch urlError.code {
            case .timedOut:
                return timeoutCopy
            default:
                return networkCopy
            }
        }
        if error is SecretStoreError {
            return "Couldn't access saved credentials on this device. Unlock your device and try again."
        }
        if error is DecodingError {
            return "Unexpected answer from the server. Try again in a moment."
        }
        let localized = error.localizedDescription.trimmingCharacters(in: .whitespacesAndNewlines)
        if let parsed = parseRawServerString(localized, subject: subject, fallback: fallback) {
            return parsed
        }
        if isTimeoutNoise(localized) { return timeoutCopy }
        if isNetworkNoise(localized) { return networkCopy }
        if isCleanUserMessage(localized) { return localized }
        return fallback ?? defaultFallback
    }

    // MARK: - Private helpers

    private static func rateLimitCopy(wait: String, subject: String?) -> String {
        if subject == "Apple Health" {
            return "Apple Health synced several times recently — try again in \(wait)."
        }
        if let subject, !subject.isEmpty {
            return "\(subject) had too many requests right now — try again in \(wait)."
        }
        return "Too many requests right now — try again in \(wait)."
    }

    private static func unavailableCopy(subject: String?) -> String {
        if let subject, !subject.isEmpty {
            return "\(subject) is temporarily unavailable. Try again in a moment."
        }
        return "The service is temporarily unavailable. Try again in a moment."
    }

    private static func codeSpecificCopy(code: String, waitSeconds: Int?, subject: String?) -> String? {
        switch code {
        case "rate_limited", "auth_rate_limited":
            return rateLimitCopy(wait: formatRetryDuration(seconds: waitSeconds), subject: subject)
        case "rate_limit_unavailable":
            if let subject, !subject.isEmpty {
                return "\(subject) is busy right now — try again in a moment."
            }
            return "The service is busy right now — try again in a moment."
        case "nous_unconfirmed":
            return "The assistant is temporarily paused while privacy checks finish. The rest of the app still works."
        case "stale_preview", "stale_revision":
            return "Your plan changed in the meantime — refresh and try again."
        case "social_unavailable":
            return "Community is temporarily unavailable. Try again in a moment."
        case "coach_unavailable", "spend_unavailable", "upstream_unavailable":
            return unavailableCopy(subject: subject)
        case "spend_cap":
            return "You've reached today's assistant limit. Try again tomorrow."
        case "unauthorized", "account_header_required", "mcp_http", "mcp_unauthorized":
            return unauthorizedCopy
        case "account_mismatch":
            return "This request belongs to another account on this device. Refresh and try again."
        case "too_large":
            return tooLargeCopy
        case "bad_request":
            return badRequestCopy
        default:
            return nil
        }
    }

    private static func parseRawServerString(_ raw: String, subject: String?, fallback: String?) -> String? {
        guard let regex = try? NSRegularExpression(
            pattern: #"^server answered\s+(\d{3})\s+([a-z0-9_.-]+)\s*:\s*(.*)$"#,
            options: [.caseInsensitive]
        ) else { return nil }
        let range = NSRange(raw.startIndex..<raw.endIndex, in: raw)
        guard let match = regex.firstMatch(in: raw, options: [], range: range),
              let statusRange = Range(match.range(at: 1), in: raw),
              let codeRange = Range(match.range(at: 2), in: raw),
              let msgRange = Range(match.range(at: 3), in: raw),
              let status = Int(raw[statusRange]) else {
            return nil
        }
        return formatHTTP(
            status: status,
            code: String(raw[codeRange]),
            message: String(raw[msgRange]),
            subject: subject,
            fallback: fallback
        )
    }

    private static func containsEmbeddedSeconds(_ text: String) -> Bool {
        matches(text, pattern: #"\bin\s+\d+(?:\.\d+)?\s*(?:s|sec|secs|second|seconds)\b"#)
    }

    private static func isNetworkNoise(_ text: String) -> Bool {
        matches(
            text,
            pattern: #"^(?:failed to fetch|load failed|networkerror|network error|network request failed|the internet connection appears to be offline|a server with the specified hostname could not be found|could not connect to the server|the network connection was lost|not an http response)"#
        )
    }

    private static func isTimeoutNoise(_ text: String) -> Bool {
        matches(text, pattern: #"(?:timed?\s*out|timeout|gateway timeout)"#)
    }

    private static func containsLeakedTechnicalTokens(_ text: String) -> Bool {
        let pattern = [
            #"\bserver answered\b"#,
            #"\bhttp(?:_\d{3}|\s+\d{3})\b"#,
            #"\((?:http\s+)?[45]\d{2}\)"#,
            #"\b(?:error|failed|status|answered|timeout|gateway|rejected|unavailable)\s*[:(]?\s*[45]\d{2}\b"#,
            #"\b[45]\d{2}\s+(?:error|bad gateway|gateway timeout|service unavailable|internal server error|too many requests|unauthorized|forbidden)\b"#,
            #"\b(?:bad gateway|gateway timeout|internal server error|request failed)\b"#,
            #"/api/[a-z0-9_/-]+"#,
            #"\b(?:rate_limited|auth_rate_limited|rate_limit_unavailable|nous_unconfirmed|stale_preview|stale_revision|social_unavailable|upstream_unavailable|coach_unavailable|spend_unavailable|spend_cap|http_error|mcp_http|mcp_unauthorized|jsonrpc_-?\d+|account_header_required|account_mismatch|bad_request|too_large|policy_failed|catalog_failed|tool_error)\b"#,
            #"\b(?:supabase|openrouter|postgres(?:ql)?|vercel|openfda|typesafe|nous)\b"#,
            #"\b(?:nserror|nsurlerrordomain|hkerrordomain|error domain=|code=-?\d+|keychain error|decodingerror)\b"#,
            #"\b(?:body over \d+ bytes|body does not match the expected shape|provider'?s retention terms|daily ai spend cap)\b"#,
        ].joined(separator: "|")
        return matches(text, pattern: pattern)
    }

    private static func matches(_ text: String, pattern: String) -> Bool {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else {
            return false
        }
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        return regex.firstMatch(in: text, options: [], range: range) != nil
    }
}
