import Foundation

// The health ingest wire contract, mirrored from `lib/health/contract.ts`.
//
// v1 (`healthIngestBodySchema`) is what `POST /api/health/ingest` accepts on main today:
//   { source_kind, sent_at, tz, samples[] } with INGEST_SAMPLE_TYPES and INGEST_UNITS.
// v2 is the native HealthKit superset planned for Lane 4 (Astra plan §3/§4): the same keys plus
//   version: 2, source_kind "apple_healthkit", basal_energy samples, workouts[] and deleted[].
// `HealthIngestV2Payload.v1Envelope(sourceKind:)` downgrades a v2 payload to the exact v1 shape, so the
// app can post to today's server with an `apple_health_shortcut` token until v2 ships.

public enum HealthContract {
    /// `REPLAY_WINDOW_MS`: `sent_at` must be within ten minutes of the server clock.
    public static let replayWindow: TimeInterval = 600
    /// `MAX_SAMPLES_PER_PAYLOAD`.
    public static let maxSamplesPerPayload = 5000
    /// `MAX_INGEST_BYTES`.
    public static let maxIngestBytes = 2 * 1024 * 1024
    /// The ingest route allows 30 requests per token per hour.
    public static let requestsPerHour = 30
}

/// `health_sources.kind`. `apple_healthkit` exists only once the v2 migration lands.
public enum HealthSourceKind: String, Sendable, Codable, CaseIterable {
    case appleHealthKit = "apple_healthkit"
    case appleHealthShortcut = "apple_health_shortcut"
    case healthAutoExport = "health_auto_export"
}

/// `SAMPLE_TYPES` minus `readiness_score` (Oura only, never from a phone).
public enum HealthSampleType: String, Sendable, Codable, CaseIterable {
    case bodyMass = "body_mass"
    case stepCount = "step_count"
    case activeEnergy = "active_energy"
    case basalEnergy = "basal_energy"
    case sleepAsleep = "sleep_asleep"
    case sleepInBed = "sleep_in_bed"
    case restingHeartRate = "resting_heart_rate"
    case hrvSdnn = "hrv_sdnn"

    /// `INGEST_SAMPLE_TYPES`: what the v1 route takes from a phone (no basal energy).
    public static let v1Ingest: [HealthSampleType] = [
        .bodyMass, .stepCount, .activeEnergy, .sleepAsleep, .sleepInBed, .restingHeartRate, .hrvSdnn,
    ]

    /// The unit each type is sent in.
    public var unit: HealthUnit {
        switch self {
        case .bodyMass: .kg
        case .stepCount: .count
        case .activeEnergy, .basalEnergy: .kcal
        case .sleepAsleep, .sleepInBed: .min
        case .restingHeartRate: .bpm
        case .hrvSdnn: .ms
        }
    }
}

/// `INGEST_UNITS`.
public enum HealthUnit: String, Sendable, Codable, CaseIterable {
    case kg, lb, count, kcal, min, bpm, ms
}

/// `healthIngestSampleSchema`.
public struct HealthIngestSample: Sendable, Hashable, Codable {
    public var type: HealthSampleType
    public var value: Double
    public var unit: HealthUnit
    public var startTime: String
    public var endTime: String
    public var vendorSampleId: String?
    public var vendorUpdatedAt: String?
    public var deviceLabel: String?

    private enum CodingKeys: String, CodingKey {
        case type, value, unit
        case startTime = "start_time"
        case endTime = "end_time"
        case vendorSampleId = "vendor_sample_id"
        case vendorUpdatedAt = "vendor_updated_at"
        case deviceLabel = "device_label"
    }

    public init(type: HealthSampleType, value: Double, start: Date, end: Date, vendorSampleId: String?,
                vendorUpdatedAt: Date? = nil, deviceLabel: String? = nil) {
        self.type = type
        self.value = value
        self.unit = type.unit
        self.startTime = ISOInstant.string(start)
        self.endTime = ISOInstant.string(end)
        self.vendorSampleId = vendorSampleId.map { String($0.prefix(200)) }
        self.vendorUpdatedAt = vendorUpdatedAt.map(ISOInstant.string)
        self.deviceLabel = deviceLabel.flatMap { $0.isEmpty ? nil : String($0.prefix(120)) }
    }

