import Foundation
import MealCore

/// Steps and energy go up as hourly totals, which Apple Health has already de-duplicated across the Watch
/// and the iPhone. A watch writes over 1,000 raw readings a day; 24 totals per type say the same thing.
public enum HourlyTotals {
    public static let types: [HealthSampleType] = [.stepCount, .activeEnergy, .basalEnergy]
    /// Covers the server's 90-day daily window (`MAX_DAILY_WINDOW_DAYS`) with room to spare.
    public static let backfillDays = 100
    /// A Watch can hand over readings a few days late, so recent days are always sent again.
    public static let resendDays = 3
    /// Other feeds may page many times in one sync; the totals go up once.
    static let minimumGap: TimeInterval = 60

    public struct Bucket: Sendable, Hashable {
        public var start: Date, value: Double
        public init(start: Date, value: Double) { (self.start, self.value) = (start, value) }
    }

    /// First local midnight to read from, or nil when the totals went up moments ago.
    public static func windowStart(anchor: Data?, now: Date, timeZone: TimeZone) -> Date? {
        let today = CalendarDay(now, in: timeZone)
        let oldest = today.adding(days: -backfillDays).start(in: timeZone)
        guard let last = lastSync(anchor), last <= now else { return oldest }
        guard now.timeIntervalSince(last) >= minimumGap else { return nil }
        return max(oldest, CalendarDay(last, in: timeZone).adding(days: -resendDays).start(in: timeZone))
    }

    public static func anchor(at now: Date) -> Data { Data(String(Int(now.timeIntervalSince1970)).utf8) }

    static func lastSync(_ anchor: Data?) -> Date? {
        anchor.flatMap { String(data: $0, encoding: .utf8) }.flatMap(TimeInterval.init).map(Date.init(timeIntervalSince1970:))
    }

    /// The id is stable per type and hour, so a resend replaces the total. The running hour ends at `now`.
    public static func samples(_ type: HealthSampleType, _ buckets: [Bucket], now: Date) -> [HealthIngestSample] {
        buckets.compactMap { b in
            guard b.value.isFinite, b.value > 0, b.start < now else { return nil }
            return HealthIngestSample(type: type, value: b.value, start: b.start, end: min(b.start.addingTimeInterval(3600), now),
                                      vendorSampleId: "hourly:\(type.rawValue):\(Int(b.start.timeIntervalSince1970))",
                                      vendorUpdatedAt: now, deviceLabel: "Apple Health")
        }
    }
}
