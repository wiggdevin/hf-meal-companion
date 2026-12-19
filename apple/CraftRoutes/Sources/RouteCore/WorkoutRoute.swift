import Foundation
public struct PauseMark: Sendable {
    public enum Cause: Sendable, CaseIterable { case tapped, motion }
    public let cause: Cause, pauses: Bool, at: Instant
    public init(_ cause: Cause, pauses: Bool, at: Instant) { (self.cause, self.pauses, self.at) = (cause, pauses, at) }
}
public enum WorkoutRoute {
    public static func segments(routes: [[RoutePoint]], marks: [PauseMark], end: Instant) -> [[RoutePoint]] {
        let pauses = pauses(marks, end: end)
        var segments: [[RoutePoint]] = []
        for route in routes {
            var current: [RoutePoint] = [], next = 0
            for p in route.sorted(by: { $0.at < $1.at }) {
                var crossed = false
                while next < pauses.count, pauses[next].upperBound <= p.at { next += 1; crossed = true }
                if crossed, !current.isEmpty { segments.append(current); current = [] }
                if next < pauses.count, pauses[next].lowerBound < p.at { continue }
                current.append(p)
            }
            if !current.isEmpty { segments.append(current) }
        }
        return segments }
    static func pauses(_ marks: [PauseMark], end: Instant) -> [ClosedRange<Instant>] {
        var spans: [ClosedRange<Instant>] = []
        for cause in PauseMark.Cause.allCases {
            var open: Instant?
            for m in marks.filter({ $0.cause == cause }).sorted(by: { $0.at < $1.at }) {
                if m.pauses { open = open ?? m.at }
                else if let from = open { spans.append(from...m.at); open = nil }
            }
            if let from = open, from < end { spans.append(from...end) }
        }
        return spans.sorted { $0.lowerBound < $1.lowerBound }.reduce(into: []) { merged, span in
            if let last = merged.last, span.lowerBound <= last.upperBound {
                merged[merged.count - 1] = last.lowerBound...max(last.upperBound, span.upperBound)
            } else { merged.append(span) }
        }
    }
}
