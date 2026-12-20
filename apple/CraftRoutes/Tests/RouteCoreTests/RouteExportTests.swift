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
        let route = export([line(2), line(2, from: 10)]), data = try route.json()
        let json = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
        #expect(Set(json.keys) == ["version", "source", "id", "sport", "start", "end", "tz", "segments"])
        #expect(json["version"] as? Int == 1 && json["source"] as? String == "healthkit")
        #expect(json["id"] as? String == route.id.uuidString && json["sport"] as? String == "ride")
        #expect(json["start"] as? String == "2026-01-01T12:00:00.000Z" && json["end"] as? String == "2026-01-02T12:00:00.000Z")
        let segments = try #require(json["segments"] as? [[[String: Any]]])
        #expect(segments.map(\.count) == [2, 2])
        #expect(segments.joined().allSatisfy {
            Set($0.keys) == ["lat", "lon", "at"] && $0["lat"] is Double && $0["lon"] is Double && $0["at"] is String
        })
        #expect(String(decoding: data, as: UTF8.self).contains("\"tz\":\"America/Los_Angeles\""))
        #expect(try JSONDecoder().decode(RouteExport.self, from: data) == route && (try route.json()) == data)
    }
    @Test func textKeepsEveryMillisecond() {
        for ms in [t0.ms, t0.ms + 1, t0.ms + 123, t0.ms + 999, 1_700_000_000_289, 5, -1] {
            #expect(Instant(iso8601: Instant(ms: ms).iso8601) == Instant(ms: ms))
        }
        #expect(Instant(ms: t0.ms + 7).iso8601 == "2026-01-01T12:00:00.007Z")
    }
    @Test func refusesEveryBrokenRule() {
        let good = line(3)
        let cases: [(RouteError, RouteExport)] = [
            (.timeZone, export([good], tz: "GMT-0700")), (.timeZone, export([good], tz: "PST")),
            (.timeZone, export([good], tz: "Mars/Base")), (.window, export([good], end: t0)),
            (.tooLong, export([good], end: Instant(ms: t0.ms + 86_400_001))), (.noRoute, export([])),
            (.shortSegment, export([good, line(1, from: 10)])),
            (.tooManySegments, export((0..<129).map { line(2, from: Double($0) * 10) })),
            (.tooManyPoints, export([line(10_001)])), (.order, export([line(3), line(3, from: 2)])),
            (.order, export([[good[0], good[0]]])), (.order, export([good], end: t0.adding(seconds: 1))),
            (.order, export([line(3, from: -1)])),
        ] + [(90.1, 0.0), (0, -180.1), (.nan, 0), (0, .infinity)].map {
            (.coordinate, export([[good[0], RoutePoint(lat: $0.0, lon: $0.1, at: t0.adding(seconds: 5))]]))
        }
        for (error, route) in cases { #expect(throws: error) { try route.json() } }
    }
    @Test func acceptsTheLimitsThemselves() throws {
        _ = try export([line(10_000)]).json(); _ = try export((0..<128).map { line(2, from: Double($0) * 10) }).json()
    }
}

@Suite("Cleaning") struct RouteBuilderTests {
    @Test func leavesOutRepeatedOutsideAndLonePointsAndCountsThem() throws {
        let route = try prepare([line(3, from: -1), line(3, from: 1), line(1, from: 50), line(3, from: 99)], end: t0.adding(seconds: 100))
        #expect(route.export.segments.map(\.count) == [2, 2, 2] && (route.read, route.dropped, route.kept) == (10, 4, 6))
    }
    @Test func thinsALongRouteEvenlyAndKeepsTheEnds() throws {
        let segments = [line(60_000), line(2, from: 60_010), line(20_000, from: 60_020)], route = try prepare(segments)
        #expect(route.kept <= RouteLimits.points && route.kept > RouteLimits.points - 4 && route.read == 80_002 && route.dropped == 0)
        for (before, after) in zip(segments, route.export.segments) {
            let gaps = zip(after, after.dropFirst()).map { $1.at.seconds(since: $0.at) }
            #expect(after.first == before.first && after.last == before.last && gaps.max()! - gaps.min()! <= 1)
        }
    }
    @Test func thinsManySmallSegmentsWithinTheLimit() throws {
        #expect(try prepare((0..<128).map { line($0 % 2 == 0 ? 2 : 200, from: Double($0) * 300) }).kept <= RouteLimits.points)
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
    func sec(_ segs: [[RoutePoint]]) -> [[Int]] { segs.map { $0.map { Int($0.at.seconds(since: t0)) } } }
    func mark(_ c: PauseMark.Cause, _ p: Bool, _ s: Int64) -> PauseMark { PauseMark(c, pauses: p, at: t0.adding(seconds: s)) }
    @Test func splitsAtPausesAndLeavesPausedPointsOut() {
        let res = WorkoutRoute.segments(routes: [line(10)], marks: [mark(.tapped, true, 3), mark(.tapped, false, 6)],
                                        end: t0.adding(seconds: 10))
        #expect(sec(res) == [[0, 1, 2, 3], [6, 7, 8, 9]])
    }
    @Test func aMotionResumeDoesNotEndATappedPause() {
        let marks = [mark(.motion, true, 2), mark(.tapped, true, 3), mark(.motion, false, 4), mark(.tapped, false, 7)]
        #expect(sec(WorkoutRoute.segments(routes: [line(10)], marks: marks, end: t0.adding(seconds: 10))) == [[0, 1, 2], [7, 8, 9]])
    }
    @Test func aPauseWithoutResumeLastsToTheEnd() {
        #expect(sec(WorkoutRoute.segments(routes: [line(10)], marks: [mark(.tapped, true, 5)],
                                          end: t0.adding(seconds: 20))) == [[0, 1, 2, 3, 4, 5]])
    }
    @Test func routeSamplesStaySeparateAndAnOverlapIsUsedOnce() throws {
        let route = try prepare(WorkoutRoute.segments(routes: [line(10), line(10), line(10, from: 5), []],
                                                      marks: [], end: t0.adding(seconds: 20)))
        #expect(sec(route.export.segments) == [Array(0...9), Array(10...14)] && route.dropped == 15)
    }
}

