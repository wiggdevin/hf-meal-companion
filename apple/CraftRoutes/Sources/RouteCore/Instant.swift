import Foundation
/// Whole milliseconds since 1970 so ordering matches exported ISO 8601 text exactly.
public struct Instant: Hashable, Comparable, Sendable {
    public let ms: Int64
    public init(ms: Int64) { self.ms = ms }
    public init(_ date: Date) { ms = Int64((date.timeIntervalSince1970 * 1000).rounded(.down)) }
    public var date: Date { Date(timeIntervalSince1970: Double(ms) / 1000) }
    public static func < (a: Instant, b: Instant) -> Bool { a.ms < b.ms }
    public func adding(seconds: Int64) -> Instant { Instant(ms: ms + seconds * 1000) }
    public func seconds(since other: Instant) -> Double { Double(ms - other.ms) / 1000 }
}
extension Instant {
    public var iso8601: String {
        let frac = ((ms % 1000) + 1000) % 1000
        let whole = Date(timeIntervalSince1970: Double((ms - frac) / 1000)).formatted(.iso8601)
        let digits = String(frac)
        return whole.dropLast() + "." + String(repeating: "0", count: 3 - digits.count) + digits + "Z" }
    public init?(iso8601 text: String) {
        guard let date = try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) else { return nil }
        self.init(ms: Int64((date.timeIntervalSince1970 * 1000).rounded()))
    }
}
extension Instant: Codable {
    public init(from decoder: any Decoder) throws {
        let c = try decoder.singleValueContainer()
        guard let v = Instant(iso8601: try c.decode(String.self)) else {
            throw DecodingError.dataCorruptedError(in: c, debugDescription: "Not an ISO 8601 instant")
        }
        self = v }
    public func encode(to encoder: any Encoder) throws {
        var c = encoder.singleValueContainer(); try c.encode(iso8601)
    }
}
