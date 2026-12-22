import Foundation
import MealCore

/// Steps and energy go up as hourly totals, which Apple Health has already de-duplicated across the Watch
/// and the iPhone. A watch writes over 1,000 raw readings a day; 24 totals per type say the same thing.
/// Hours sit on the UTC grid, so a change of time zone rewrites the same buckets instead of adding shifted ones.
/// In a zone with a half-hour offset, the bucket across midnight is filed under the day it began.
public enum HourlyTotals {
    /// One cursor per type: each is authorized on its own, so each backfills when it first has data.
    public static let keys: [(type: HealthSampleType, key: HealthAnchorKey)] = [
        (.stepCount, .hourlySteps), (.activeEnergy, .hourlyActiveEnergy), (.basalEnergy, .hourlyBasalEnergy)]
    /// Covers the server's 90-day daily window (`MAX_DAILY_WINDOW_DAYS`) with room to spare.
    public static let backfillDays = 100
    /// A Watch can hand over readings a few days late, so recent days are always sent again.
    public static let resendDays = 3
    /// Later corrections and deletions are caught by sending the whole window again once a week.
    public static let fullResendDays = 7
    static let hour: TimeInterval = 3600
    /// Other feeds may page many times in one sync; the totals go up once.
    static let minimumGap: TimeInterval = 60

    public struct Cursor: Sendable, Hashable {
        public var last: Date, full: Date
        public init(last: Date, full: Date) { (self.last, self.full) = (last, full) }
        init?(_ data: Data?) {
            let parts = data.flatMap { String(data: $0, encoding: .utf8) }?.split(separator: ",").compactMap { TimeInterval($0) }
            guard let parts, parts.count == 2 else { return nil }
            self.init(last: Date(timeIntervalSince1970: parts[0]), full: Date(timeIntervalSince1970: parts[1]))
        }
        public var data: Data { Data("\(Int(last.timeIntervalSince1970)),\(Int(full.timeIntervalSince1970))".utf8) }
    }
    public struct Window: Sendable, Hashable {
        public var start: Date
        /// Written back as the cursor once the window has uploaded.
        public var next: Cursor
        /// False on a first upload: there is nothing on the server to clear.
        public var clearsEmptyHours: Bool
    }

    public static func floorToHour(_ date: Date) -> Date {
        Date(timeIntervalSince1970: (date.timeIntervalSince1970 / hour).rounded(.down) * hour)
    }

    /// What to read, or nil when the totals went up moments ago.
    public static func window(cursor data: Data?, now: Date, timeZone: TimeZone) -> Window? {
        let oldest = floorToHour(CalendarDay(now, in: timeZone).adding(days: -backfillDays).start(in: timeZone))
        guard let cursor = Cursor(data), cursor.last <= now, cursor.full <= now else {
            return .init(start: oldest, next: .init(last: now, full: now), clearsEmptyHours: false)
        }
        guard now.timeIntervalSince(cursor.last) >= minimumGap else { return nil }
        if now.timeIntervalSince(cursor.full) >= Double(fullResendDays) * 24 * hour {
            return .init(start: oldest, next: .init(last: now, full: now), clearsEmptyHours: true)
        }
        let recent = floorToHour(CalendarDay(cursor.last, in: timeZone).adding(days: -resendDays).start(in: timeZone))
        return .init(start: max(oldest, recent), next: .init(last: now, full: cursor.full), clearsEmptyHours: true)
    }

    /// The id is stable per type and hour, so a resend replaces the total.
    static func id(_ type: HealthSampleType, _ start: Date) -> String {
        "hourly:\(type.rawValue):\(Int(start.timeIntervalSince1970))"
    }

    /// Newest hour first; the running hour ends at `now`. An hour whose readings were deleted is withdrawn.
    /// A window with nothing in it looks the same as access being off, so it clears nothing and keeps the cursor.
    public static func changes(_ type: HealthSampleType, key: HealthAnchorKey, totals: [Date: Double],
                               window: Window, now: Date) -> HealthTypeChanges {
        let live = totals.filter { $0.value.isFinite && $0.value > 0 && $0.key >= window.start && $0.key < now }
        guard !live.isEmpty else { return .init(key: key) }
        let samples = live.sorted { $0.key > $1.key }.map { start, value in
            HealthIngestSample(type: type, value: value, start: start, end: min(start.addingTimeInterval(hour), now),
                               vendorSampleId: id(type, start), vendorUpdatedAt: now, deviceLabel: "Apple Health")
        }
        let empty = window.clearsEmptyHours
            ? stride(from: window.start.timeIntervalSince1970, to: now.timeIntervalSince1970, by: hour)
                .map(Date.init(timeIntervalSince1970:)).filter { live[$0] == nil } : []
        return .init(key: key, samples: samples, deleted: empty.map { .init(kind: .sample, vendorId: id(type, $0)) },
                     newAnchor: window.next.data)
    }

    /// Today's hours of every type in one small payload, ahead of the per-type windows. It carries no
    /// cursor: the windows send the same hours again, so nothing is lost if this one is refused.
    public static func todayFirst(_ changes: [HealthTypeChanges], now: Date, timeZone: TimeZone) -> [HealthTypeChanges] {
        let midnight = ISOInstant.string(floorToHour(CalendarDay(now, in: timeZone).start(in: timeZone)))
        let today = changes.flatMap { $0.samples.filter { $0.startTime >= midnight } }
        return (today.isEmpty ? [] : [.init(key: .hourlySteps, samples: today)]) + changes
    }
}
