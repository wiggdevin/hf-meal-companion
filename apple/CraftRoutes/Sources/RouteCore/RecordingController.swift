import Foundation
import Observation

public enum LocationAccess: Sendable { case notAsked, denied, restricted, approximate, precise }

public enum LocationEvent: Sendable {
    case accessChanged
    /// The person answered the one-time request for precise location.
    case precisionAnswered
    case fixes([Fix])
    case failed
}

/// The phone's location service, as little of it as the recorder needs.
@MainActor public protocol LocationSource: AnyObject {
    var access: LocationAccess { get }
    var onEvent: ((LocationEvent) -> Void)? { get set }
    func askForAccess()
    func askForPrecision()
    /// Starts updates that go on with the screen locked, with the system's location indicator on.
    func start()
    func stop()
}

/// The recording in progress. Location runs only between `start` or `resume` and the next pause,
/// end, discard or error.
@MainActor @Observable public final class RecordingController {
    public enum Notice: Equatable, Sendable {
        case denied, restricted, approximate, accessLost, locationFailed, storageFailed, tooManySegments, dayLimit
    }
    private enum Wait { case start(Sport), resume }

    public private(set) var active: RecordedTrack?
    public private(set) var saved: [RecordedTrack] = []
    public private(set) var notice: Notice?
    /// Fixes refused in the current recording.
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

    /// `makeSource` runs at the first start, so opening the app touches no location API.
    public init(
        store: TrackStore?, makeSource: @escaping () -> any LocationSource,
        now: @escaping () -> Instant = { Instant(Date()) },
        timeZone: @escaping () -> String = { RecordingController.phoneTimeZone() }
    ) {
        self.store = store
        self.makeSource = makeSource
        self.now = now
        self.timeZone = timeZone
        do {
            saved = try store?.all() ?? []
            if store == nil { notice = .storageFailed }
        } catch {
            notice = .storageFailed
        }
    }

    public nonisolated static func phoneTimeZone() -> String {
        let name = TimeZone.current.identifier
        return RouteExport.isIANA(name) ? name : "Etc/UTC"
    }

    // MARK: Buttons

    public func start(_ sport: Sport) {
        guard active == nil, waiting == nil else { return }
        request(.start(sport))
    }

    public func pause() {
        guard active?.phase == .recording, let active else { return }
        source?.stop()
        write([.pause(at: active.moment(now()))])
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
        stop()
        remove(active.id)
        self.active = nil
    }

    public func delete(_ id: UUID) {
        guard remove(id) else { return }
        saved.removeAll { $0.id == id }
    }

    /// Gives up on a permission request that has not been answered.
    public func cancelWaiting() { waiting = nil }

    /// Ends a recording that reached 24 hours, also when no new point arrives to show it.
    public func checkDeadline() {
        if let active, now() >= active.deadline { end(.dayLimit) }
    }

    // MARK: Access

    private func request(_ wait: Wait) {
        notice = nil
        waiting = wait
        let source = source ?? makeSource()
        self.source = source
        source.onEvent = { [weak self] in self?.handle($0) }
        switch source.access {
        case .notAsked: source.askForAccess()
        case .approximate: source.askForPrecision()
        default: proceed()
        }
    }

    private func handle(_ event: LocationEvent) {
        switch event {
        case .accessChanged:
            if waiting != nil {
                switch source?.access {
                case .notAsked, nil: return
                // Also sent once when the source is made, while the precision request is still open.
                case .approximate: source?.askForPrecision()
                default: proceed()
                }
            } else if active?.phase == .recording, source?.access != .precise {
                end(.accessLost)
            }
        case .precisionAnswered: proceed()
        case let .fixes(fixes): add(fixes)
        case .failed:
            if active?.phase == .recording { end(.locationFailed) }
        }
    }

    private func proceed() {
        guard let wait = waiting, let source else { return }
        waiting = nil
        switch source.access {
        case .precise: break
        case .approximate: return notice = .approximate
        case .restricted: return notice = .restricted
        case .denied, .notAsked: return notice = .denied
        }
        switch wait {
        case let .start(sport): begin(sport)
        case .resume:
            guard let active else { return }
            if write([.resume(at: active.moment(now()))]) { source.start() }
        }
    }

    // MARK: Recording

    private func begin(_ sport: Sport) {
        let id = UUID()
        let first = TrackEvent.begin(id: id, sport: sport, at: now(), tz: timeZone())
        guard let store, let journal = try? store.create(first, id: id) else { return notice = .storageFailed }
        self.journal = journal
        active = RecordedTrack(first)
        refused = 0
        source?.start()
        watch = Task { [weak self] in
            while (try? await Task.sleep(for: .seconds(30))) != nil { self?.checkDeadline() }
        }
    }

    private func add(_ fixes: [Fix]) {
        guard var next = active, next.phase == .recording else { return }
        let time = now()
        var events: [TrackEvent] = []
        for fix in fixes {
            if let point = next.point(from: fix, now: time) {
                events.append(.point(point))
                next.apply(.point(point))
            } else {
                refused += 1
            }
        }
        if events.isEmpty || write(events) { checkDeadline() }
    }

    /// Saves first, then shows. A recording that cannot be saved stops, and keeps what was saved.
    @discardableResult private func write(_ events: [TrackEvent]) -> Bool {
        do {
            try journal?.append(events)
            events.forEach { active?.apply($0) }
            return true
        } catch {
            end(.storageFailed)
            return false
        }
    }

    private func end(_ reason: Notice?) {
        guard var track = active else { return }
        let last = TrackEvent.end(at: track.moment(now()))
        var result = reason
        do {
            try journal?.append([last])
            track.apply(last)
        } catch {
            result = .storageFailed
        }
        stop()
        active = nil
        saved.insert(track, at: 0)
        notice = result
    }

    private func stop() {
        source?.stop()
        watch?.cancel()
        watch = nil
        waiting = nil
        journal?.close()
        journal = nil
    }

    @discardableResult private func remove(_ id: UUID) -> Bool {
        do {
            try store?.delete(id)
            return true
        } catch {
            notice = .storageFailed
            return false
        }
    }
}