    /// The server rejects a sample with a non-finite value or an unparseable time.
    public var isValid: Bool {
        value.isFinite && ISOInstant.date(startTime) != nil && ISOInstant.date(endTime) != nil
    }
}

/// One workout in the v2 payload (`health_workouts`).
public struct HealthIngestWorkout: Sendable, Hashable, Codable {
    public var vendorWorkoutId: String
    public var modality: WorkoutModality
    public var startTime: String
    public var endTime: String
    public var activeKcal: Double?
    public var distanceM: Double?
    public var vendorUpdatedAt: String?

    private enum CodingKeys: String, CodingKey {
        case modality
        case vendorWorkoutId = "vendor_workout_id"
        case startTime = "start_time"
        case endTime = "end_time"
        case activeKcal = "active_kcal"
        case distanceM = "distance_m"
        case vendorUpdatedAt = "vendor_updated_at"
    }

    public init(vendorWorkoutId: String, modality: WorkoutModality, start: Date, end: Date,
                activeKcal: Double?, distanceM: Double?, vendorUpdatedAt: Date? = nil) {
        self.vendorWorkoutId = String(vendorWorkoutId.prefix(200))
        self.modality = modality
        self.startTime = ISOInstant.string(start)
        self.endTime = ISOInstant.string(end)
        self.activeKcal = activeKcal.flatMap { $0.isFinite && $0 >= 0 ? $0 : nil }
        self.distanceM = distanceM.flatMap { $0.isFinite && $0 >= 0 ? $0 : nil }
        self.vendorUpdatedAt = vendorUpdatedAt.map(ISOInstant.string)
    }

    /// Positive duration, as the planned `health_workouts` check requires.
    public var isValid: Bool {
        guard let start = ISOInstant.date(startTime), let end = ISOInstant.date(endTime) else { return false }
        return end > start
    }
}

/// The exact v1 body `healthIngestBodySchema` accepts today.
public struct HealthIngestV1Payload: Sendable, Hashable, Codable {
    public var sourceKind: HealthSourceKind
    public var sentAt: String
    public var tz: String
    public var samples: [HealthIngestSample]

    private enum CodingKeys: String, CodingKey {
        case tz, samples
        case sourceKind = "source_kind"
        case sentAt = "sent_at"
    }
}

/// The native HealthKit ingest body (v2): an additive superset of v1.
public struct HealthIngestV2Payload: Sendable, Hashable, Codable {
    public var version: Int
    public var sourceKind: HealthSourceKind
    public var sentAt: String
    public var tz: String
    public var samples: [HealthIngestSample]
    public var workouts: [HealthIngestWorkout]
    /// HealthKit UUIDs of samples and workouts deleted since the last anchor.
    public var deleted: [String]

    private enum CodingKeys: String, CodingKey {
        case version, tz, samples, workouts, deleted
        case sourceKind = "source_kind"
        case sentAt = "sent_at"
    }

    public init(sentAt: Date, timeZone: TimeZone, samples: [HealthIngestSample],
                workouts: [HealthIngestWorkout] = [], deleted: [String] = [],
                sourceKind: HealthSourceKind = .appleHealthKit) {
        self.version = 2
        self.sourceKind = sourceKind
        self.sentAt = ISOInstant.string(sentAt)
        self.tz = timeZone.identifier
        self.samples = samples.filter(\.isValid)
        self.workouts = workouts.filter(\.isValid)
        self.deleted = Array(Set(deleted)).sorted()
    }

    public var isEmpty: Bool { samples.isEmpty && workouts.isEmpty && deleted.isEmpty }
    public var recordCount: Int { samples.count + workouts.count + deleted.count }

