import Foundation

/// Made-up routes in open ocean near 0°, 0°, for testing an importer with no permission and no
/// person's data. The file format has no field for this, so the id, the place and the file name say it.
public enum SyntheticRoute {
    public static func prepare(_ sport: Sport) throws(RouteError) -> PreparedRoute {
        let id = switch sport {
        case .run: UUID(uuidString: "5EED0000-0000-4000-8000-00000000000A")!
        case .ride: UUID(uuidString: "5EED0000-0000-4000-8000-00000000000B")!
        }
        let start = Instant(iso8601: "2026-01-01T12:00:00.000Z")!
        // About 3 m/s and 7 m/s. A two-minute pause separates the two parts.
        let step = sport == .run ? 0.000135 : 0.000315
        let first = (0..<300).map { i in
            RoutePoint(lat: 0.01 + 0.0005 * sin(Double(i) / 40), lon: 0.01 + step * Double(i),
                       at: start.adding(seconds: Int64(i * 5 + 5)))
        }
        let turn = first[first.count - 1]
        let second = (0..<300).map { i in
            RoutePoint(lat: turn.lat + 0.001 + 0.0005 * sin(Double(i) / 40), lon: turn.lon - step * Double(i),
                       at: turn.at.adding(seconds: Int64(120 + i * 5)))
        }
        return try RouteBuilder.prepare(
            source: .recorder, id: id, sport: sport, start: start,
            end: second[second.count - 1].at.adding(seconds: 5), tz: "Etc/UTC", segments: [first, second])
    }
}
