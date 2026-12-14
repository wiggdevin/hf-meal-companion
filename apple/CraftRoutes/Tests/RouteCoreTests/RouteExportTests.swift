import Foundation
import Testing
@testable import RouteCore

let t0 = Instant(iso8601: "2026-01-01T12:00:00.000Z")!

func line(_ count: Int, from second: Double = 0, every step: Double = 1) -> [RoutePoint] {
    (0..<count).map { i in
        RoutePoint(lat: 0.01, lon: 0.01 + Double(i) * 0.00001, at: Instant(ms: t0.ms + Int64((second + Double(i) * step) * 1000)))
    }
}

func export(_ segments: [[RoutePoint]], end: Instant = t0.adding(seconds: 86_400), tz: String = "America/Los_Angeles") -> RouteExport {
    RouteExport(source: .healthkit, id: UUID(), sport: .ride, start: t0, end: end, tz: tz, segments: segments)
}

func prepare(_ segments: [[RoutePoint]], end: Instant = t0.adding(seconds: 86_400)) throws -> PreparedRoute {
    try RouteBuilder.prepare(source: .recorder, id: UUID(), sport: .run, start: t0, end: end, tz: "Etc/UTC", segments: segments)
}

@Suite("Export file") struct RouteExportTests {
    @Test func hasExactlyTheAgreedKeysAndTypes() throws {
        let route = export([line(2), line(2, from: 10)])
        let data = try route.json()
        let json = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(Set(json.keys) == ["version", "source", "id", "sport", "start", "end", "tz", "segments"])
        #expect(json["version"] as? Int == 1)
        #expect(json["source"] as? String == "healthkit")
        #expect(json["id"] as? String == route.id.uuidString)
        #expect(json["sport"] as? String == "ride")
        #expect(json["start"] as? String == "2026-01-01T12:00:00.000Z")
        #expect(json["end"] as? String == "2026-01-02T12:00:00.000Z")
        let segments = try #require(json["segments"] as? [[[String: Any]]])
        #expect(segments.map(\.count) == [2, 2])
        #expect(segments.joined().allSatisfy { Set($0.keys) == ["lat", "lon", "at"] && $0["lat"] is Double && $0["lon"] is Double && $0["at"] is String })
        #expect(String(decoding: data, as: UTF8.self).contains("\"tz\":\"America/Los_Angeles\""))
        #expect(try JSONDecoder().decode(RouteExport.self, from: data) == route)
        #expect(try route.json() == data)
    }

    @Test func textKeepsEveryMillisecond() {
        for ms in [t0.ms, t0.ms + 1, t0.ms + 123, t0.ms + 999, 1_700_000_000_289, 5, -1] {
            #expect(Instant(iso8601: Instant(ms: ms).iso8601) == Instant(ms: ms))
        }
        #expect(Instant(ms: t0.ms + 7).iso8601 == "2026-01-01T12:00:00.007Z")
    }

    @Test func refusesEveryBrokenRule() throws {
        let good = line(3)
        func fails(_ error: RouteError, _ route: RouteExport) { #expect(throws: error) { try route.json() } }
        fails(.timeZone, export([good], tz: "GMT-0700"))
        fails(.timeZone, export([good], tz: "PST"))
        fails(.timeZone, export([good], tz: "Mars/Base"))
        fails(.window, export([good], end: t0))
        fails(.tooLong, export([good], end: Instant(ms: t0.ms + 86_400_001)))
        fails(.noRoute, export([]))
        fails(.shortSegment, export([good, line(1, from: 10)]))
        fails(.tooManySegments, export((0..<129).map { line(2, from: Double($0) * 10) }))
        fails(.tooManyPoints, export([line(10_001)]))
        fails(.order, export([line(3), line(3, from: 2)]))
        fails(.order, export([[good[0], good[0]]]))
        fails(.order, export([good], end: t0.adding(seconds: 1)))
        fails(.order, export([line(3, from: -1)]))
        for (lat, lon) in [(90.1, 0.0), (0, -180.1), (.nan, 0), (0, .infinity)] {
            fails(.coordinate, export([[good[0], RoutePoint(lat: lat, lon: lon, at: t0.adding(seconds: 5))]]))
        }
    }

    @Test func acceptsTheLimitsThemselves() throws {
        _ = try export([line(10_000)]).json()
        _ = try export((0..<128).map { line(2, from: Double($0) * 10) }).json()
    }
}

@Suite("Cleaning") struct RouteBuilderTests {
    @Test func leavesOutRepeatedOutsideAndLonePointsAndCountsThem() throws {
        let route = try prepare([line(3, from: -1), line(3, from: 1), line(1, from: 50), line(3, from: 99)], end: t0.adding(seconds: 100))
        // -1 is early, 1 repeats, 50 is alone, 101 is late.
        #expect(route.export.segments.map(\.count) == [2, 2, 2])
        #expect((route.read, route.dropped, route.kept) == (10, 4, 6))
    }

    @Test func thinsALongRouteEvenlyAndKeepsTheEnds() throws {
        let segments = [line(60_000), line(2, from: 60_010), line(20_000, from: 60_020)]
        let route = try prepare(segments)
        #expect(route.kept <= RouteLimits.points && route.kept > RouteLimits.points - 4)
        #expect(route.read == 80_002 && route.dropped == 0)
        for (before, after) in zip(segments, route.export.segments) {
            #expect(after.first == before.first && after.last == before.last)
            let gaps = zip(after, after.dropFirst()).map { $1.at.seconds(since: $0.at) }
            #expect(gaps.max()! - gaps.min()! <= 1)
        }
    }

