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
        /// The hours this phone has a total on the server for. Only these can be set back to zero.
        public var sent: Set<Date>
        public init(last: Date, full: Date, sent: Set<Date> = []) { (self.last, self.full, self.sent) = (last, full, sent) }
        init?(_ data: Data?) {
            guard let fields = data.flatMap({ String(data: $0, encoding: .utf8) })?.split(separator: ","), fields.count >= 2 else { return nil }
            let numbers = fields.compactMap { Int($0) }
            guard numbers.count == fields.count else { return nil }
            self.init(last: Date(timeIntervalSince1970: TimeInterval(numbers[0])), full: Date(timeIntervalSince1970: TimeInterval(numbers[1])),
                      sent: Set(numbers.dropFirst(2).map { Date(timeIntervalSince1970: TimeInterval($0) * hour) }))
        }
        /// `last,full` in epoch seconds, then one epoch-hour number per sent hour.
        public var data: Data {
            let numbers = [Int(last.timeIntervalSince1970), Int(full.timeIntervalSince1970)]
                + sent.map { Int($0.timeIntervalSince1970 / hour) }.sorted()
            return Data(numbers.map(String.init).joined(separator: ",").utf8)
        }
    }
    public struct Window: Sendable, Hashable {
        public var start: Date
        /// The cursor as it stands; at the epoch on a first upload, so an interrupted one starts over.
        public var before = Cursor(last: Date(timeIntervalSince1970: 0), full: Date(timeIntervalSince1970: 0))
        /// Written back as the cursor, with the hours just sent added, once the window has uploaded.
        public var next: Cursor
    }

    public static func floorToHour(_ date: Date) -> Date {
        Date(timeIntervalSince1970: (date.timeIntervalSince1970 / hour).rounded(.down) * hour)
    }

    /// What to read, or nil when the totals went up moments ago.
    public static func window(cursor data: Data?, now: Date, timeZone: TimeZone) -> Window? {
        let oldest = floorToHour(CalendarDay(now, in: timeZone).adding(days: -backfillDays).start(in: timeZone))
        guard let cursor = Cursor(data), cursor.last <= now, cursor.full <= now else {
            return .init(start: oldest, next: .init(last: now, full: now))
        }
        guard now.timeIntervalSince(cursor.last) >= minimumGap else { return nil }
        let sent = cursor.sent.filter { $0 >= oldest }
        if now.timeIntervalSince(cursor.full) >= Double(fullResendDays) * 24 * hour {
            return .init(start: oldest, before: cursor, next: .init(last: now, full: now, sent: sent))
        }
        let recent = floorToHour(CalendarDay(cursor.last, in: timeZone).adding(days: -resendDays).start(in: timeZone))
        return .init(start: max(oldest, recent), before: cursor, next: .init(last: now, full: cursor.full, sent: sent))
    }

    /// The id is stable per type and hour, so a resend replaces the total.
    /// Newest hour first; the running hour ends at `now`. An hour this phone sent before and that is empty
    /// now goes up as zero. It says nothing about hours it never sent: another phone may hold those.
    /// A window with nothing in it looks the same as access being off, so it changes nothing and keeps the cursor.
    public static func changes(_ type: HealthSampleType, key: HealthAnchorKey, totals: [Date: Double],
                               window: Window, now: Date) -> HealthTypeChanges {
        var hours = totals.filter { $0.value.isFinite && $0.value > 0 && $0.key >= window.start && $0.key < now }
        guard !hours.isEmpty else { return .init(key: key) }
        var next = window.next
        let emptied = next.sent.filter { $0 >= window.start && $0 < now && hours[$0] == nil }
        next.sent = next.sent.subtracting(emptied).union(hours.keys)
        for start in emptied { hours[start] = 0 }
        let samples = hours.sorted { $0.key > $1.key }.map { start, value in
            HealthIngestSample(type: type, value: value, start: start, end: min(start.addingTimeInterval(hour), now),
                               vendorSampleId: "hourly:\(type.rawValue):\(Int(start.timeIntervalSince1970))",
                               vendorUpdatedAt: now, deviceLabel: "Apple Health")
        }
        return .init(key: key, samples: samples, newAnchor: next.data)
    }

    /// The hours about to go up, noted before they do. If the connection drops after the server has some of
    /// them, a later sync still knows which hours it may have to set back to zero. Nil when nothing goes up.
    public static func note(_ change: HealthTypeChanges, window: Window) -> HealthTypeChanges? {
        guard change.newAnchor != nil else { return nil }
        var cursor = window.before
        cursor.sent.formUnion(change.samples.compactMap { ISOInstant.date($0.startTime) })
        return .init(key: change.key, newAnchor: cursor.data)
    }

    /// Today's hours of every type in one small payload, ahead of the per-type windows. It carries no
    /// cursor: the windows send the same hours again, so nothing is lost if this one is refused.
    public static func todayFirst(_ changes: [HealthTypeChanges], now: Date, timeZone: TimeZone) -> [HealthTypeChanges] {
        let midnight = ISOInstant.string(floorToHour(CalendarDay(now, in: timeZone).start(in: timeZone)))
        let today = changes.flatMap { $0.samples.filter { $0.startTime >= midnight } }
        return (today.isEmpty ? [] : [.init(key: .hourlySteps, samples: today)]) + changes
    }
}