@Suite("Synthetic route") struct SyntheticRouteTests {
    @Test(arguments: Sport.allCases) func isValidFixedAndAtSea(_ sport: Sport) throws {
        let route = try SyntheticRoute.prepare(sport)
        #expect(try route.export.json() == SyntheticRoute.prepare(sport).export.json())
        #expect(route.export.segments.map(\.count) == [300, 300] && route.dropped == 0 && route.thinned == 0)
        #expect(route.export.segments.joined().allSatisfy { (0...1).contains($0.lat) && (0...1).contains($0.lon) } && route.metres > 5_000)
    }
    @Test func runAndRideHaveDifferentIds() throws {
        #expect(try SyntheticRoute.prepare(.run).export.id != SyntheticRoute.prepare(.ride).export.id)
    }
}

@Suite("Privacy") struct PrivacyTests {
    @Test func noSourceLogsOrUploads() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let banned = ["print(", "NSLog", "os_log", "Logger", "import OSLog", "URLSession", "import Network", "import MapKit",
                      "ShareLink", "http"]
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

@Suite("CraftRoutes Apple Accessibility") struct RouteAccessibilityTests {
    @Test("Apple HIG minimum touch target is at least 44 pt") func minimumTouchTargetIsAtLeast44pt() {
        #expect(RouteAccessibility.minimumTouchTarget >= 44)
    }
    @Test("VoiceOver summaries read naturally with singular and plural grammar") func voiceOverRouteSummaries() {
        for (actual, expected) in [
            (RouteAccessibility.activeRecordingSummary(sportName: "run", paused: false, pointCount: 1, statusText: "Started 8:00 AM"),
             "Recording run, 1 point. Started 8:00 AM"),
            (RouteAccessibility.activeRecordingSummary(sportName: "ride", paused: true, pointCount: 42, statusText: "Started 8:00 AM"),
             "Paused ride, 42 points. Started 8:00 AM"),
            (RouteAccessibility.savedRecordingSummary(sportTitle: "Run", dateText: "Dec 12, 8:00 AM", pointCount: 120, ended: true),
             "Run, Dec 12, 8:00 AM, 120 points"),
            (RouteAccessibility.savedRecordingSummary(sportTitle: "Ride", dateText: "Dec 12, 8:00 AM", pointCount: 15, ended: false),
             "Ride, Dec 12, 8:00 AM, 15 points, interrupted"),
            (RouteAccessibility.healthWorkoutSummary(sportTitle: "Run", dateText: "Dec 12, 8:00 AM", durationText: "32 min",
                                                     sourceName: "Apple Watch"), "Run, Dec 12, 8:00 AM, 32 min, from Apple Watch"),
            (RouteAccessibility.routeSummaryText(distanceText: "5.2 km", keptPoints: 340, segmentCount: 1,
                                                 timeZoneId: "America/Los_Angeles"),
             "Distance 5.2 km, 340 points, 1 part, time zone America/Los_Angeles"),
        ] { #expect(actual == expected) }
    }
    @Test("All CraftRoutes App SwiftUI views enforce >= 44 pt touch targets, VoiceOver semantics, Dynamic Type, and Reduce Motion")
    func craftRoutesAppAccessibilityAudit() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let sub44 = try NSRegularExpression(pattern: #"minHeight:\s*(\d+)"#)
        let outside = try NSRegularExpression(pattern: #"Button\("[^"]*"[^)]*\)\s*\{[^}]*\}\s*\n?\s*\.frame\("#)
        var sources: [String: String] = [:]
        for rel in ["App/CraftRoutesApp.swift", "App/RecordSection.swift", "App/HealthSection.swift", "App/Export.swift"] {
            let src = try String(contentsOf: root.appending(path: rel), encoding: .utf8)
            sources[rel] = src; let ns = src as NSString; let range = NSRange(location: 0, length: ns.length)
            for m in sub44.matches(in: src, range: range) {
                #expect((Int(ns.substring(with: m.range(at: 1))) ?? 0) >= 44, "sub-44pt minHeight in \(rel)")
            }
            #expect(outside.matches(in: src, range: range).isEmpty, ".frame(...) outside Button label in \(rel)")
        }
        for (rel, req) in [
            ("App/RecordSection.swift", ["@Environment(\\.accessibilityReduceMotion)", "@Environment(\\.dynamicTypeSize)",
                                         "RouteAccessibility.activeRecordingSummary", "RouteAccessibility.savedRecordingSummary",
                                         ".contentShape(Rectangle())", ".accessibilityAddTraits(.isButton)"]),
            ("App/HealthSection.swift", ["RouteAccessibility.healthWorkoutSummary",
                                         ".accessibilityAddTraits(.isHeader)", ".accessibilityAddTraits(.isButton)"]),
            ("App/Export.swift", ["@Environment(\\.dynamicTypeSize)", ".accessibilityHint("]),
        ] { for token in req { #expect(sources[rel]?.contains(token) == true, "Missing \(token) in \(rel)") } }
    }
}
