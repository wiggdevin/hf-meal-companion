import Foundation
public struct PreparedRoute: Equatable, Sendable {
    public let export: RouteExport, read: Int, dropped: Int, thinned: Int
    public var kept: Int { read - dropped - thinned }
    public var metres: Double {
        export.segments.reduce(0) { total, seg in total + zip(seg, seg.dropFirst()).reduce(0) { $0 + Self.metres($1.0, $1.1) } }
    }
    static func metres(_ a: RoutePoint, _ b: RoutePoint) -> Double {
        let r = Double.pi / 180, (dLat, dLon) = ((b.lat - a.lat) * r, (b.lon - a.lon) * r)
        let h = pow(sin(dLat / 2), 2) + cos(a.lat * r) * cos(b.lat * r) * pow(sin(dLon / 2), 2)
        return 2 * 6_371_000 * asin(min(1, sqrt(h)))
    }
}
public enum RouteBuilder {
    public static func prepare(source: RouteSource, id: UUID, sport: Sport, start: Instant, end: Instant,
                               tz: String, segments: [[RoutePoint]]) throws(RouteError) -> PreparedRoute {
        var last: Instant?
        let clean = segments.map { seg in
            seg.filter { p in
                guard p.isOnEarth, p.at >= start, p.at <= end, last.map({ p.at > $0 }) ?? true else { return false }
                last = p.at; return true }
        }.filter { $0.count >= RouteLimits.pointsPerSegment }
        guard clean.count <= RouteLimits.segments else { throw .tooManySegments }
        let thinned = thin(clean, to: RouteLimits.points)
        let export = RouteExport(source: source, id: id, sport: sport, start: start, end: end, tz: tz, segments: thinned)
        try export.validate()
        let (read, usable, kept) = (count(segments), count(clean), count(thinned))
        return PreparedRoute(export: export, read: read, dropped: read - usable, thinned: usable - kept)
    }
    static func thin(_ segments: [[RoutePoint]], to limit: Int) -> [[RoutePoint]] {
        let total = count(segments)
        guard total > limit else { return segments }
        let ends = 2 * segments.count
        return segments.map { seg in
            let keep = 2 + (seg.count - 2) * (limit - ends) / (total - ends)
            return (0..<keep).map { seg[$0 * (seg.count - 1) / (keep - 1)] }
        }
    }
    private static func count(_ segments: [[RoutePoint]]) -> Int { segments.reduce(0) { $0 + $1.count } }
}
