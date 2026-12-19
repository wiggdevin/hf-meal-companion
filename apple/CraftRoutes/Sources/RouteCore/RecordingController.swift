import Foundation
import Observation
public enum LocationAccess: Sendable { case notAsked, denied, restricted, approximate, precise }
public enum LocationEvent: Sendable { case accessChanged, precisionAnswered, fixes([Fix]), failed }
@MainActor public protocol LocationSource: AnyObject {
    var access: LocationAccess { get }
    var onEvent: ((LocationEvent) -> Void)? { get set }
    func askForAccess()
    func askForPrecision()
    func start()
    func stop()
}
@MainActor @Observable public final class RecordingController {
    public enum Notice: Equatable, Sendable {
        case denied, restricted, approximate, accessLost, locationFailed, storageFailed, tooManySegments, dayLimit }
    private enum Wait { case start(Sport), resume }
    public private(set) var active: RecordedTrack?
    public private(set) var saved: [RecordedTrack] = []
    public private(set) var notice: Notice?
    public private(set) var refused = 0
    public var isWaiting: Bool { waiting != nil }
    private var waiting: Wait?
    private var journal: TrackJournal?
    private var watch: Task<Void, Never>?
    @ObservationIgnored private var source: (any LocationSource)?
    private let makeSource: () -> any LocationSource
    private let store: TrackStore?
    private let now: () -> Instant
    private let timeZone: () -> String
    public init(store: TrackStore?, makeSource: @escaping () -> any LocationSource,
                now: @escaping () -> Instant = { Instant(Date()) },
                timeZone: @escaping () -> String = { RecordingController.phoneTimeZone() }) {
        (self.store, self.makeSource, self.now, self.timeZone) = (store, makeSource, now, timeZone)
        do { saved = try store?.all() ?? []; if store == nil { notice = .storageFailed } }
        catch { notice = .storageFailed }
    }
    public nonisolated static func phoneTimeZone() -> String {
        let name = TimeZone.current.identifier
        return RouteExport.isIANA(name) ? name : "Etc/UTC" }
    public func start(_ sport: Sport) { if active == nil, waiting == nil { request(.start(sport)) } }
    public func pause() {
        guard active?.phase == .recording, let active else { return }
        source?.stop(); write([.pause(at: active.moment(now()))])
    }
    public func resume() {
        guard let active, active.phase == .paused, waiting == nil else { return }
        if now() >= active.deadline { return end(.dayLimit) }
        guard active.canResume else { return notice = .tooManySegments }
        request(.resume)
    }
    public func end() { end(nil) }
    public func discard() {
        guard let active else { return }
        stop(); remove(active.id); self.active = nil }
    public func delete(_ id: UUID) { if remove(id) { saved.removeAll { $0.id == id } } }
    public func cancelWaiting() { waiting = nil }
    public func checkDeadline() { if let active, now() >= active.deadline { end(.dayLimit) } }
    private func request(_ wait: Wait) {
        notice = nil; waiting = wait
        let s = source ?? makeSource(); source = s
        s.onEvent = { [weak self] in self?.handle($0) }
        switch s.access {
        case .notAsked: s.askForAccess()
        case .approximate: s.askForPrecision()
        default: proceed()
        }
    }
    private func handle(_ event: LocationEvent) {
        switch event {
        case .accessChanged:
            if waiting != nil {
                switch source?.access {
                case .notAsked, nil: return
                case .approximate: source?.askForPrecision()
                default: proceed()
                }
            } else if active?.phase == .recording, source?.access != .precise { end(.accessLost) }
        case .precisionAnswered: proceed()
        case let .fixes(fixes): add(fixes)
        case .failed: if active?.phase == .recording { end(.locationFailed) }
        }
    }
    private func proceed() {
        guard let wait = waiting, let source else { return }
        waiting = nil
        switch source.access {
        case .precise: break
        case .approximate: return notice = .approximate
        case .restricted: return notice = .restricted
        case .denied, .notAsked: return notice = .denied }
        switch wait {
        case let .start(sport): begin(sport)
        case .resume: if let active, write([.resume(at: active.moment(now()))]) { source.start() }
        }
    }
    private func begin(_ sport: Sport) {
        let id = UUID(), first = TrackEvent.begin(id: id, sport: sport, at: now(), tz: timeZone())
        guard let store, let j = try? store.create(first, id: id) else { return notice = .storageFailed }
        journal = j; active = RecordedTrack(first); refused = 0; source?.start()
        watch = Task { [weak self] in
            while (try? await Task.sleep(for: .seconds(30))) != nil { self?.checkDeadline() }
        }
    }
    private func add(_ fixes: [Fix]) {
        guard var next = active, next.phase == .recording else { return }
        let time = now(); var events: [TrackEvent] = []
        for fix in fixes {
            if let p = next.point(from: fix, now: time) { events.append(.point(p)); next.apply(.point(p)) }
            else { refused += 1 }
        }
        if events.isEmpty || write(events) { checkDeadline() }
    }
    @discardableResult private func write(_ events: [TrackEvent]) -> Bool {
        do { try journal?.append(events); events.forEach { active?.apply($0) }; return true }
        catch { end(.storageFailed); return false }
    }
    private func end(_ reason: Notice?) {
        guard var track = active else { return }
        let last = TrackEvent.end(at: track.moment(now())); var result = reason
        do { try journal?.append([last]); track.apply(last) } catch { result = .storageFailed }
        stop(); active = nil; saved.insert(track, at: 0); notice = result }
    private func stop() { source?.stop(); watch?.cancel(); watch = nil; waiting = nil; journal?.close(); journal = nil }
    @discardableResult private func remove(_ id: UUID) -> Bool {
        do { try store?.delete(id); return true } catch { notice = .storageFailed; return false }
    }
}
