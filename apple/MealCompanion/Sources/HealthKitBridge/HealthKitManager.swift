import Foundation
import MealCore
import MealPersistence

// The HealthKit seam. Views and the sync coordinator talk to `HealthDataProvider`; the live
// `HKHealthStore` provider exists only on iPhone and Watch (HealthKitLive.swift). On the Mac the
// app gets `UnavailableHealthProvider` and degrades to manual entry; tests use the fixture.

public enum HealthBridgeError: Error, Sendable, Hashable, CustomStringConvertible {
    case unavailable
    case notAuthorized
    case healthKit(String)

    public var description: String {
        switch self {
        case .unavailable: "Apple Health is not available on this device."
        case .notAuthorized: "Meal Companion does not have access to Apple Health."
        case .healthKit(let detail): "Apple Health error: \(detail)"
        }
    }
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

/// New data since the stored anchors, plus the anchors to save once the upload succeeds.
public struct HealthChangeSet: Sendable, Hashable {
    public var payload: HealthIngestV2Payload
    public var anchors: [String: Data]

    public init(payload: HealthIngestV2Payload, anchors: [String: Data]) {
        self.payload = payload
        self.anchors = anchors
    }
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
    public var deleted: [String]

    public init(samples: [HealthIngestSample] = [], workouts: [HealthIngestWorkout] = [],
                sleepSegments: [SleepSegment] = [], deleted: [String] = []) {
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
        let typeKey: [HealthSampleType: HealthAnchorKey] = [
            .activeEnergy: .activeEnergy, .basalEnergy: .basalEnergy, .stepCount: .stepCount, .bodyMass: .bodyMass,
            .restingHeartRate: .restingHeartRate, .hrvSdnn: .hrvSdnn,
        ]
        var out = samples.filter { typeKey[$0.type].map(fresh) ?? false }
        if fresh(.sleep) { out += SleepIntervalMerger.nightlySamples(sleepSegments, timeZone: timeZone) }
        let payload = HealthIngestV2Payload(sentAt: now, timeZone: timeZone, samples: out,
                                            workouts: fresh(.workouts) ? workouts : [],
                                            deleted: anchors.isEmpty ? [] : deleted)
        let marker = Data("fixture-1".utf8)
        return HealthChangeSet(payload: payload,
                               anchors: Dictionary(uniqueKeysWithValues: HealthAnchorKey.allCases.map { ($0.rawValue, marker) }))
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
    public var uploaded: Bool
}

/// Reads new HealthKit data and posts it. Anchors are saved only after the server accepted the
/// upload, so a failed post re-sends the same data next time (the server deduplicates by vendor id).
public actor HealthSyncCoordinator {
    private let provider: any HealthDataProvider
    private let store: LocalStore
    private let upload: @Sendable (HealthIngestV2Payload) async throws -> Void
    private var running = false

    public init(provider: any HealthDataProvider, store: LocalStore,
                upload: @escaping @Sendable (HealthIngestV2Payload) async throws -> Void) {
        self.provider = provider
        self.store = store
        self.upload = upload
    }

    public func sync(timeZone: TimeZone = .current, now: Date = Date()) async throws -> HealthSyncReport {
        guard provider.isAvailable else { throw HealthBridgeError.unavailable }
        guard !running else { return HealthSyncReport(samples: 0, workouts: 0, deleted: 0, uploaded: false) }
        running = true
        defer { running = false }
        var anchors: [String: Data] = [:]
        for key in HealthAnchorKey.allCases {
            if let data = await store.anchor(for: key.rawValue) { anchors[key.rawValue] = data }
        }
        let changes = try await provider.changes(since: anchors, timeZone: timeZone, now: now)
        let payload = changes.payload
        if !payload.isEmpty { try await upload(payload) }
        for (key, data) in changes.anchors { try await store.setAnchor(data, for: key) }
        return HealthSyncReport(samples: payload.samples.count, workouts: payload.workouts.count,
                                deleted: payload.deleted.count, uploaded: !payload.isEmpty)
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
