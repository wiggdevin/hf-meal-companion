import Foundation
import MealCore
import MealPersistence
public enum HealthBridgeError: Error, LocalizedError, Sendable, Hashable, CustomStringConvertible {
    case unavailable, notAuthorized, healthKit(String)
    public var description: String {
        switch self {
        case .unavailable: "Apple Health is not available on this device."
        case .notAuthorized: "JADOS does not have access to Apple Health. Allow access in the Health app and try again."
        case .healthKit: "Apple Health couldn't be read right now. Check Health permissions in Settings and try again." }
    }
    public var errorDescription: String? { description }
}
public struct NutritionEntry: Sendable, Hashable, Codable {
    public var date: Date, kcal: Double?, proteinG: Double?, carbsG: Double?, fatG: Double?, waterMl: Double?
    public init(date: Date, kcal: Double? = nil, proteinG: Double? = nil, carbsG: Double? = nil,
                fatG: Double? = nil, waterMl: Double? = nil) {
        self.date = date; self.kcal = kcal; self.proteinG = proteinG
        self.carbsG = carbsG; self.fatG = fatG; self.waterMl = waterMl }
    public var isEmpty: Bool { [kcal, proteinG, carbsG, fatG, waterMl].allSatisfy { $0.map { !$0.isFinite || $0 <= 0 } ?? true } }
}
public struct HealthTypeChanges: Sendable, Hashable {
    public var key: HealthAnchorKey, samples: [HealthIngestSample], workouts: [HealthIngestWorkout]
    public var deleted: [DeletedHealthRecord], newAnchor: Data?, hasMore: Bool
    public init(key: HealthAnchorKey, samples: [HealthIngestSample] = [], workouts: [HealthIngestWorkout] = [],
                deleted: [DeletedHealthRecord] = [], newAnchor: Data? = nil, hasMore: Bool = false) {
        self.key = key; self.samples = samples; self.workouts = workouts
        self.deleted = deleted; self.newAnchor = newAnchor; self.hasMore = hasMore }
    public var isEmpty: Bool { samples.isEmpty && workouts.isEmpty && deleted.isEmpty }
}
public struct HealthChangeSet: Sendable, Hashable {
    public var changes: [HealthTypeChanges], sentAt: Date, timeZone: TimeZone
    public init(changes: [HealthTypeChanges], sentAt: Date = Date(), timeZone: TimeZone = .current) {
        (self.changes, self.sentAt, self.timeZone) = (changes, sentAt, timeZone)
    }
    public var payload: HealthIngestV2Payload {
        HealthIngestV2Payload(sentAt: sentAt, timeZone: timeZone, samples: changes.flatMap(\.samples),
                              workouts: changes.flatMap(\.workouts), deleted: changes.flatMap(\.deleted))
    }
    public var anchors: [String: Data] {
        Dictionary(changes.compactMap { c in c.newAnchor.map { (c.key.rawValue, $0) } }, uniquingKeysWith: { $1 })
    }
    public var hasMore: Bool { changes.contains(where: \.hasMore) }
}
public enum HealthAnchorKey: String, Sendable, CaseIterable {
    case activeEnergy = "active_energy", basalEnergy = "basal_energy", stepCount = "step_count"
    case bodyMass = "body_mass", restingHeartRate = "resting_heart_rate", hrvSdnn = "hrv_sdnn"
    case sleep = "sleep_analysis", workouts = "workouts"
    /// Hourly totals replace the three raw feeds on the live provider.
    case hourlySteps = "hourly_step_count", hourlyActiveEnergy = "hourly_active_energy", hourlyBasalEnergy = "hourly_basal_energy"
    public var isV2Only: Bool { self == .basalEnergy || self == .hourlyBasalEnergy || self == .workouts }
}
public protocol HealthDataProvider: Sendable {
    var isAvailable: Bool { get }
    func requestAuthorization() async throws
    /// Hourly steps and energy, today first. Uploaded before `changes` is read, so nothing there can hold it back.
    func totals(since anchors: [String: Data], timeZone: TimeZone, now: Date) async throws -> HealthChangeSet
    func changes(since anchors: [String: Data], timeZone: TimeZone, now: Date) async throws -> HealthChangeSet
    func write(_ entry: NutritionEntry) async throws
    func recentWorkouts(days: Int) async throws -> [WorkoutRecord]
    func lastNightSleep(timeZone: TimeZone, now: Date) async throws -> SleepSummary?
    func hasRequestedAuthorization() async -> Bool
    func startObserving(_ onChange: @escaping @Sendable () async -> Void) async throws }
