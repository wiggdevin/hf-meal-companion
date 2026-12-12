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
    /// `MAX_WORKOUTS_PER_PAYLOAD`.
    public static let maxWorkoutsPerPayload = 500
    /// `MAX_DELETED_PER_PAYLOAD`.
    public static let maxDeletedPerPayload = 5000
    /// `MAX_WORKOUT_KCAL`.
    public static let maxWorkoutKcal: Double = 10_000
    /// `MAX_INGEST_BYTES`.
    public static let maxIngestBytes = 2 * 1024 * 1024
    /// Conservative per-batch byte budget (1.5 MiB) strictly below `maxIngestBytes`.
    public static let safeIngestBatchBytes = 1_536 * 1024
    /// The ingest route allows 30 requests per token per hour.
    public static let requestsPerHour = 30
}

/// How the health payload is posted.
public enum HealthIngestMode: String, Sendable, Codable, CaseIterable {
    /// Legacy server: the v1 body, sent with an `apple_health_shortcut` source token.
    case v1Compatible = "v1"
    /// Native HealthKit v2 body (`apple_healthkit`: basal energy, workouts, typed deletions).
    case v2
}

/// `POST /api/health/ingest` answer (`lib/health/contract.ts` `HealthIngestResponse`).
public struct HealthIngestResult: Sendable, Hashable, Codable {
    public struct Rejected: Sendable, Hashable, Codable {
        public var index: Int
        public var reason: String?

        public init(index: Int, reason: String? = nil) {
            self.index = index
            self.reason = reason
        }
    }

    public struct WorkoutsSummary: Sendable, Hashable, Codable {
        public var written: Int
        public var skipped: Int

        public init(written: Int, skipped: Int) {
            self.written = written
            self.skipped = skipped
        }
    }

    public var eventId: String?
    public var status: String
    public var accepted: Int
    public var updated: Int
    public var skipped: Int
    public var rejected: [Rejected]
    /// v2 (HealthKit) only: workouts written and skipped (stale or deleted).
    public var workouts: WorkoutsSummary?
    /// v2 (HealthKit) only: vendor deletes applied.
    public var deleted: Int?

    private enum CodingKeys: String, CodingKey {
        case status, accepted, updated, skipped, rejected, workouts, deleted
        case eventId = "event_id"
    }

    public init(eventId: String? = nil, status: String = "applied", accepted: Int = 0, updated: Int = 0,
                skipped: Int = 0, rejected: [Rejected] = [], workouts: WorkoutsSummary? = nil, deleted: Int? = nil) {
        self.eventId = eventId
        self.status = status
        self.accepted = accepted
        self.updated = updated
        self.skipped = skipped
        self.rejected = rejected
        self.workouts = workouts
        self.deleted = deleted
    }

    public var hasRejections: Bool { !rejected.isEmpty }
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
        self.vendorSampleId = vendorSampleId.flatMap { $0.isEmpty ? nil : String($0.prefix(200)) }
        self.vendorUpdatedAt = vendorUpdatedAt.map(ISOInstant.string)
        self.deviceLabel = deviceLabel.flatMap { $0.isEmpty ? nil : String($0.prefix(120)) }
    }

    /// The server rejects a sample with a non-finite value, unparseable time, `end < start`, or empty vendor id.
    public var isValid: Bool {
        guard value.isFinite, let start = ISOInstant.date(startTime), let end = ISOInstant.date(endTime) else {
            return false
        }
        if let id = vendorSampleId, id.isEmpty { return false }
        return end >= start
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
        self.activeKcal = activeKcal.flatMap { $0.isFinite && $0 >= 0 && $0 <= HealthContract.maxWorkoutKcal ? $0 : nil }
        self.distanceM = distanceM.flatMap { $0.isFinite && $0 >= 0 ? $0 : nil }
        self.vendorUpdatedAt = vendorUpdatedAt.map(ISOInstant.string)
    }

    /// Non-empty vendor id and positive duration, as `workoutIngestSchema` requires.
    public var isValid: Bool {
        guard !vendorWorkoutId.isEmpty,
              let start = ISOInstant.date(startTime), let end = ISOInstant.date(endTime) else { return false }
        return end > start
    }
}

/// A vendor deletion in the v2 payload (`deletedHealthRecordSchema` in `lib/health/contract.ts`):
/// `{ kind: "sample" | "workout", vendor_id: string }`.
public struct DeletedHealthRecord: Sendable, Hashable, Codable, Comparable {
    public enum Kind: String, Sendable, Hashable, Codable, CaseIterable, Comparable {
        case sample
        case workout

        public static func < (lhs: Kind, rhs: Kind) -> Bool {
            lhs.rawValue < rhs.rawValue
        }
    }

    public var kind: Kind
    public var vendorId: String

    private enum CodingKeys: String, CodingKey {
        case kind
        case vendorId = "vendor_id"
    }

    public init(kind: Kind, vendorId: String) {
        self.kind = kind
        self.vendorId = String(vendorId.prefix(200))
    }

    public var isValid: Bool { !vendorId.isEmpty }

