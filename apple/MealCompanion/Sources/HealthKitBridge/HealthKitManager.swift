import Foundation
import MealCore
import MealPersistence

// The HealthKit seam. Views and the sync coordinator talk to `HealthDataProvider`; the live
// `HKHealthStore` provider exists only on iPhone and Watch (HealthKitLive.swift). On the Mac the
// app gets `UnavailableHealthProvider` and degrades to manual entry; tests use the fixture.

public enum HealthBridgeError: Error, LocalizedError, Sendable, Hashable, CustomStringConvertible {
    case unavailable
    case notAuthorized
    case healthKit(String)

    public var description: String {
        switch self {
        case .unavailable:
            "Apple Health is not available on this device."
        case .notAuthorized:
            "JADOS does not have access to Apple Health. Allow access in the Health app and try again."
        case .healthKit:
            "Apple Health couldn't be read right now. Check Health permissions in Settings and try again."
        }
    }

    public var errorDescription: String? { description }
}

/// What the app writes back to Apple Health when a meal or water is logged.
public struct NutritionEntry: Sendable, Hashable, Codable {
    public var date: Date
    public var kcal: Double?
    public var proteinG: Double?
    public var carbsG: Double?
    public var fatG: Double?
    public var waterMl: Double?

    public init(date: Date, kcal: Double? = nil, proteinG: Double? = nil, carbsG: Double? = nil, fatG: Double? = nil,
                waterMl: Double? = nil) {
        self.date = date
        self.kcal = kcal
        self.proteinG = proteinG
        self.carbsG = carbsG
        self.fatG = fatG
        self.waterMl = waterMl
    }

    /// Only finite, non-negative values are written.
    public var isEmpty: Bool {
        [kcal, proteinG, carbsG, fatG, waterMl].allSatisfy { v in v.map { !$0.isFinite || $0 <= 0 } ?? true }
    }
}

/// Changes read from one HealthKit anchored query, paired with that query's next anchor.
public struct HealthTypeChanges: Sendable, Hashable {
    public var key: HealthAnchorKey
    public var samples: [HealthIngestSample]
    public var workouts: [HealthIngestWorkout]
    public var deleted: [DeletedHealthRecord]
    public var newAnchor: Data?
    /// True when the query hit its page limit and more records remain after `newAnchor`.
    public var hasMore: Bool

    public init(key: HealthAnchorKey, samples: [HealthIngestSample] = [], workouts: [HealthIngestWorkout] = [],
                deleted: [DeletedHealthRecord] = [], newAnchor: Data? = nil, hasMore: Bool = false) {
        self.key = key
        self.samples = samples
        self.workouts = workouts
        self.deleted = deleted
        self.newAnchor = newAnchor
        self.hasMore = hasMore
    }

    public var isEmpty: Bool { samples.isEmpty && workouts.isEmpty && deleted.isEmpty }
}

/// New data since the stored anchors, grouped per HealthKit type so each type's anchor advances
/// only after the server confirms acceptance of that type's batches.
public struct HealthChangeSet: Sendable, Hashable {
    public var changes: [HealthTypeChanges]
    public var sentAt: Date
    public var timeZone: TimeZone

    public init(changes: [HealthTypeChanges], sentAt: Date = Date(), timeZone: TimeZone = .current) {
        self.changes = changes
        self.sentAt = sentAt
        self.timeZone = timeZone
    }

    public var payload: HealthIngestV2Payload {
        HealthIngestV2Payload(
            sentAt: sentAt,
            timeZone: timeZone,
            samples: changes.flatMap(\.samples),
            workouts: changes.flatMap(\.workouts),
            deleted: changes.flatMap(\.deleted)
        )
    }

    public var anchors: [String: Data] {
        var out: [String: Data] = [:]
        for item in changes {
            if let anchor = item.newAnchor { out[item.key.rawValue] = anchor }
        }
        return out
    }

    public var hasMore: Bool { changes.contains(where: \.hasMore) }
}

/// The anchor keys, one per HealthKit type the app reads.
public enum HealthAnchorKey: String, Sendable, CaseIterable {
    case activeEnergy = "active_energy"
    case basalEnergy = "basal_energy"
    case stepCount = "step_count"
    case bodyMass = "body_mass"
    case restingHeartRate = "resting_heart_rate"
    case hrvSdnn = "hrv_sdnn"
    case sleep = "sleep_analysis"
    case workouts = "workouts"

    /// Types that only exist in HealthKit v2 ingest (`basal_energy` and `workouts`).
    public var isV2Only: Bool {
        self == .basalEnergy || self == .workouts
    }
}

public protocol HealthDataProvider: Sendable {
    var isAvailable: Bool { get }
    func requestAuthorization() async throws
    func changes(since anchors: [String: Data], timeZone: TimeZone, now: Date) async throws -> HealthChangeSet
    func write(_ entry: NutritionEntry) async throws
    func recentWorkouts(days: Int) async throws -> [WorkoutRecord]
    func lastNightSleep(timeZone: TimeZone, now: Date) async throws -> SleepSummary?
    /// True once the person has answered the Health access sheet (observers only work after that).
    func hasRequestedAuthorization() async -> Bool
    /// Calls `onChange` when HealthKit reports new data (background delivery on iPhone). HealthKit
    /// is told the update is handled only after `onChange` returns, so the upload can finish.
    func startObserving(_ onChange: @escaping @Sendable () async -> Void) async throws
}

