import Foundation
import Testing
@testable import RouteCore

@MainActor final class FakeLocation: LocationSource {
    var access = LocationAccess.precise
    var onEvent: ((LocationEvent) -> Void)?
    var running = false
    var asked: [String] = []

    func askForAccess() { asked.append("access") }
    func askForPrecision() { asked.append("precision") }
    func start() { running = true }
    func stop() { running = false }
}

@MainActor final class Bench {
    let location = FakeLocation()
    let folder = FileManager.default.temporaryDirectory.appending(path: "CraftRoutesTests-\(UUID().uuidString)")
    var clock = t0
    var made = 0
    lazy var recorder = make()

    isolated deinit { try? FileManager.default.removeItem(at: folder) }

    func make() -> RecordingController {
        RecordingController(
            store: try? TrackStore(folder: folder),
            makeSource: { self.made += 1; return self.location }, now: { self.clock }, timeZone: { "Europe/Paris" })
    }

    /// The clock moves one second, then a point taken at that moment arrives.
    func walk(_ count: Int) {
        for _ in 0..<count {
            clock = clock.adding(seconds: 1)
            fix(at: clock)
        }
    }

    func fix(at: Instant, accuracy: Double = 5, lat: Double = 0.01) {
        location.onEvent?(.fixes([Fix(lat: lat, lon: 0.01, accuracy: accuracy, at: at)]))
    }
}

@MainActor @Suite("Recorder") struct RecordingTests {
    let bench = Bench()
    var recorder: RecordingController { bench.recorder }

    @Test func touchesLocationOnlyAfterStart() {
        _ = recorder
        #expect(bench.made == 0)
        recorder.start(.run)
        #expect(bench.made == 1 && bench.location.running && recorder.active?.phase == .recording)
    }

    @Test(arguments: [(LocationAccess.denied, RecordingController.Notice.denied), (.restricted, .restricted)])
    func refusedAccessRecordsNothing(_ access: LocationAccess, _ notice: RecordingController.Notice) throws {
        bench.location.access = .notAsked
        recorder.start(.run)
        bench.location.onEvent?(.accessChanged)
        #expect(recorder.isWaiting && bench.location.asked == ["access"])
        bench.location.access = access
        bench.location.onEvent?(.accessChanged)
        #expect(recorder.notice == notice && recorder.active == nil && !recorder.isWaiting && !bench.location.running)
        #expect(try TrackStore(folder: bench.folder).all().isEmpty)
    }

    @Test func approximateAccessAsksOnceThenExplains() {
        bench.location.access = .approximate
        recorder.start(.ride)
        #expect(bench.location.asked == ["precision"] && recorder.isWaiting)
        bench.location.onEvent?(.precisionAnswered)
        #expect(recorder.notice == .approximate && recorder.active == nil && !bench.location.running)

        recorder.start(.ride)
        bench.location.access = .precise
        bench.location.onEvent?(.accessChanged)
        bench.location.onEvent?(.precisionAnswered)
        #expect(recorder.active?.sport == .ride && recorder.notice == nil)
    }

    @Test func cancelledRequestDoesNotStartLater() {
        bench.location.access = .notAsked
        recorder.start(.run)
        recorder.cancelWaiting()
        bench.location.access = .precise
        bench.location.onEvent?(.accessChanged)
        #expect(recorder.active == nil && !bench.location.running)
    }

    @Test func pauseAndResumeMakeSeparateSegments() throws {
        recorder.start(.run)
        bench.walk(3)
        recorder.pause()
        #expect(!bench.location.running)
        bench.walk(5)
        recorder.resume()
        #expect(bench.location.running)
        bench.walk(4)
        recorder.end()
        #expect(!bench.location.running && recorder.active == nil)
        let track = try #require(recorder.saved.first)
        let route = try track.prepare()
        #expect(route.export.segments.map(\.count) == [3, 4])
        #expect(route.export.id == track.id && route.export.source == .recorder && route.export.tz == "Europe/Paris")
        #expect(route.export.start == t0 && route.export.end == bench.clock)
        #expect(try route.export.json() == #require(try TrackStore(folder: bench.folder).all().first).prepare().export.json())
    }

