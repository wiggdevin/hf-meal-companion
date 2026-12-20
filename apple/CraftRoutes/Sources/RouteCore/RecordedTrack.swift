import Foundation
public enum TrackEvent: Codable, Equatable, Sendable {
    case begin(id: UUID, sport: Sport, at: Instant, tz: String)
    case point(RoutePoint), pause(at: Instant), resume(at: Instant), end(at: Instant)
}
public struct Fix: Sendable {
    public let lat: Double, lon: Double, accuracy: Double, at: Instant
    public init(lat: Double, lon: Double, accuracy: Double, at: Instant) {
        (self.lat, self.lon, self.accuracy, self.at) = (lat, lon, accuracy, at)
    }
}
public struct RecordedTrack: Equatable, Sendable, Identifiable {
    public enum Phase: Sendable { case recording, paused, ended }
    public static let maxAge = 15.0, maxLead = 2.0, maxAccuracy = 50.0
    public let id: UUID, sport: Sport, start: Instant, tz: String
    public private(set) var phase = Phase.recording, segments: [[RoutePoint]] = [[]], latest: Instant
    private var segmentStart: Instant
    public init?(_ first: TrackEvent) {
        guard case let .begin(id, sport, at, tz) = first else { return nil }
        (self.id, self.sport, self.tz) = (id, sport, tz)
        (start, latest, segmentStart) = (at, at, at)
    }
    public var deadline: Instant { start.adding(seconds: RouteLimits.seconds) }
    public var pointCount: Int { segments.reduce(0) { $0 + $1.count } }
    public var usableSegments: Int { segments.count { $0.count >= RouteLimits.pointsPerSegment } }
    public var canResume: Bool { phase == .paused && usableSegments < RouteLimits.segments }
    public func point(from fix: Fix, now: Instant) -> RoutePoint? {
        let p = RoutePoint(lat: fix.lat, lon: fix.lon, at: fix.at)
        guard phase == .recording, p.isOnEarth, (0...Self.maxAccuracy).contains(fix.accuracy),
              fix.at >= segmentStart, fix.at <= deadline,
              (-Self.maxLead...Self.maxAge).contains(now.seconds(since: fix.at)),
              pointCount == 0 || fix.at > latest else { return nil }
        return p }
    public func moment(_ now: Instant) -> Instant { min(max(now, latest), deadline) }
    public mutating func apply(_ event: TrackEvent) {
        switch event {
        case .begin: return
        case let .point(p): segments[segments.count - 1].append(p); latest = p.at
        case let .pause(at): (phase, latest) = (.paused, at)
        case let .resume(at):
            (phase, latest, segmentStart) = (.recording, at, at)
            if segments[segments.count - 1].count >= RouteLimits.pointsPerSegment { segments.append([]) }
            else { segments[segments.count - 1] = [] }
        case let .end(at): (phase, latest) = (.ended, at)
        }
    }
    public func prepare() throws(RouteError) -> PreparedRoute {
        try RouteBuilder.prepare(source: .recorder, id: id, sport: sport, start: start, end: latest, tz: tz, segments: segments)
    }
}
