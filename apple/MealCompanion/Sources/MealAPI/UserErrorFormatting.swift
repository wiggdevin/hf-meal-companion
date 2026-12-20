import Foundation
/// Plain-language user-facing error copy and retry durations (wire codes stay intact on the network layer).
public enum UserErrorFormatter {
    public static let defaultFallback = "Something went wrong. Try again in a moment."
    public static let networkCopy = "Couldn't connect. Check your internet connection and try again."
    public static let timeoutCopy = "That took too long. Check your connection and try again."
    public static let unauthorizedCopy = "Your session expired. Sign in again to continue."
    public static let forbiddenCopy = "You don't have permission to do that."
    public static let conflictCopy = "Something changed elsewhere — refresh and try again."
    public static let tooLargeCopy = "That file or message is too large. Shorten it and try again."
    public static let badRequestCopy = "That couldn't be processed. Check your entry and try again."
    private static let embeddedSecondsRx = rx(#"\bin\s+(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\b"#)
    private static let rawServerRx = rx(#"^server answered\s+(\d{3})\s+([a-z0-9_.-]+)\s*:\s*(.*)$"#)
    private static let timeoutNoiseRx = rx(#"(?:timed?\s*out|timeout|gateway timeout)"#)
    private static let networkNoiseRx = rx([
        #"^(?:failed to fetch|load failed|networkerror|network error|network request failed"#,
        #"|the internet connection appears to be offline|a server with the specified hostname could not be found"#,
        #"|could not connect to the server|the network connection was lost|not an http response)"#,
    ].joined())
    private static let leakedTokenRx = rx([
        #"\bserver answered\b"#, #"\bhttp(?:_\d{3}|\s+\d{3})\b"#, #"\((?:http\s+)?[45]\d{2}\)"#,
        #"\b(?:error|failed|status|answered|timeout|gateway|rejected|unavailable)\s*[:(]?\s*[45]\d{2}\b"#,
        #"\b[45]\d{2}\s+(?:error|bad gateway|gateway timeout|service unavailable|internal server error|"#
            + #"too many requests|unauthorized|forbidden)\b"#,
        #"\b(?:bad gateway|gateway timeout|internal server error|request failed)\b"#, #"/api/[a-z0-9_/-]+"#,
        #"\b(?:rate_limited|auth_rate_limited|rate_limit_unavailable|nous_unconfirmed|stale_preview|stale_revision|"#
            + #"social_unavailable|upstream_unavailable|coach_unavailable|spend_unavailable|spend_cap|http_error|"#
            + #"mcp_http|mcp_unauthorized|jsonrpc_-?\d+|account_header_required|account_mismatch|bad_request|"#
            + #"too_large|policy_failed|catalog_failed|tool_error)\b"#,
        #"\b(?:supabase|openrouter|postgres(?:ql)?|vercel|openfda|typesafe|nous)\b"#,
        #"\b(?:nserror|nsurlerrordomain|hkerrordomain|error domain=|code=-?\d+|keychain error|decodingerror)\b"#,
        #"\b(?:body over \d+ bytes|body does not match the expected shape|provider'?s retention terms|daily ai spend cap)\b"#,
    ].joined(separator: "|"))
    private static let staticCodeCopy: [String: String] = [
        "nous_unconfirmed": "The assistant is temporarily paused while privacy checks finish. The rest of the app still works.",
        "stale_preview": "Your plan changed in the meantime — refresh and try again.",
        "stale_revision": "Your plan changed in the meantime — refresh and try again.",
        "social_unavailable": "Community is temporarily unavailable. Try again in a moment.",
        "spend_cap": "You've reached today's assistant limit. Try again tomorrow.",
        "unauthorized": unauthorizedCopy, "account_header_required": unauthorizedCopy,
        "mcp_http": unauthorizedCopy, "mcp_unauthorized": unauthorizedCopy,
        "account_mismatch": "This request belongs to another account on this device. Refresh and try again.",
        "too_large": tooLargeCopy, "bad_request": badRequestCopy,]
    public static func formatRetryDuration(seconds: Int?) -> String {
        guard let s = seconds, s >= 90 else { return "a moment" }
        if s < 3600 { return "about \(max(2, Int((Double(s) / 60).rounded()))) minutes" }
        if s < 86_400 { let h = max(1, Int((Double(s) / 3600).rounded())); return "about \(h) hour\(h == 1 ? "" : "s")" }
        let d = max(1, Int((Double(s) / 86_400).rounded())); return "about \(d) day\(d == 1 ? "" : "s")" }
    public static func parseRetryAfterHeader(_ value: String?, now: Date = Date()) -> Int? {
        guard let t = trim(value), !t.isEmpty else { return nil }
        if let secs = Double(t), secs.isFinite, secs > 0 { return Int(ceil(secs)) }
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.timeZone = TimeZone(secondsFromGMT: 0)
        f.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        return f.date(from: t).flatMap { let d = Int(ceil($0.timeIntervalSince(now))); return d > 0 ? d : nil }
    }
    public static func extractRetrySeconds(retryAfterSeconds: Int? = nil, retryAfterHeader: String? = nil,
                                           message: String? = nil, now: Date = Date()) -> Int? {
        if let retryAfterSeconds, retryAfterSeconds > 0 { return retryAfterSeconds }
        if let header = parseRetryAfterHeader(retryAfterHeader, now: now) { return header }
        guard let message, !message.isEmpty, let m = firstMatch(embeddedSecondsRx, in: message),
              let r = Range(m.range(at: 1), in: message), let s = Double(message[r]), s.isFinite, s > 0 else { return nil }
        return Int(ceil(s))
    }
    public static func isCleanUserMessage(_ message: String?) -> Bool {
        guard let t = trim(message), !t.isEmpty, t.count <= 240 else { return false }
        return !hasMatch(networkNoiseRx, t) && !hasMatch(embeddedSecondsRx, t) && !hasMatch(leakedTokenRx, t)
    }
    public static func formatHTTP(status: Int, code: String, message: String, retryAfterSeconds: Int? = nil,
                                  retryAfterHeader: String? = nil, subject: String? = nil, fallback: String? = nil) -> String {
        let normCode = code.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let msg = message.trimmingCharacters(in: .whitespacesAndNewlines)
        let wait = extractRetrySeconds(retryAfterSeconds: retryAfterSeconds, retryAfterHeader: retryAfterHeader, message: msg)
        if normCode == "spend_cap" { return staticCodeCopy["spend_cap"]! }
        if status == 429 || normCode == "rate_limited" || normCode == "auth_rate_limited" {
            let w = formatRetryDuration(seconds: wait)
            if subject == "Apple Health" { return "Apple Health synced several times recently — try again in \(w)." }
            let prefix = subject?.isEmpty == false ? "\(subject!) had too many" : "Too many"
            return "\(prefix) requests right now — try again in \(w)." }
        if isCleanUserMessage(msg) { return msg }
        if let mapped = staticCodeCopy[normCode] { return mapped }
        if normCode == "rate_limit_unavailable" { return "\(who(subject)) is busy right now — try again in a moment." }
        if ["coach_unavailable", "spend_unavailable", "upstream_unavailable"].contains(normCode) { return unavailableCopy(subject) }
        switch status {
        case 401: return unauthorizedCopy; case 403: return forbiddenCopy; case 408, 504: return timeoutCopy
        case 409: return conflictCopy; case 413: return tooLargeCopy; case 500...599: return unavailableCopy(subject)
        default: break }
        if !msg.isEmpty {
            if hasMatch(timeoutNoiseRx, msg) { return timeoutCopy }
            if hasMatch(networkNoiseRx, msg) { return networkCopy }
        }
        return fallback ?? defaultFallback }
    public static func formatTransport(_ detail: String) -> String {
        hasMatch(timeoutNoiseRx, detail.trimmingCharacters(in: .whitespacesAndNewlines)) ? timeoutCopy : networkCopy }
    public static func formatAPIError(_ error: MealAPIError, subject: String? = nil, fallback: String? = nil) -> String {
        switch error {
        case .notConfigured(let d):
            return isCleanUserMessage(d) && d.contains("https") ? (d.hasSuffix(".") ? d : "\(d).")
                : "Finish setting up your account in Settings and try again."
        case .notSignedIn(let kind): return "Sign in to connect your \(kind.title)."
        case .http(let s, let c, let m): return formatHTTP(status: s, code: c, message: m, subject: subject, fallback: fallback)
        case .jadasQualityGate(let m): return m.isEmpty ? MealAPIError.jadasQualityGateMessage : m
        case .notDeployed: return "This feature isn't available on this server yet."
        case .decoding(let d):
            return isCleanUserMessage(d) && d.lowercased().contains("sign-in") ? d
                : "Unexpected answer from the server. Try again in a moment."
        case .transport(let d): return formatTransport(d)
        }
    }
    public static func format(_ error: Error, subject: String? = nil, fallback: String? = nil) -> String {
        if let api = error as? MealAPIError { return formatAPIError(api, subject: subject, fallback: fallback) }
        if let url = error as? URLError { return url.code == .timedOut ? timeoutCopy : networkCopy }
        if error is SecretStoreError { return "Couldn't access saved credentials on this device. Unlock your device and try again." }
        if error is DecodingError { return "Unexpected answer from the server. Try again in a moment." }
        let text = error.localizedDescription.trimmingCharacters(in: .whitespacesAndNewlines)
        if let m = firstMatch(rawServerRx, in: text), let sr = Range(m.range(at: 1), in: text),
           let cr = Range(m.range(at: 2), in: text), let mr = Range(m.range(at: 3), in: text), let status = Int(text[sr]) {
            return formatHTTP(status: status, code: String(text[cr]), message: String(text[mr]), subject: subject, fallback: fallback)
        }
        if hasMatch(timeoutNoiseRx, text) { return timeoutCopy }
        if hasMatch(networkNoiseRx, text) { return networkCopy }
        return isCleanUserMessage(text) ? text : (fallback ?? defaultFallback)
    }
    private static func who(_ s: String?) -> String { s?.isEmpty == false ? s! : "The service" }
    private static func unavailableCopy(_ s: String?) -> String { "\(who(s)) is temporarily unavailable. Try again in a moment." }
    private static func trim(_ s: String?) -> String? { s?.trimmingCharacters(in: .whitespacesAndNewlines) }
    private static func rx(_ p: String) -> NSRegularExpression? { try? NSRegularExpression(pattern: p, options: [.caseInsensitive]) }
    private static func firstMatch(_ r: NSRegularExpression?, in t: String) -> NSTextCheckingResult? {
        r?.firstMatch(in: t, range: NSRange(t.startIndex..<t.endIndex, in: t))
    }
    private static func hasMatch(_ r: NSRegularExpression?, _ t: String) -> Bool { firstMatch(r, in: t) != nil }
}
