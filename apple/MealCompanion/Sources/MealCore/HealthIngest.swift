import Foundation

// Wire contract mirrored from `lib/health/contract.ts` (v1 shortcut envelope + v2 HealthKit superset).
public enum HealthContract {
    public static let replayWindow: TimeInterval = 600
    public static let maxSamplesPerPayload = 5000, maxWorkoutsPerPayload = 500, maxDeletedPerPayload = 5000
    public static let maxWorkoutKcal: Double = 10_000
    public static let maxIngestBytes = 2 * 1024 * 1024, safeIngestBatchBytes = 1_536 * 1024
    public static let requestsPerHour = 240
}

public enum HealthIngestMode: String, Sendable, Codable, CaseIterable { case v1Compatible = "v1", v2 }
public enum HealthUnit: String, Sendable, Codable, CaseIterable { case kg, lb, count, kcal, min, bpm, ms }
public enum HealthSourceKind: String, Sendable, Codable, CaseIterable {
    case appleHealthKit = "apple_healthkit", appleHealthShortcut = "apple_health_shortcut", healthAutoExport = "health_auto_export"
}
public struct HealthIngestResult: Sendable, Hashable, Codable {
    public struct Rejected: Sendable, Hashable, Codable {
        public var index: Int
        public var reason: String?
        public init(index: Int, reason: String? = nil) { (self.index, self.reason) = (index, reason) }
    }
    public struct WorkoutsSummary: Sendable, Hashable, Codable {
        public var written, skipped: Int
        public init(written: Int, skipped: Int) { (self.written, self.skipped) = (written, skipped) }
    }
    public var eventId: String?
    public var status: String
    public var accepted, updated, skipped: Int
    public var rejected: [Rejected]
    public var workouts: WorkoutsSummary?
    public var deleted: Int?
    private enum CodingKeys: String, CodingKey {
        case status, accepted, updated, skipped, rejected, workouts, deleted, eventId = "event_id"
    }
    public init(eventId: String? = nil, status: String = "applied", accepted: Int = 0, updated: Int = 0,
                skipped: Int = 0, rejected: [Rejected] = [], workouts: WorkoutsSummary? = nil, deleted: Int? = nil) {
        (self.eventId, self.status, self.accepted, self.updated) = (eventId, status, accepted, updated)
        (self.skipped, self.rejected, self.workouts, self.deleted) = (skipped, rejected, workouts, deleted)
    }
    public var hasRejections: Bool { !rejected.isEmpty }
}
public enum HealthSampleType: String, Sendable, Codable, CaseIterable {
    case bodyMass = "body_mass", stepCount = "step_count", activeEnergy = "active_energy", basalEnergy = "basal_energy"
    case sleepAsleep = "sleep_asleep", sleepInBed = "sleep_in_bed", restingHeartRate = "resting_heart_rate", hrvSdnn = "hrv_sdnn"
    public static let v1Ingest: [Self] = [.bodyMass, .stepCount, .activeEnergy, .sleepAsleep, .sleepInBed, .restingHeartRate, .hrvSdnn]
    public var unit: HealthUnit {
        switch self {
        case .bodyMass: .kg; case .stepCount: .count; case .activeEnergy, .basalEnergy: .kcal
        case .sleepAsleep, .sleepInBed: .min; case .restingHeartRate: .bpm; case .hrvSdnn: .ms
        }
    }
}
public struct HealthIngestSample: Sendable, Hashable, Codable {
    public var type: HealthSampleType
    public var value: Double
    public var unit: HealthUnit
    public var startTime, endTime: String
    public var vendorSampleId, vendorUpdatedAt, deviceLabel: String?
    private enum CodingKeys: String, CodingKey {
        case type, value, unit, startTime = "start_time", endTime = "end_time"
        case vendorSampleId = "vendor_sample_id", vendorUpdatedAt = "vendor_updated_at", deviceLabel = "device_label"
    }
    public init(type: HealthSampleType, value: Double, start: Date, end: Date, vendorSampleId: String?,
                vendorUpdatedAt: Date? = nil, deviceLabel: String? = nil) {
        (self.type, self.value, self.unit) = (type, value, type.unit)
        (self.startTime, self.endTime) = (ISOInstant.string(start), ISOInstant.string(end))
        self.vendorSampleId = vendorSampleId.flatMap { $0.isEmpty ? nil : String($0.prefix(200)) }
        self.vendorUpdatedAt = vendorUpdatedAt.map(ISOInstant.string)
        self.deviceLabel = deviceLabel.flatMap { $0.isEmpty ? nil : String($0.prefix(120)) }
    }
    public var isValid: Bool {
        guard value.isFinite, let s = ISOInstant.date(startTime), let e = ISOInstant.date(endTime),
              vendorSampleId?.isEmpty != true else { return false }
        return e >= s
    }
}
public struct HealthIngestWorkout: Sendable, Hashable, Codable {
    public var vendorWorkoutId, startTime, endTime: String
    public var modality: WorkoutModality
    public var activeKcal, distanceM: Double?
    public var vendorUpdatedAt: String?
    private enum CodingKeys: String, CodingKey {
        case modality, vendorWorkoutId = "vendor_workout_id", startTime = "start_time", endTime = "end_time"
        case activeKcal = "active_kcal", distanceM = "distance_m", vendorUpdatedAt = "vendor_updated_at"
    }
    public init(vendorWorkoutId: String, modality: WorkoutModality, start: Date, end: Date,
                activeKcal: Double?, distanceM: Double?, vendorUpdatedAt: Date? = nil) {
        (self.vendorWorkoutId, self.modality) = (String(vendorWorkoutId.prefix(200)), modality)
        (self.startTime, self.endTime) = (ISOInstant.string(start), ISOInstant.string(end))
        self.activeKcal = activeKcal.flatMap { $0.isFinite && (0...HealthContract.maxWorkoutKcal).contains($0) ? $0 : nil }
        self.distanceM = distanceM.flatMap { $0.isFinite && $0 >= 0 ? $0 : nil }
        self.vendorUpdatedAt = vendorUpdatedAt.map(ISOInstant.string)
    }
    public var isValid: Bool {
        guard !vendorWorkoutId.isEmpty, let s = ISOInstant.date(startTime), let e = ISOInstant.date(endTime) else { return false }
        return e > s
    }
}
public struct DeletedHealthRecord: Sendable, Hashable, Codable, Comparable {
    public enum Kind: String, Sendable, Hashable, Codable, CaseIterable, Comparable {
        case sample, workout
        public static func < (lhs: Kind, rhs: Kind) -> Bool { lhs.rawValue < rhs.rawValue }
    }
    public var kind: Kind
    public var vendorId: String
    private enum CodingKeys: String, CodingKey { case kind, vendorId = "vendor_id" }
    public init(kind: Kind, vendorId: String) { (self.kind, self.vendorId) = (kind, String(vendorId.prefix(200))) }
    public var isValid: Bool { !vendorId.isEmpty }
    public static func < (lhs: Self, rhs: Self) -> Bool { (lhs.kind, lhs.vendorId) < (rhs.kind, rhs.vendorId) }
}
public struct HealthIngestV1Payload: Sendable, Hashable, Codable {
    public var sourceKind: HealthSourceKind
    public var sentAt, tz: String
    public var samples: [HealthIngestSample]
    private enum CodingKeys: String, CodingKey { case tz, samples, sourceKind = "source_kind", sentAt = "sent_at" }
}
public struct HealthIngestV2Payload: Sendable, Hashable, Codable {
    public var version: Int
    public var sourceKind: HealthSourceKind
    public var sentAt, tz: String
    public var samples: [HealthIngestSample]
    public var workouts: [HealthIngestWorkout]
    public var deleted: [DeletedHealthRecord]
    private enum CodingKeys: String, CodingKey {
        case version, tz, samples, workouts, deleted, sourceKind = "source_kind", sentAt = "sent_at"
    }
    public init(sentAt: Date, timeZone: TimeZone, samples: [HealthIngestSample], workouts: [HealthIngestWorkout] = [],
                deleted: [DeletedHealthRecord] = [], sourceKind: HealthSourceKind = .appleHealthKit) {
        (self.version, self.sourceKind, self.sentAt, self.tz) = (2, sourceKind, ISOInstant.string(sentAt), timeZone.identifier)
        (self.samples, self.workouts) = (samples.filter(\.isValid), workouts.filter(\.isValid))
        self.deleted = Array(Set(deleted.filter(\.isValid))).sorted()
    }
    public var isEmpty: Bool { samples.isEmpty && workouts.isEmpty && deleted.isEmpty }
    public var recordCount: Int { samples.count + workouts.count + deleted.count }