    @Test func refusesStaleVagueRepeatedAndImpossibleFixes() {
        bench.clock = t0.adding(seconds: 100)
        recorder.start(.run)
        bench.fix(at: t0.adding(seconds: 99)) // cached before the start
        bench.walk(2)
        bench.fix(at: bench.clock) // repeated
        bench.clock = bench.clock.adding(seconds: 30)
        bench.fix(at: bench.clock.adding(seconds: -16)) // late
        bench.fix(at: bench.clock.adding(seconds: 3)) // from the future
        bench.fix(at: bench.clock, accuracy: -1)
        bench.fix(at: bench.clock, accuracy: 51)
        bench.fix(at: bench.clock, lat: .nan)
        #expect(recorder.active?.pointCount == 2 && recorder.refused == 7)
        recorder.pause()
        bench.clock = bench.clock.adding(seconds: 5)
        recorder.resume()
        bench.fix(at: bench.clock.adding(seconds: -1)) // cached during the pause
        #expect(recorder.active?.pointCount == 2 && recorder.refused == 8)
    }

    @Test func discardStopsAndDeletesTheFile() throws {
        recorder.start(.run)
        bench.walk(3)
        recorder.discard()
        #expect(!bench.location.running && recorder.active == nil && recorder.saved.isEmpty)
        #expect(try TrackStore(folder: bench.folder).all().isEmpty)
    }

    @Test func lostAccessAndLocationErrorsStopAndKeepThePoints() throws {
        recorder.start(.run)
        bench.walk(3)
        bench.location.access = .denied
        bench.location.onEvent?(.accessChanged)
        #expect(!bench.location.running && recorder.notice == .accessLost && recorder.saved.first?.pointCount == 3)

        bench.location.access = .precise
        recorder.start(.ride)
        bench.walk(2)
        bench.location.onEvent?(.failed)
        #expect(!bench.location.running && recorder.notice == .locationFailed && recorder.saved.first?.pointCount == 2)
        #expect(try TrackStore(folder: bench.folder).all().count == 2)
    }

    @Test func accessIsCheckedAgainOnResume() {
        recorder.start(.run)
        bench.walk(2)
        recorder.pause()
        bench.location.access = .denied
        bench.location.onEvent?(.accessChanged)
        #expect(recorder.active?.phase == .paused)
        recorder.resume()
        #expect(recorder.notice == .denied && recorder.active?.phase == .paused && !bench.location.running)
    }

    @Test func stopsAtTwentyFourHours() throws {
        recorder.start(.ride)
        bench.walk(3)
        bench.clock = t0.adding(seconds: 90_000)
        recorder.checkDeadline()
        #expect(recorder.active == nil && recorder.notice == .dayLimit && !bench.location.running)
        let route = try #require(recorder.saved.first).prepare()
        #expect(route.export.end == t0.adding(seconds: 86_400))
    }

    @Test func noMoreThan128Segments() throws {
        recorder.start(.run)
        for _ in 0..<127 {
            bench.walk(2)
            recorder.pause()
            recorder.resume()
        }
        bench.walk(2)
        recorder.pause()
        recorder.resume()
        #expect(recorder.notice == .tooManySegments && recorder.active?.phase == .paused && !bench.location.running)
        recorder.end()
        #expect(try #require(recorder.saved.first).prepare().export.segments.count == 128)
    }

    @Test func aSegmentWithOnePointIsNotExported() throws {
        recorder.start(.run)
        bench.walk(1)
        recorder.pause()
        recorder.resume()
        bench.walk(2)
        recorder.end()
        #expect(try #require(recorder.saved.first).prepare().export.segments.map(\.count) == [2])
    }

    @Test func aClockSetBackKeepsTheOrder() throws {
        recorder.start(.run)
        bench.walk(3)
        bench.clock = t0.adding(seconds: -60)
        recorder.pause()
        recorder.resume()
        bench.walk(3)
        recorder.end()
        #expect(try #require(recorder.saved.first).prepare().export.segments.map(\.count) == [3])
    }

    @Test func aCrashKeepsWhatWasSaved() throws {
        recorder.start(.run)
        bench.walk(4)
        let file = try #require(try FileManager.default.contentsOfDirectory(at: bench.folder, includingPropertiesForKeys: nil).first)
        let handle = try FileHandle(forWritingTo: file)
        try handle.seekToEnd()
        try handle.write(contentsOf: Data(#"{"point":{"_0":{"lat":0.0"#.utf8))
        try handle.close()

        let after = bench.make()
        let track = try #require(after.saved.first)
        #expect(after.active == nil && track.phase == .recording && track.pointCount == 4)
        #expect(try track.prepare().export.end == bench.clock)
        after.delete(track.id)
        #expect(after.saved.isEmpty)
        #expect(try TrackStore(folder: bench.folder).all().isEmpty)
    }

    @Test func noStorageMeansNoRecording() {
        let recorder = RecordingController(store: nil, makeSource: { self.bench.location })
        recorder.start(.run)
        #expect(recorder.active == nil && recorder.notice == .storageFailed && !bench.location.running)
    }

    @Test func recordingsAreNotInBackups() throws {
        _ = recorder
        #expect(try bench.folder.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
    }
}
