import Foundation

/// One line of a recording's file. Replaying the lines rebuilds the recording.
public enum TrackEvent: Codable, Equatable, Sendable {
    case begin(id: UUID, sport: Sport, at: Instant, tz: String)
    case point(RoutePoint)
    case pause(at: Instant)
    case resume(at: Instant)
    case end(at: Instant)
}

/// A location as the phone reported it.
public struct Fix: Sendable {
    public let lat: Double
    public let lon: Double
    /// Metres. Negative when the phone does not trust the position.
    public let accuracy: Double
    public let at: Instant

    public init(lat: Double, lon: Double, accuracy: Double, at: Instant) {
        self.lat = lat
        self.lon = lon
        self.accuracy = accuracy
        self.at = at
    }
}

public struct RecordedTrack: Equatable, Sendable, Identifiable {
    public enum Phase: Sendable { case recording, paused, ended }

    /// Older than this on arrival is a cached position, not where the person is.
    public static let maxAge = 15.0
    /// The phone's clock and the GPS time differ by a little.
    public static let maxLead = 2.0
    public static let maxAccuracy = 50.0

    public let id: UUID
    public let sport: Sport
    public let start: Instant
    public let tz: String
    public private(set) var phase = Phase.recording
    public private(set) var segments: [[RoutePoint]] = [[]]
    /// The latest moment the file proves. An interrupted recording ends here.
    public private(set) var latest: Instant
    /// No point from before the last start or resume belongs to this segment.
    private var segmentStart: Instant

    public init?(_ first: TrackEvent) {
        guard case let .begin(id, sport, at, tz) = first else { return nil }
        self.id = id
        self.sport = sport
        self.tz = tz
        (start, latest, segmentStart) = (at, at, at)
    }

    public var deadline: Instant { start.adding(seconds: RouteLimits.seconds) }
    public var pointCount: Int { segments.reduce(0) { $0 + $1.count } }
    public var usableSegments: Int { segments.count { $0.count >= RouteLimits.pointsPerSegment } }
    public var canResume: Bool { phase == .paused && usableSegments < RouteLimits.segments }

    /// The point to keep, or nil for a stale, vague, repeated or impossible fix.
    public func point(from fix: Fix, now: Instant) -> RoutePoint? {
        let point = RoutePoint(lat: fix.lat, lon: fix.lon, at: fix.at)
        guard phase == .recording, point.isOnEarth, (0...Self.maxAccuracy).contains(fix.accuracy),
              fix.at >= segmentStart, fix.at <= deadline,
              (-Self.maxLead...Self.maxAge).contains(now.seconds(since: fix.at)),
              pointCount == 0 || fix.at > latest else { return nil }
        return point
    }

    /// Moves a button press into the recording's own time, in case the clock went back.
    public func moment(_ now: Instant) -> Instant { min(max(now, latest), deadline) }

    public mutating func apply(_ event: TrackEvent) {
        switch event {
        case .begin: return
        case let .point(point):
            segments[segments.count - 1].append(point)
            latest = point.at
        case let .pause(at):
            (phase, latest) = (.paused, at)
        case let .resume(at):
            (phase, latest, segmentStart) = (.recording, at, at)
            if segments[segments.count - 1].count >= RouteLimits.pointsPerSegment {
                segments.append([])
            } else {
                segments[segments.count - 1] = []
            }
        case let .end(at):
            (phase, latest) = (.ended, at)
        }
    }

    public func prepare() throws(RouteError) -> PreparedRoute {
        try RouteBuilder.prepare(source: .recorder, id: id, sport: sport, start: start, end: latest, tz: tz, segments: segments)
    }
}
