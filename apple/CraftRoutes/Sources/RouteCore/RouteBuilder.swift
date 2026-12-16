import Foundation

/// A route ready to export, with what was left out on the way.
public struct PreparedRoute: Equatable, Sendable {
    public let export: RouteExport
    /// Points the source had, before cleaning.
    public let read: Int
    /// Points left out because they broke the file's rules (outside the activity, repeated, alone).
    public let dropped: Int
    /// Points left out evenly to fit the 10,000 limit.
    public let thinned: Int

    public var kept: Int { read - dropped - thinned }

    /// Straight-line metres between consecutive points. A gap between segments adds nothing.
    public var metres: Double {
        export.segments.reduce(0) { total, segment in
            total + zip(segment, segment.dropFirst()).reduce(0) { $0 + Self.metres($1.0, $1.1) }
        }
    }

    static func metres(_ a: RoutePoint, _ b: RoutePoint) -> Double {
        let radians = Double.pi / 180
        let (dLat, dLon) = ((b.lat - a.lat) * radians, (b.lon - a.lon) * radians)
        let h = pow(sin(dLat / 2), 2) + cos(a.lat * radians) * cos(b.lat * radians) * pow(sin(dLon / 2), 2)
        return 2 * 6_371_000 * asin(min(1, sqrt(h)))
    }
}

public enum RouteBuilder {
    /// Cleans raw segments and returns a route that passes `RouteExport.validate`.
    public static func prepare(
        source: RouteSource, id: UUID, sport: Sport, start: Instant, end: Instant, tz: String, segments: [[RoutePoint]]
    ) throws(RouteError) -> PreparedRoute {
        var last: Instant?
        let clean = segments.map { segment in
            segment.filter { point in
                guard point.isOnEarth, point.at >= start, point.at <= end, last.map({ point.at > $0 }) ?? true else {
                    return false
                }
                last = point.at
                return true
            }
        }.filter { $0.count >= RouteLimits.pointsPerSegment }
        guard clean.count <= RouteLimits.segments else { throw .tooManySegments }

        let thin = thin(clean, to: RouteLimits.points)
        let export = RouteExport(source: source, id: id, sport: sport, start: start, end: end, tz: tz, segments: thin)
        try export.validate()
        let (read, usable, kept) = (count(segments), count(clean), count(thin))
        return PreparedRoute(export: export, read: read, dropped: read - usable, thinned: usable - kept)
    }

    /// Keeps the first and last point of every segment and spreads the rest evenly.
    static func thin(_ segments: [[RoutePoint]], to limit: Int) -> [[RoutePoint]] {
        let total = count(segments)
        guard total > limit else { return segments }
        let ends = 2 * segments.count
        return segments.map { segment in
            let keep = 2 + (segment.count - 2) * (limit - ends) / (total - ends)
            return (0..<keep).map { segment[$0 * (segment.count - 1) / (keep - 1)] }
        }
    }

    private static func count(_ segments: [[RoutePoint]]) -> Int { segments.reduce(0) { $0 + $1.count } }
}
