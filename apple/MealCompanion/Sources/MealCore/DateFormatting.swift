import Foundation

/// Calendar day `YYYY-MM-DD` (a zone-scoped label, never an instant).
public struct CalendarDay: Sendable, Hashable, Comparable, Codable, CustomStringConvertible {
    public let year, month, day: Int
    static let utc = TimeZone(identifier: "UTC")!

    static func gregorian(in timeZone: TimeZone = utc) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        return calendar
    }
    public init?(year: Int, month: Int, day: Int) {
        let calendar = Self.gregorian()
        let parts = DateComponents(year: year, month: month, day: day)
        guard (1...9999).contains(year), let date = calendar.date(from: parts),
              calendar.dateComponents([.year, .month, .day], from: date) == parts else { return nil }
        (self.year, self.month, self.day) = (year, month, day)
    }
    public init?(_ text: String) {
        let p = text.split(separator: "-", omittingEmptySubsequences: false)
        guard p.count == 3, p[0].count == 4, p[1].count == 2, p[2].count == 2,
              p.allSatisfy({ $0.allSatisfy { $0.isASCII && $0.isNumber } }),
              let y = Int(p[0]), let m = Int(p[1]), let d = Int(p[2]) else { return nil }
        self.init(year: y, month: m, day: d)
    }
    public init(_ date: Date, in timeZone: TimeZone) {
        let parts = Self.gregorian(in: timeZone).dateComponents([.year, .month, .day], from: date)
        (self.year, self.month, self.day) = (parts.year!, parts.month!, parts.day!)
    }
    public var description: String { String(format: "%04d-%02d-%02d", year, month, day) }
    public func start(in timeZone: TimeZone) -> Date {
        Self.gregorian(in: timeZone).date(from: DateComponents(year: year, month: month, day: day))!
    }
    public func adding(days: Int) -> CalendarDay {
        CalendarDay(Self.gregorian().date(byAdding: .day, value: days, to: start(in: Self.utc))!, in: Self.utc)
    }
    public var weekday: Int { Self.gregorian().component(.weekday, from: start(in: Self.utc)) }
    public static func < (lhs: CalendarDay, rhs: CalendarDay) -> Bool {
        (lhs.year, lhs.month, lhs.day) < (rhs.year, rhs.month, rhs.day)
    }
    public init(from decoder: Decoder) throws {
        let text = try decoder.singleValueContainer().decode(String.self)
        guard let day = CalendarDay(text) else {
            let ctx = DecodingError.Context(codingPath: decoder.codingPath, debugDescription: "expected YYYY-MM-DD, got \(text)")
            throw DecodingError.dataCorrupted(ctx)
        }
        self = day
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        try c.encode(description)
    }
}
/// ISO 8601 instants matching the server's `Date.parse` contract.
public enum ISOInstant {
    private static let withFraction = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
    private static let plain = Date.ISO8601FormatStyle()
    public static func string(_ date: Date) -> String { withFraction.format(date) }
    public static func date(_ text: String) -> Date? { (try? withFraction.parse(text)) ?? (try? plain.parse(text)) }
    public static func encoder() -> JSONEncoder {
        let encoder = CompactJSON.encoder()
        encoder.dateEncodingStrategy = .custom { date, enc in
            var c = enc.singleValueContainer()
            try c.encode(string(date))
        }
        return encoder
    }
    public static func decoder() -> JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { dec in
            let c = try dec.singleValueContainer()
            let text = try c.decode(String.self)
            guard let parsed = date(text) else {
                throw DecodingError.dataCorruptedError(in: c, debugDescription: "not ISO 8601: \(text)")
            }
            return parsed
        }
        return decoder
    }
}