/// The Mac (and any device without Health data): every read and write fails gracefully.
public struct UnavailableHealthProvider: HealthDataProvider {
    public init() {}
    public var isAvailable: Bool { false }
    public func requestAuthorization() async throws { throw HealthBridgeError.unavailable }
    public func hasRequestedAuthorization() async -> Bool { false }
    public func changes(since anchors: [String: Data], timeZone: TimeZone, now: Date) async throws -> HealthChangeSet {
        throw HealthBridgeError.unavailable
    }
    public func write(_ entry: NutritionEntry) async throws { throw HealthBridgeError.unavailable }
    public func recentWorkouts(days: Int) async throws -> [WorkoutRecord] { [] }
    public func lastNightSleep(timeZone: TimeZone, now: Date) async throws -> SleepSummary? { nil }
    public func startObserving(_ onChange: @escaping @Sendable () async -> Void) async throws {}
}

/// Canned data for tests, previews and `--selftest`. Anchors are a counter: data is returned only
/// for a type whose anchor is missing, as a real anchored query returns only new data.
public struct FixtureHealthProvider: HealthDataProvider {
    public var samples: [HealthIngestSample]
    public var workouts: [HealthIngestWorkout]
    public var sleepSegments: [SleepSegment]
    public var deleted: [DeletedHealthRecord]

    public init(samples: [HealthIngestSample] = [], workouts: [HealthIngestWorkout] = [],
                sleepSegments: [SleepSegment] = [], deleted: [DeletedHealthRecord] = []) {
        self.samples = samples
        self.workouts = workouts
        self.sleepSegments = sleepSegments
        self.deleted = deleted
    }

    public var isAvailable: Bool { true }
    public func requestAuthorization() async throws {}
    public func hasRequestedAuthorization() async -> Bool { true }

    public func changes(since anchors: [String: Data], timeZone: TimeZone, now: Date) async throws -> HealthChangeSet {
        let fresh = { (key: HealthAnchorKey) in anchors[key.rawValue] == nil }
        let marker = Data("fixture-1".utf8)
        let typeKey: [HealthSampleType: HealthAnchorKey] = [
            .activeEnergy: .activeEnergy, .basalEnergy: .basalEnergy, .stepCount: .stepCount, .bodyMass: .bodyMass,
            .restingHeartRate: .restingHeartRate, .hrvSdnn: .hrvSdnn,
        ]
        var list: [HealthTypeChanges] = []
        let quantityKeys: [HealthAnchorKey] = [.activeEnergy, .basalEnergy, .stepCount, .bodyMass, .restingHeartRate, .hrvSdnn]
        for key in quantityKeys {
            let matching = fresh(key) ? samples.filter { typeKey[$0.type] == key } : []
            let del = (!anchors.isEmpty && key == .activeEnergy) ? deleted.filter { $0.kind == .sample } : []
            list.append(HealthTypeChanges(key: key, samples: matching, deleted: del, newAnchor: marker))
        }
        let sleepSamples = fresh(.sleep) ? SleepIntervalMerger.stageSamples(sleepSegments) : []
        list.append(HealthTypeChanges(key: .sleep, samples: sleepSamples, newAnchor: marker))
        let workoutItems = fresh(.workouts) ? workouts : []
        let workoutDeleted = anchors.isEmpty ? [] : deleted.filter { $0.kind == .workout }
        list.append(HealthTypeChanges(key: .workouts, workouts: workoutItems, deleted: workoutDeleted, newAnchor: marker))
        return HealthChangeSet(changes: list, sentAt: now, timeZone: timeZone)
    }

    public func write(_ entry: NutritionEntry) async throws {}

    public func recentWorkouts(days: Int) async throws -> [WorkoutRecord] {
        workouts.compactMap { w in
            guard let start = ISOInstant.date(w.startTime), let end = ISOInstant.date(w.endTime) else { return nil }
            return WorkoutRecord(id: w.vendorWorkoutId, modality: w.modality, start: start, end: end,
                                 activeKcal: w.activeKcal, distanceM: w.distanceM, source: "fixture")
        }
    }

    public func lastNightSleep(timeZone: TimeZone, now: Date) async throws -> SleepSummary? {
        let today = CalendarDay(now, in: timeZone)
        let asleep = SleepIntervalMerger.asleepIntervals(sleepSegments)
            .filter { CalendarDay($0.end, in: timeZone) == today }
        guard !asleep.isEmpty else { return nil }
        let inBed = SleepIntervalMerger.inBedIntervals(sleepSegments).filter { CalendarDay($0.end, in: timeZone) == today }
        return SleepSummary(wakeDate: today, asleepMinutes: asleep.reduce(0) { $0 + $1.minutes },
                            inBedMinutes: inBed.isEmpty ? nil : inBed.reduce(0) { $0 + $1.minutes },
                            restingHeartRate: nil, hrvSdnn: nil, readiness: nil)
    }

