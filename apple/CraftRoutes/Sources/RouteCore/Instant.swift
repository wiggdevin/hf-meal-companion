import Foundation

/// A moment in whole milliseconds since 1970. Every time is cut to this precision before it is
/// compared, so two points that are in order here are still in order in the exported text.
public struct Instant: Hashable, Comparable, Sendable {
    public let ms: Int64

    public init(ms: Int64) { self.ms = ms }
    public init(_ date: Date) { ms = Int64((date.timeIntervalSince1970 * 1000).rounded(.down)) }

    public var date: Date { Date(timeIntervalSince1970: Double(ms) / 1000) }

    public static func < (a: Instant, b: Instant) -> Bool { a.ms < b.ms }
    public func adding(seconds: Int64) -> Instant { Instant(ms: ms + seconds * 1000) }
    /// Seconds from `other` to this instant.
    public func seconds(since other: Instant) -> Double { Double(ms - other.ms) / 1000 }
}

extension Instant {
    /// UTC with exactly three decimals, `2026-01-01T12:00:00.250Z`. The decimals come from the
    /// integer: formatting a `Date` can lose a millisecond to binary rounding.
    public var iso8601: String {
        let (second, fraction) = (ms.flooredDivision(by: 1000))
        let whole = Date(timeIntervalSince1970: Double(second)).formatted(.iso8601)
        let digits = String(fraction)
        return whole.dropLast() + "." + String(repeating: "0", count: 3 - digits.count) + digits + "Z"
    }

    public init?(iso8601 text: String) {
        guard let date = try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) else {
            return nil
        }
        self.init(ms: Int64((date.timeIntervalSince1970 * 1000).rounded()))
    }
}

private extension Int64 {
    func flooredDivision(by divisor: Int64) -> (Int64, Int64) {
        let remainder = ((self % divisor) + divisor) % divisor
        return ((self - remainder) / divisor, remainder)
    }
}

extension Instant: Codable {
    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        guard let value = Instant(iso8601: try container.decode(String.self)) else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Not an ISO 8601 instant")
        }
        self = value
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(iso8601)
    }
}