    @Test func thinsManySmallSegmentsWithinTheLimit() throws {
        let segments = (0..<128).map { line($0 % 2 == 0 ? 2 : 200, from: Double($0) * 300) }
        #expect(try prepare(segments).kept <= RouteLimits.points)
    }

    @Test func refusesWhatCannotBeExported() {
        #expect(throws: RouteError.noRoute) { try prepare([]) }
        #expect(throws: RouteError.noRoute) { try prepare([line(1), []]) }
        #expect(throws: RouteError.tooLong) { try prepare([line(3)], end: t0.adding(seconds: 86_401)) }
        #expect(throws: RouteError.tooManySegments) { try prepare((0..<129).map { line(2, from: Double($0) * 10) }) }
    }

    @Test func aGapAddsNoDistance() throws {
        let here = [RoutePoint(lat: 0, lon: 0, at: t0), RoutePoint(lat: 0, lon: 0.001, at: t0.adding(seconds: 9))]
        let far = [RoutePoint(lat: 5, lon: 0, at: t0.adding(seconds: 20)), RoutePoint(lat: 5, lon: 0, at: t0.adding(seconds: 30))]
        #expect(abs(try prepare([here, far]).metres - 111.19) < 0.1)
    }
}

@Suite("Apple Health routes") struct WorkoutRouteTests {
    func seconds(_ segments: [[RoutePoint]]) -> [[Int]] { segments.map { $0.map { Int($0.at.seconds(since: t0)) } } }

    @Test func splitsAtPausesAndLeavesPausedPointsOut() {
        let marks = [PauseMark(.tapped, pauses: true, at: t0.adding(seconds: 3)), PauseMark(.tapped, pauses: false, at: t0.adding(seconds: 6))]
        let result = WorkoutRoute.segments(routes: [line(10)], marks: marks, end: t0.adding(seconds: 10))
        #expect(seconds(result) == [[0, 1, 2, 3], [6, 7, 8, 9]])
    }

    @Test func aMotionResumeDoesNotEndATappedPause() {
        let marks = [
            PauseMark(.motion, pauses: true, at: t0.adding(seconds: 2)), PauseMark(.tapped, pauses: true, at: t0.adding(seconds: 3)),
            PauseMark(.motion, pauses: false, at: t0.adding(seconds: 4)), PauseMark(.tapped, pauses: false, at: t0.adding(seconds: 7)),
        ]
        let result = WorkoutRoute.segments(routes: [line(10)], marks: marks, end: t0.adding(seconds: 10))
        #expect(seconds(result) == [[0, 1, 2], [7, 8, 9]])
    }

    @Test func aPauseWithoutResumeLastsToTheEnd() {
        let marks = [PauseMark(.tapped, pauses: true, at: t0.adding(seconds: 5))]
        let result = WorkoutRoute.segments(routes: [line(10)], marks: marks, end: t0.adding(seconds: 20))
        #expect(seconds(result) == [[0, 1, 2, 3, 4, 5]])
    }

    @Test func routeSamplesStaySeparateAndAnOverlapIsUsedOnce() throws {
        let segments = WorkoutRoute.segments(routes: [line(10), line(10), line(10, from: 5), []], marks: [], end: t0.adding(seconds: 20))
        let route = try prepare(segments)
        #expect(seconds(route.export.segments) == [Array(0...9), Array(10...14)])
        #expect(route.dropped == 15)
    }
}

@Suite("Synthetic route") struct SyntheticRouteTests {
    @Test(arguments: Sport.allCases) func isValidFixedAndAtSea(_ sport: Sport) throws {
        let route = try SyntheticRoute.prepare(sport)
        #expect(try route.export.json() == SyntheticRoute.prepare(sport).export.json())
        #expect(route.export.segments.map(\.count) == [300, 300])
        #expect(route.dropped == 0 && route.thinned == 0)
        #expect(route.export.segments.joined().allSatisfy { (0...1).contains($0.lat) && (0...1).contains($0.lon) })
        #expect(route.metres > 5_000)
    }

    @Test func runAndRideHaveDifferentIds() throws {
        #expect(try SyntheticRoute.prepare(.run).export.id != SyntheticRoute.prepare(.ride).export.id)
    }
}

@Suite("Privacy") struct PrivacyTests {
    /// Routes must not reach a log or a network. Local source only, so this reads the files.
    @Test func noSourceLogsOrUploads() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let banned = ["print(", "NSLog", "os_log", "Logger", "import OSLog", "URLSession", "import Network", "import MapKit", "ShareLink", "http"]
        var checked = 0
        for folder in ["Sources", "App"] {
            let files = try #require(FileManager.default.enumerator(at: root.appending(path: folder), includingPropertiesForKeys: nil))
            for case let file as URL in files where file.pathExtension == "swift" {
                let text = try String(contentsOf: file, encoding: .utf8)
                for word in banned { #expect(!text.contains(word), "\(file.lastPathComponent) has \(word)") }
                checked += 1
            }
        }
        #expect(checked > 10)
    }
}