    /// The v1 body for today's server: v1 sample types only; workouts and deletions dropped (v1
    /// has no field for them). `sourceKind` must match the token's source.
    public func v1Envelope(sourceKind: HealthSourceKind = .appleHealthShortcut) -> HealthIngestV1Payload {
        HealthIngestV1Payload(sourceKind: sourceKind, sentAt: sentAt, tz: tz,
                              samples: samples.filter { HealthSampleType.v1Ingest.contains($0.type) })
    }

    /// Splits into payloads of at most `limit` records each (samples, then workouts, then deletions),
    /// so no body passes `MAX_SAMPLES_PER_PAYLOAD`.
    public func batches(limit: Int = HealthContract.maxSamplesPerPayload) -> [HealthIngestV2Payload] {
        precondition(limit > 0)
        guard recordCount > limit else { return [self] }
        enum Record { case sample(HealthIngestSample), workout(HealthIngestWorkout), deleted(String) }
        let records = samples.map(Record.sample) + workouts.map(Record.workout) + deleted.map(Record.deleted)
        return stride(from: 0, to: records.count, by: limit).map { start in
            var batch = self
            batch.samples = []
            batch.workouts = []
            batch.deleted = []
            for record in records[start..<min(start + limit, records.count)] {
                switch record {
                case .sample(let s): batch.samples.append(s)
                case .workout(let w): batch.workouts.append(w)
                case .deleted(let d): batch.deleted.append(d)
                }
            }
            return batch
        }
    }

    public func encoded() throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return try encoder.encode(self)
    }
}

// MARK: - Sleep stages

/// `HKCategoryValueSleepAnalysis`, platform-free.
public enum SleepStage: String, Sendable, Codable, CaseIterable {
    case inBed, asleepUnspecified, awake, core, deep, rem

    public var isAsleep: Bool {
        switch self {
        case .asleepUnspecified, .core, .deep, .rem: true
        case .inBed, .awake: false
        }
    }
}

/// One HealthKit sleep-analysis sample.
public struct SleepSegment: Sendable, Hashable, Codable {
    public var id: String
    public var start: Date
    public var end: Date
    public var stage: SleepStage

    public init(id: String, start: Date, end: Date, stage: SleepStage) {
        self.id = id
        self.start = start
        self.end = end
        self.stage = stage
    }
}

public struct MergedInterval: Sendable, Hashable {
    public var start: Date
    public var end: Date
    public var minutes: Double { end.timeIntervalSince(start) / 60 }
}

/// Sleep stages arrive as many small, adjacent or overlapping samples (Core, Deep, REM, and on some
/// sources an "asleep" sample covering the same span). The server keeps one sleep sample per day, so
/// sending the stages one by one would count only the longest (Astra plan: two adjacent 60-minute
/// samples roll up to 60 minutes). This unions them per night first.
public enum SleepIntervalMerger {
    /// Unions intervals that overlap or touch (gap ≤ `tolerance` seconds).
    public static func union(_ intervals: [(Date, Date)], tolerance: TimeInterval = 0) -> [MergedInterval] {
        let sorted = intervals.filter { $0.1 > $0.0 }.sorted { $0.0 < $1.0 }
        var merged: [MergedInterval] = []
        for (start, end) in sorted {
            if let last = merged.last, start.timeIntervalSince(last.end) <= tolerance {
                merged[merged.count - 1].end = max(last.end, end)
            } else {
                merged.append(MergedInterval(start: start, end: end))
            }
        }
        return merged
    }

    /// Removes `cut` spans from `intervals`.
    public static func subtract(_ cut: [MergedInterval], from intervals: [MergedInterval]) -> [MergedInterval] {
        var result = intervals
        for hole in cut {
            result = result.flatMap { piece -> [MergedInterval] in
                guard hole.start < piece.end, hole.end > piece.start else { return [piece] }
                var parts: [MergedInterval] = []
                if hole.start > piece.start { parts.append(MergedInterval(start: piece.start, end: hole.start)) }
                if hole.end < piece.end { parts.append(MergedInterval(start: hole.end, end: piece.end)) }
                return parts
            }
        }
        return result
    }

