import Foundation

/// A pause or resume mark on an Apple Health workout.
public struct PauseMark: Sendable {
    /// A pause the person tapped and one the watch detected overlap, so each ends only its own.
    public enum Cause: Sendable, CaseIterable { case tapped, motion }
    public let cause: Cause
    public let pauses: Bool
    public let at: Instant

    public init(_ cause: Cause, pauses: Bool, at: Instant) {
        self.cause = cause
        self.pauses = pauses
        self.at = at
    }
}

/// Turns the route samples of one Apple Health workout into segments.
public enum WorkoutRoute {
    /// Each route sample starts a segment, and so does each pause inside one. Points recorded while
    /// paused are left out, as the recorder does. `routes` must be in start order.
    public static func segments(routes: [[RoutePoint]], marks: [PauseMark], end: Instant) -> [[RoutePoint]] {
        let pauses = pauses(marks, end: end)
        var segments: [[RoutePoint]] = []
        for route in routes {
            var current: [RoutePoint] = []
            var next = 0
            for point in route.sorted(by: { $0.at < $1.at }) {
                var crossed = false
                while next < pauses.count, pauses[next].upperBound <= point.at {
                    next += 1
                    crossed = true
                }
                if crossed, !current.isEmpty {
                    segments.append(current)
                    current = []
                }
                if next < pauses.count, pauses[next].lowerBound < point.at { continue }
                current.append(point)
            }
            if !current.isEmpty { segments.append(current) }
        }
        return segments
    }

    /// Paused spans in order, merged where they touch. A pause with no resume lasts to the end.
    static func pauses(_ marks: [PauseMark], end: Instant) -> [ClosedRange<Instant>] {
        var spans: [ClosedRange<Instant>] = []
        for cause in PauseMark.Cause.allCases {
            var open: Instant?
            for mark in marks.filter({ $0.cause == cause }).sorted(by: { $0.at < $1.at }) {
                if mark.pauses {
                    open = open ?? mark.at
                } else if let from = open {
                    spans.append(from...mark.at)
                    open = nil
                }
            }
            if let from = open, from < end { spans.append(from...end) }
        }
        return spans.sorted { $0.lowerBound < $1.lowerBound }.reduce(into: []) { merged, span in
            if let last = merged.last, span.lowerBound <= last.upperBound {
                merged[merged.count - 1] = last.lowerBound...max(last.upperBound, span.upperBound)
            } else {
                merged.append(span)
            }
        }
    }
}
