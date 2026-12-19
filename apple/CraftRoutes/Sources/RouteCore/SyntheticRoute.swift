import Foundation
public enum SyntheticRoute {
    public static func prepare(_ sport: Sport) throws(RouteError) -> PreparedRoute {
        let id = UUID(uuidString: sport == .run ? "5EED0000-0000-4000-8000-00000000000A" : "5EED0000-0000-4000-8000-00000000000B")!
        let start = Instant(iso8601: "2026-01-01T12:00:00.000Z")!, step = sport == .run ? 0.000135 : 0.000315
        let first = (0..<300).map { i in
            RoutePoint(lat: 0.01 + 0.0005 * sin(Double(i) / 40), lon: 0.01 + step * Double(i), at: start.adding(seconds: Int64(i * 5 + 5)))
        }
        let turn = first[first.count - 1]
        let second = (0..<300).map { i in
            RoutePoint(lat: turn.lat + 0.001 + 0.0005 * sin(Double(i) / 40), lon: turn.lon - step * Double(i),
                       at: turn.at.adding(seconds: Int64(120 + i * 5)))
        }
        return try RouteBuilder.prepare(source: .recorder, id: id, sport: sport, start: start,
                                        end: second[second.count - 1].at.adding(seconds: 5), tz: "Etc/UTC", segments: [first, second])
    }
}