    public func v1Envelope(sourceKind: HealthSourceKind = .appleHealthShortcut) -> HealthIngestV1Payload {
        HealthIngestV1Payload(sourceKind: sourceKind, sentAt: sentAt, tz: tz,
                              samples: samples.filter { HealthSampleType.v1Ingest.contains($0.type) })
    }
    public func batches(maxSamples: Int = HealthContract.maxSamplesPerPayload,
                        maxWorkouts: Int = HealthContract.maxWorkoutsPerPayload,
                        maxDeleted: Int = HealthContract.maxDeletedPerPayload,
                        maxBytes: Int = HealthContract.safeIngestBatchBytes) -> [Self] {
        precondition(maxSamples > 0 && maxWorkouts > 0 && maxDeleted > 0 && maxBytes > 0)
        guard !isEmpty else { return [] }
        var (chunks, si, wi, di): ([Self], Int, Int, Int) = ([], 0, 0, 0)
        while si < samples.count || wi < workouts.count || di < deleted.count {
            let (sEnd, wEnd) = (min(si + maxSamples, samples.count), min(wi + maxWorkouts, workouts.count))
            let dEnd = min(di + maxDeleted, deleted.count)
            var chunk = self
            (chunk.samples, chunk.workouts) = (Array(samples[si..<sEnd]), Array(workouts[wi..<wEnd]))
            chunk.deleted = Array(deleted[di..<dEnd])
            chunks.append(chunk)
            (si, wi, di) = (sEnd, wEnd, dEnd)
        }
        return chunks.flatMap { Self.splitForBytes($0, maxBytes: maxBytes) }
    }
    private static func splitForBytes(_ payload: Self, maxBytes: Int) -> [Self] {
        guard payload.recordCount > 1, let data = try? payload.encoded(), data.count > maxBytes else { return [payload] }
        enum Record { case s(HealthIngestSample), w(HealthIngestWorkout), d(DeletedHealthRecord) }
        let all = payload.samples.map(Record.s) + payload.workouts.map(Record.w) + payload.deleted.map(Record.d)
        func build(_ slice: ArraySlice<Record>) -> Self {
            var part = payload
            (part.samples, part.workouts, part.deleted) = ([], [], [])
            for item in slice {
                switch item {
                case .s(let v): part.samples.append(v)
                case .w(let v): part.workouts.append(v)
                case .d(let v): part.deleted.append(v)
                }
            }
            return part
        }
        let mid = all.count / 2
        return splitForBytes(build(all[..<mid]), maxBytes: maxBytes) + splitForBytes(build(all[mid...]), maxBytes: maxBytes)
    }
    public func encoded() throws -> Data { try CompactJSON.encoder().encode(self) }
}
public enum SleepStage: String, Sendable, Codable, CaseIterable {
    case inBed, asleepUnspecified, awake, core, deep, rem
    public var isAsleep: Bool { self != .inBed && self != .awake }
}
public struct SleepSegment: Sendable, Hashable, Codable {
    public var id: String
    public var start, end: Date
    public var stage: SleepStage
    public init(id: String, start: Date, end: Date, stage: SleepStage) {
        (self.id, self.start, self.end, self.stage) = (id, start, end, stage)
    }
}
public struct MergedInterval: Sendable, Hashable {
    public var start, end: Date
    public var minutes: Double { end.timeIntervalSince(start) / 60 }
}

