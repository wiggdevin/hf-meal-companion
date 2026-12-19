import Foundation
public enum RouteSource: String, Codable, Sendable { case healthkit, recorder }
public enum Sport: String, Codable, Sendable, CaseIterable { case run, ride }
public struct RoutePoint: Codable, Hashable, Sendable {
    public let lat: Double, lon: Double, at: Instant
    public init(lat: Double, lon: Double, at: Instant) { (self.lat, self.lon, self.at) = (lat, lon, at) }
    public var isOnEarth: Bool { (-90...90).contains(lat) && (-180...180).contains(lon) }
}
public enum RouteLimits {
    public static let points = 10_000, segments = 128, pointsPerSegment = 2, seconds: Int64 = 24 * 60 * 60 }
public enum RouteError: Error, Equatable, Sendable, LocalizedError {
    case version, timeZone, window, tooLong, noRoute, tooManySegments, tooManyPoints, shortSegment, coordinate, order
    public var errorDescription: String? {
        switch self {
        case .version: "The file version is not 1."
        case .timeZone: "The time zone is not an IANA name."
        case .window: "The end is not after the start."
        case .tooLong: "This activity is longer than 24 hours, so it cannot be exported."
        case .noRoute: "There is no route here: a route needs at least two GPS points in a row."
        case .tooManySegments: "This route has more than 128 separate parts, so it cannot be exported."
        case .tooManyPoints: "The route has more than 10,000 points."
        case .shortSegment: "A part of the route has fewer than two points."
        case .coordinate: "A point is not a place on Earth."
        case .order: "The points are not in time order inside the activity." }
    }
}
public struct RouteExport: Codable, Equatable, Sendable {
    public let version: Int, source: RouteSource, id: UUID, sport: Sport
    public let start: Instant, end: Instant, tz: String, segments: [[RoutePoint]]
    init(source: RouteSource, id: UUID, sport: Sport, start: Instant, end: Instant, tz: String, segments: [[RoutePoint]]) {
        (version, self.source, self.id, self.sport) = (1, source, id, sport)
        (self.start, self.end, self.tz, self.segments) = (start, end, tz, segments)
    }
    public func validate() throws(RouteError) {
        guard version == 1 else { throw .version }
        guard Self.isIANA(tz) else { throw .timeZone }
        guard start < end else { throw .window }
        guard end <= start.adding(seconds: RouteLimits.seconds) else { throw .tooLong }
        guard !segments.isEmpty else { throw .noRoute }
        guard segments.count <= RouteLimits.segments else { throw .tooManySegments }
        guard segments.allSatisfy({ $0.count >= RouteLimits.pointsPerSegment }) else { throw .shortSegment }
        let points = segments.flatMap { $0 }
        guard points.count <= RouteLimits.points else { throw .tooManyPoints }
        guard points.allSatisfy(\.isOnEarth) else { throw .coordinate }
        guard points[0].at >= start, points[points.count - 1].at <= end,
              zip(points, points.dropFirst()).allSatisfy({ $0.at < $1.at }) else { throw .order }
    }
    public func json() throws -> Data {
        try validate()
        let enc = JSONEncoder()
        enc.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return try enc.encode(self)
    }
    public static func isIANA(_ name: String) -> Bool {
        TimeZone(identifier: name) != nil && (name == "UTC" || name == "GMT" || name.contains("/"))
    }
}