    /// Asleep time: every asleep stage unioned, minus awake spans. In-bed time is separate.
    public static func asleepIntervals(_ segments: [SleepSegment], tolerance: TimeInterval = 0) -> [MergedInterval] {
        let asleep = union(segments.filter { $0.stage.isAsleep }.map { ($0.start, $0.end) }, tolerance: tolerance)
        let awake = union(segments.filter { $0.stage == .awake }.map { ($0.start, $0.end) })
        return subtract(awake, from: asleep)
    }

    public static func inBedIntervals(_ segments: [SleepSegment], tolerance: TimeInterval = 0) -> [MergedInterval] {
        union(segments.filter { $0.stage == .inBed }.map { ($0.start, $0.end) }, tolerance: tolerance)
    }

    /// One `sleep_asleep` and (when recorded) one `sleep_in_bed` sample per night, keyed by the wake
    /// date in `timeZone`. The vendor id is per night and type, so a resend corrects the night instead
    /// of adding another row.
    public static func nightlySamples(_ segments: [SleepSegment], timeZone: TimeZone,
                                      updatedAt: Date? = nil, deviceLabel: String? = nil) -> [HealthIngestSample] {
        func perNight(_ intervals: [MergedInterval], type: HealthSampleType) -> [HealthIngestSample] {
            let nights = Dictionary(grouping: intervals) { CalendarDay($0.end, in: timeZone) }
            return nights.keys.sorted().compactMap { night in
                let spans = nights[night]!
                let minutes = spans.reduce(0) { $0 + $1.minutes }
                guard minutes > 0 else { return nil }
                return HealthIngestSample(type: type, value: (minutes * 10).rounded() / 10,
                                          start: spans.map(\.start).min()!, end: spans.map(\.end).max()!,
                                          vendorSampleId: "hk:\(type.rawValue):\(night)",
                                          vendorUpdatedAt: updatedAt, deviceLabel: deviceLabel)
            }
        }
        return perNight(asleepIntervals(segments), type: .sleepAsleep)
            + perNight(inBedIntervals(segments), type: .sleepInBed)
    }
}

// MARK: - Workout modality

extension WorkoutModality {
    private static let strengthNames: Set<String> = [
        "traditionalStrengthTraining", "functionalStrengthTraining", "coreTraining", "barre", "climbing",
    ]
    private static let enduranceNames: Set<String> = [
        "running", "cycling", "swimming", "walking", "hiking", "rowing", "elliptical", "stairClimbing",
        "stairs", "stepTraining", "crossCountrySkiing", "downhillSkiing", "snowboarding", "skatingSports",
        "paddleSports", "surfingSports", "mixedCardio", "handCycling", "wheelchairRunPace",
        "wheelchairWalkPace", "swimBikeRun", "cardioDance", "socialDance", "dance", "trackAndField",
    ]
    private static let hiitNames: Set<String> = [
        "highIntensityIntervalTraining", "crossTraining", "jumpRope", "kickboxing", "boxing", "martialArts",
        "wrestling", "fitnessGaming",
    ]
    private static let recoveryNames: Set<String> = [
        "yoga", "pilates", "flexibility", "mindAndBody", "cooldown", "preparationAndRecovery", "taiChi",
    ]

    /// Maps an `HKWorkoutActivityType` case name to the backend class. Unknown types are `other`;
    /// a class explains fuelling context and never proves a calorie need on its own.
    public static func classify(activityName: String) -> WorkoutModality {
        if strengthNames.contains(activityName) { return .strength }
        if enduranceNames.contains(activityName) { return .endurance }
        if hiitNames.contains(activityName) { return .hiit }
        if recoveryNames.contains(activityName) { return .recovery }
        return .other
    }
}