    public func startObserving(_ onChange: @escaping @Sendable () async -> Void) async throws {}
}

public struct HealthSyncReport: Sendable, Hashable {
    public var samples: Int
    public var workouts: Int
    public var deleted: Int
    public var rejected: Int
    public var uploaded: Bool

    public init(samples: Int, workouts: Int, deleted: Int, rejected: Int = 0, uploaded: Bool) {
        self.samples = samples
        self.workouts = workouts
        self.deleted = deleted
        self.rejected = rejected
        self.uploaded = uploaded
    }
}

/// Reads new HealthKit data and posts it per type, checkpointing each type's mode-namespaced
/// anchor only after the server confirms acceptance of its batches with zero rejections.
public actor HealthSyncCoordinator {
    private let provider: any HealthDataProvider
    private let store: LocalStore
    private let mode: HealthIngestMode
    private let upload: @Sendable (HealthIngestV2Payload) async throws -> HealthIngestResult
    private var running = false
    private static let maxPagesPerSync = 64

    public init(provider: any HealthDataProvider, store: LocalStore, mode: HealthIngestMode = .v2,
                upload: @escaping @Sendable (HealthIngestV2Payload) async throws -> HealthIngestResult) {
        self.provider = provider
        self.store = store
        self.mode = mode
        self.upload = upload
    }

    public func sync(timeZone: TimeZone = .current, now: Date = Date()) async throws -> HealthSyncReport {
        guard provider.isAvailable else { throw HealthBridgeError.unavailable }
        guard !running else { return HealthSyncReport(samples: 0, workouts: 0, deleted: 0, rejected: 0, uploaded: false) }
        running = true
        defer { running = false }

        var totalSamples = 0
        var totalWorkouts = 0
        var totalDeleted = 0
        var totalRejected = 0
        var uploadedAny = false

        for _ in 0..<Self.maxPagesPerSync {
            var anchors: [String: Data] = [:]
            for key in HealthAnchorKey.allCases {
                if let data = await store.anchor(for: key.rawValue, mode: mode) {
                    anchors[key.rawValue] = data
                }
            }

            let changeSet = try await provider.changes(since: anchors, timeZone: timeZone, now: now)
            var anyAnchorAdvanced = false

            for typeChange in changeSet.changes {
                if mode == .v1Compatible && typeChange.key.isV2Only {
                    // Never drop v2-only types while advancing anchors.
                    continue
                }

                let payload: HealthIngestV2Payload
                switch mode {
                case .v1Compatible:
                    let v1Samples = typeChange.samples.filter { HealthSampleType.v1Ingest.contains($0.type) }
                    payload = HealthIngestV2Payload(sentAt: now, timeZone: timeZone, samples: v1Samples)
                case .v2:
                    payload = HealthIngestV2Payload(
                        sentAt: now,
                        timeZone: timeZone,
                        samples: typeChange.samples,
                        workouts: typeChange.workouts,
                        deleted: typeChange.deleted
                    )
                }

                var typeHadRejections = false
                for batch in payload.batches() {
                    let result = try await upload(batch)
                    uploadedAny = true
                    totalRejected += result.rejected.count
                    if result.hasRejections {
                        typeHadRejections = true
                    }
                    let reportedSamples = result.accepted + result.updated
                    if reportedSamples > 0 || result.skipped > 0 {
                        totalSamples += reportedSamples
                    } else if !result.hasRejections {
                        totalSamples += batch.samples.count
                    }
                    if let w = result.workouts {
                        totalWorkouts += w.written
                    } else if !result.hasRejections {
                        totalWorkouts += batch.workouts.count
                    }
                    if let d = result.deleted {
                        totalDeleted += d
                    } else if !result.hasRejections {
                        totalDeleted += batch.deleted.count
                    }
                }

                // Only checkpoint this type's anchor when every batch succeeded with zero rejections.
                if !typeHadRejections, let newAnchor = typeChange.newAnchor {
                    try await store.setAnchor(newAnchor, for: typeChange.key.rawValue, mode: mode)
                    if newAnchor != anchors[typeChange.key.rawValue] {
                        anyAnchorAdvanced = true
                    }
                }
            }

            if !changeSet.hasMore || !anyAnchorAdvanced {
                break
            }
        }

        return HealthSyncReport(
            samples: totalSamples,
            workouts: totalWorkouts,
            deleted: totalDeleted,
            rejected: totalRejected,
            uploaded: uploadedAny
        )
    }
}

/// Picks the provider for this platform.
public enum HealthProviders {
    public static func platformDefault() -> any HealthDataProvider {
        #if canImport(HealthKit) && (os(iOS) || os(watchOS))
        return LiveHealthKitProvider.isHealthDataAvailable ? LiveHealthKitProvider() : UnavailableHealthProvider()
        #else
        return UnavailableHealthProvider()
        #endif
    }
}