    public static func < (lhs: DeletedHealthRecord, rhs: DeletedHealthRecord) -> Bool {
        if lhs.kind != rhs.kind { return lhs.kind < rhs.kind }
        return lhs.vendorId < rhs.vendorId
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
    /// Typed HealthKit deletions (`{ kind: "sample" | "workout", vendor_id }`) since the last anchor.
    public var deleted: [DeletedHealthRecord]

    private enum CodingKeys: String, CodingKey {
        case version, tz, samples, workouts, deleted
        case sourceKind = "source_kind"
        case sentAt = "sent_at"
    }

    public init(sentAt: Date, timeZone: TimeZone, samples: [HealthIngestSample],
                workouts: [HealthIngestWorkout] = [], deleted: [DeletedHealthRecord] = [],
                sourceKind: HealthSourceKind = .appleHealthKit) {
        self.version = 2
        self.sourceKind = sourceKind
        self.sentAt = ISOInstant.string(sentAt)
        self.tz = timeZone.identifier
        self.samples = samples.filter(\.isValid)
        self.workouts = workouts.filter(\.isValid)
        self.deleted = Array(Set(deleted.filter(\.isValid))).sorted()
    }

    public var isEmpty: Bool { samples.isEmpty && workouts.isEmpty && deleted.isEmpty }
    public var recordCount: Int { samples.count + workouts.count + deleted.count }

    /// The v1 body for legacy servers: v1 sample types only; workouts and deletions dropped (v1
    /// has no field for them). `sourceKind` must match the token's source.
    public func v1Envelope(sourceKind: HealthSourceKind = .appleHealthShortcut) -> HealthIngestV1Payload {
        HealthIngestV1Payload(sourceKind: sourceKind, sentAt: sentAt, tz: tz,
                              samples: samples.filter { HealthSampleType.v1Ingest.contains($0.type) })
    }

    /// Splits into payloads respecting ALL backend caps simultaneously:
    /// `MAX_SAMPLES_PER_PAYLOAD` (5,000), `MAX_WORKOUTS_PER_PAYLOAD` (500),
    /// `MAX_DELETED_PER_PAYLOAD` (5,000), and `maxBytes` (default 1.5 MiB, strictly under 2 MiB).
    public func batches(maxSamples: Int = HealthContract.maxSamplesPerPayload,
                        maxWorkouts: Int = HealthContract.maxWorkoutsPerPayload,
                        maxDeleted: Int = HealthContract.maxDeletedPerPayload,
                        maxBytes: Int = HealthContract.safeIngestBatchBytes) -> [HealthIngestV2Payload] {
        precondition(maxSamples > 0 && maxWorkouts > 0 && maxDeleted > 0 && maxBytes > 0)
        guard !isEmpty else { return [] }

        var initialChunks: [HealthIngestV2Payload] = []
        var sampleIdx = 0
        var workoutIdx = 0
        var deletedIdx = 0

        while sampleIdx < samples.count || workoutIdx < workouts.count || deletedIdx < deleted.count {
            let sEnd = min(sampleIdx + maxSamples, samples.count)
            let wEnd = min(workoutIdx + maxWorkouts, workouts.count)
            let dEnd = min(deletedIdx + maxDeleted, deleted.count)
            var chunk = self
            chunk.samples = Array(samples[sampleIdx..<sEnd])
            chunk.workouts = Array(workouts[workoutIdx..<wEnd])
            chunk.deleted = Array(deleted[deletedIdx..<dEnd])
            initialChunks.append(chunk)
            sampleIdx = sEnd
            workoutIdx = wEnd
            deletedIdx = dEnd
        }

        return initialChunks.flatMap { Self.splitForBytes($0, maxBytes: maxBytes) }
    }

    /// Binary-splits a chunk until its JSON encoding fits within `maxBytes` (or down to 1 record).
    private static func splitForBytes(_ payload: HealthIngestV2Payload, maxBytes: Int) -> [HealthIngestV2Payload] {
        guard payload.recordCount > 1, let data = try? payload.encoded(), data.count > maxBytes else {
            return [payload]
        }
        enum Record { case sample(HealthIngestSample), workout(HealthIngestWorkout), deleted(DeletedHealthRecord) }
        let all = payload.samples.map(Record.sample)
            + payload.workouts.map(Record.workout)
            + payload.deleted.map(Record.deleted)
        let mid = all.count / 2
        func build(_ slice: ArraySlice<Record>) -> HealthIngestV2Payload {
            var part = payload
            part.samples = []
            part.workouts = []
            part.deleted = []
            for item in slice {
                switch item {
                case .sample(let s): part.samples.append(s)
                case .workout(let w): part.workouts.append(w)
                case .deleted(let d): part.deleted.append(d)
                }
            }
            return part
        }
        return splitForBytes(build(all[..<mid]), maxBytes: maxBytes)
            + splitForBytes(build(all[mid...]), maxBytes: maxBytes)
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

    /// Individual HealthKit sleep stage samples preserving each sample's original HealthKit UUID
    /// as `vendor_sample_id`. The backend's `lib/health/daily.ts` unions `apple_healthkit`
    /// `sleep_asleep` stages per session, and deleting a stage UUID matches the exact stored
    /// `vendor_sample_id` in `health_ingest_record_v2`.
    public static func stageSamples(_ segments: [SleepSegment],
                                    updatedAt: Date? = nil, deviceLabel: String? = nil) -> [HealthIngestSample] {
        segments.compactMap { segment in
            let minutes = segment.end.timeIntervalSince(segment.start) / 60
            guard minutes > 0, minutes.isFinite else { return nil }
            let type: HealthSampleType
            if segment.stage.isAsleep {
                type = .sleepAsleep
            } else if segment.stage == .inBed {
                type = .sleepInBed
            } else {
                return nil
            }
            let rounded = (minutes * 10).rounded() / 10
            guard rounded > 0 else { return nil }
            return HealthIngestSample(
                type: type,
                value: rounded,
                start: segment.start,
                end: segment.end,
                vendorSampleId: segment.id,
                vendorUpdatedAt: updatedAt,
                deviceLabel: deviceLabel
            )
        }
    }

    /// One `sleep_asleep` and (when recorded) one `sleep_in_bed` sample per night, keyed by the wake
    /// date in `timeZone`. Retained for local summary calculations and legacy v1 uploads.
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