/// Unions per-stage HealthKit sleep samples so overlapping sources do not double-count or truncate.
public enum SleepIntervalMerger {
    public static func union(_ intervals: [(Date, Date)], tolerance: TimeInterval = 0) -> [MergedInterval] {
        var merged: [MergedInterval] = []
        for (start, end) in intervals.filter({ $0.1 > $0.0 }).sorted(by: { $0.0 < $1.0 }) {
            if let last = merged.last, start.timeIntervalSince(last.end) <= tolerance {
                merged[merged.count - 1].end = max(last.end, end)
            } else { merged.append(MergedInterval(start: start, end: end)) }
        }
        return merged
    }
    public static func subtract(_ cut: [MergedInterval], from intervals: [MergedInterval]) -> [MergedInterval] {
        cut.reduce(intervals) { current, hole in
            current.flatMap { piece -> [MergedInterval] in
                guard hole.start < piece.end, hole.end > piece.start else { return [piece] }
                return (hole.start > piece.start ? [MergedInterval(start: piece.start, end: hole.start)] : [])
                    + (hole.end < piece.end ? [MergedInterval(start: hole.end, end: piece.end)] : [])
            }
        }
    }
    public static func asleepIntervals(_ segments: [SleepSegment], tolerance: TimeInterval = 0) -> [MergedInterval] {
        subtract(union(segments.filter { $0.stage == .awake }.map { ($0.start, $0.end) }),
                 from: union(segments.filter(\.stage.isAsleep).map { ($0.start, $0.end) }, tolerance: tolerance))
    }
    public static func inBedIntervals(_ segments: [SleepSegment], tolerance: TimeInterval = 0) -> [MergedInterval] {
        union(segments.filter { $0.stage == .inBed }.map { ($0.start, $0.end) }, tolerance: tolerance)
    }
    public static func stageSamples(_ segments: [SleepSegment], updatedAt: Date? = nil,
                                    deviceLabel: String? = nil) -> [HealthIngestSample] {
        segments.compactMap { seg in
            let rounded = (seg.end.timeIntervalSince(seg.start) / 60 * 10).rounded() / 10
            guard rounded > 0, rounded.isFinite, seg.stage.isAsleep || seg.stage == .inBed else { return nil }
            let type: HealthSampleType = seg.stage.isAsleep ? .sleepAsleep : .sleepInBed
            return HealthIngestSample(type: type, value: rounded, start: seg.start, end: seg.end,
                                      vendorSampleId: seg.id, vendorUpdatedAt: updatedAt, deviceLabel: deviceLabel)
        }
    }
    public static func nightlySamples(_ segments: [SleepSegment], timeZone: TimeZone, updatedAt: Date? = nil,
                                      deviceLabel: String? = nil) -> [HealthIngestSample] {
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
        return perNight(asleepIntervals(segments), type: .sleepAsleep) + perNight(inBedIntervals(segments), type: .sleepInBed)
    }
}
extension WorkoutModality {
    private static let activities: [(WorkoutModality, Set<String>)] = [
        (.strength, ["traditionalStrengthTraining", "functionalStrengthTraining", "coreTraining", "barre", "climbing"]),
        (.endurance, [
            "running", "cycling", "swimming", "walking", "hiking", "rowing", "elliptical", "stairClimbing",
            "stairs", "stepTraining", "crossCountrySkiing", "downhillSkiing", "snowboarding", "skatingSports",
            "paddleSports", "surfingSports", "mixedCardio", "handCycling", "wheelchairRunPace",
            "wheelchairWalkPace", "swimBikeRun", "cardioDance", "socialDance", "dance", "trackAndField",
        ]),
        (.hiit, ["highIntensityIntervalTraining", "crossTraining", "jumpRope", "kickboxing", "boxing",
                 "martialArts", "wrestling", "fitnessGaming"]),
        (.recovery, ["yoga", "pilates", "flexibility", "mindAndBody", "cooldown", "preparationAndRecovery", "taiChi"]),
    ]
    public static func classify(activityName: String) -> WorkoutModality {
        activities.first { $0.1.contains(activityName) }?.0 ?? .other
    }
}