public extension HealthDataProvider {
    func totals(since anchors: [String: Data], timeZone: TimeZone, now: Date) async throws -> HealthChangeSet {
        HealthChangeSet(changes: [], sentAt: now, timeZone: timeZone) }
}
public struct UnavailableHealthProvider: HealthDataProvider {
    public init() {}
    public var isAvailable: Bool { false }
    public func requestAuthorization() async throws { throw HealthBridgeError.unavailable }
    public func hasRequestedAuthorization() async -> Bool { false }
    public func changes(since anchors: [String: Data], timeZone: TimeZone, now: Date) async throws -> HealthChangeSet {
        throw HealthBridgeError.unavailable }
    public func write(_ entry: NutritionEntry) async throws { throw HealthBridgeError.unavailable }
    public func recentWorkouts(days: Int) async throws -> [WorkoutRecord] { [] }
    public func lastNightSleep(timeZone: TimeZone, now: Date) async throws -> SleepSummary? { nil }
    public func startObserving(_ onChange: @escaping @Sendable () async -> Void) async throws {}
}
public struct FixtureHealthProvider: HealthDataProvider {
    public var samples: [HealthIngestSample], workouts: [HealthIngestWorkout]
    public var sleepSegments: [SleepSegment], deleted: [DeletedHealthRecord]
    public init(samples: [HealthIngestSample] = [], workouts: [HealthIngestWorkout] = [],
                sleepSegments: [SleepSegment] = [], deleted: [DeletedHealthRecord] = []) {
        (self.samples, self.workouts, self.sleepSegments, self.deleted) = (samples, workouts, sleepSegments, deleted)
    }
    public var isAvailable: Bool { true }
    public func requestAuthorization() async throws {}
    public func hasRequestedAuthorization() async -> Bool { true }
    public func write(_ entry: NutritionEntry) async throws {}
    public func startObserving(_ onChange: @escaping @Sendable () async -> Void) async throws {}
    public func changes(since anchors: [String: Data], timeZone: TimeZone, now: Date) async throws -> HealthChangeSet {
        let marker = Data("fixture-1".utf8)
        let map: [HealthSampleType: HealthAnchorKey] = [
            .activeEnergy: .activeEnergy, .basalEnergy: .basalEnergy, .stepCount: .stepCount,
            .bodyMass: .bodyMass, .restingHeartRate: .restingHeartRate, .hrvSdnn: .hrvSdnn,]
        var list = [HealthAnchorKey.activeEnergy, .basalEnergy, .stepCount, .bodyMass, .restingHeartRate, .hrvSdnn].map { k in
            HealthTypeChanges(
                key: k, samples: anchors[k.rawValue] == nil ? samples.filter { map[$0.type] == k } : [],
                deleted: (!anchors.isEmpty && k == .activeEnergy) ? deleted.filter { $0.kind == .sample } : [], newAnchor: marker)
        }
        list.append(.init(key: .sleep, samples: anchors["sleep_analysis"] == nil
            ? SleepIntervalMerger.stageSamples(sleepSegments) : [], newAnchor: marker))
        list.append(.init(key: .workouts, workouts: anchors["workouts"] == nil ? workouts : [],
                          deleted: anchors.isEmpty ? [] : deleted.filter { $0.kind == .workout }, newAnchor: marker))
        return HealthChangeSet(changes: list, sentAt: now, timeZone: timeZone)
    }
    public func recentWorkouts(days: Int) async throws -> [WorkoutRecord] {
        workouts.compactMap { w in
            guard let s = ISOInstant.date(w.startTime), let e = ISOInstant.date(w.endTime) else { return nil }
            return WorkoutRecord(id: w.vendorWorkoutId, modality: w.modality, start: s, end: e,
                                 activeKcal: w.activeKcal, distanceM: w.distanceM, source: "fixture")
        }
    }
    public func lastNightSleep(timeZone: TimeZone, now: Date) async throws -> SleepSummary? {
        let today = CalendarDay(now, in: timeZone)
        let asleep = SleepIntervalMerger.asleepIntervals(sleepSegments).filter { CalendarDay($0.end, in: timeZone) == today }
        guard !asleep.isEmpty else { return nil }
        let inBed = SleepIntervalMerger.inBedIntervals(sleepSegments).filter { CalendarDay($0.end, in: timeZone) == today }
        return SleepSummary(wakeDate: today, asleepMinutes: asleep.reduce(0) { $0 + $1.minutes },
                            inBedMinutes: inBed.isEmpty ? nil : inBed.reduce(0) { $0 + $1.minutes },
                            restingHeartRate: nil, hrvSdnn: nil, readiness: nil)
    }
}
public struct HealthSyncReport: Sendable, Hashable {
    public var samples: Int, workouts: Int, deleted: Int, rejected: Int, uploaded: Bool
    public init(samples: Int, workouts: Int, deleted: Int, rejected: Int = 0, uploaded: Bool) {
        (self.samples, self.workouts, self.deleted, self.rejected, self.uploaded) = (samples, workouts, deleted, rejected, uploaded)
    }
}
public actor HealthSyncCoordinator {
    private let provider: any HealthDataProvider, store: LocalStore, mode: HealthIngestMode
    private let upload: @Sendable (HealthIngestV2Payload) async throws -> HealthIngestResult
    private var running = false
    public init(provider: any HealthDataProvider, store: LocalStore, mode: HealthIngestMode = .v2,
                upload: @escaping @Sendable (HealthIngestV2Payload) async throws -> HealthIngestResult) {
        (self.provider, self.store, self.mode, self.upload) = (provider, store, mode, upload)
    }
    public func sync(timeZone: TimeZone = .current, now: Date = Date()) async throws -> HealthSyncReport {
        guard provider.isAvailable else { throw HealthBridgeError.unavailable }
        guard !running else { return .init(samples: 0, workouts: 0, deleted: 0, rejected: 0, uploaded: false) }
        running = true; defer { running = false }
        var report = HealthSyncReport(samples: 0, workouts: 0, deleted: 0, uploaded: false)
        var unread: (any Error)?
        var totals: HealthChangeSet?
        do { totals = try await provider.totals(since: await anchors(), timeZone: timeZone, now: now) } catch { unread = error }
        if let totals { _ = try await send(totals.changes, timeZone: timeZone, now: now, into: &report) }
        for _ in 0..<64 {
            let set = try await provider.changes(since: await anchors(), timeZone: timeZone, now: now)
            let advanced = try await send(set.changes, timeZone: timeZone, now: now, into: &report)
            if !set.hasMore || !advanced { break }
        }
        if let unread { throw unread }
        return report
    }
    private func anchors() async -> [String: Data] {
        var out: [String: Data] = [:]
        for k in HealthAnchorKey.allCases { if let d = await store.anchor(for: k.rawValue, mode: mode) { out[k.rawValue] = d } }
        return out
    }
    /// Uploads each feed and saves its anchor only when nothing in it was refused. True when an anchor moved.
    private func send(_ changes: [HealthTypeChanges], timeZone: TimeZone, now: Date,
                      into report: inout HealthSyncReport) async throws -> Bool {
        var advanced = false
        for c in changes where !(mode == .v1Compatible && c.key.isV2Only) {
            let payload = mode == .v1Compatible
                ? HealthIngestV2Payload(sentAt: now, timeZone: timeZone,
                                        samples: c.samples.filter { HealthSampleType.v1Ingest.contains($0.type) })
                : HealthIngestV2Payload(sentAt: now, timeZone: timeZone,
                                        samples: c.samples, workouts: c.workouts, deleted: c.deleted)
            var rejected = false
            for b in payload.batches() {
                let res = try await upload(b); report.uploaded = true; report.rejected += res.rejected.count
                if res.hasRejections { rejected = true }
                let rep = res.accepted + res.updated
                report.samples += (rep > 0 || res.skipped > 0) ? rep : (res.hasRejections ? 0 : b.samples.count)
                report.workouts += res.workouts?.written ?? (res.hasRejections ? 0 : b.workouts.count)
                report.deleted += res.deleted ?? (res.hasRejections ? 0 : b.deleted.count)
            }
            if !rejected, let next = c.newAnchor {
                let previous = await store.anchor(for: c.key.rawValue, mode: mode)
                try await store.setAnchor(next, for: c.key.rawValue, mode: mode)
                if next != previous { advanced = true }
            }
        }
        return advanced
    }
}
public enum HealthProviders {
    public static func platformDefault() -> any HealthDataProvider {
        #if canImport(HealthKit) && (os(iOS) || os(watchOS))
        return LiveHealthKitProvider.isHealthDataAvailable ? LiveHealthKitProvider() : UnavailableHealthProvider()
        #else
        return UnavailableHealthProvider()
        #endif
    }
}
