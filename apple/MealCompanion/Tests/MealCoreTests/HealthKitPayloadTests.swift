import Foundation
import Testing
@testable import MealCore

/// The Swift payload must match the backend's zod contract in `lib/health/contract.ts`.
@Suite("HealthKit ingest payload")
struct HealthKitPayloadTests {
    /// Reads a `export const NAME = [...] as const` string array from the backend contract.
    static func contractArray(_ name: String) throws -> [String]? {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appending(path: "lib/health/contract.ts")
        guard let text = try? String(contentsOf: url, encoding: .utf8) else { return nil }
        guard let start = text.range(of: "export const \(name) = [") else { return nil }
        let tail = text[start.upperBound...]
        guard let end = tail.firstIndex(of: "]") else { return nil }
        return tail[..<end].split(separator: ",").map {
            $0.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "\""))
        }.filter { !$0.isEmpty }
    }

    static func contractNumber(_ name: String) -> Double? {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appending(path: "lib/health/contract.ts")
        guard let text = try? String(contentsOf: url, encoding: .utf8),
              let start = text.range(of: "export const \(name) = ") else { return nil }
        let expr = text[start.upperBound...].prefix { $0 != ";" }.replacingOccurrences(of: "_", with: "")
        return expr.split(separator: "*").reduce(1.0) { $0 * (Double($1.trimmingCharacters(in: .whitespaces)) ?? .nan) }
    }

    // Pinned copies, used when the Swift package is checked out without the web app.
    static let pinnedIngestTypes = ["body_mass", "step_count", "active_energy", "sleep_asleep", "sleep_in_bed",
                                    "resting_heart_rate", "hrv_sdnn"]
    static let pinnedUnits = ["kg", "lb", "count", "kcal", "min", "bpm", "ms"]

    @Test("v1 sample types match INGEST_SAMPLE_TYPES")
    func ingestTypesParity() throws {
        let server = try Self.contractArray("INGEST_SAMPLE_TYPES") ?? Self.pinnedIngestTypes
        #expect(HealthSampleType.v1Ingest.map(\.rawValue) == server)
    }

    @Test("Every Swift sample type is a backend SAMPLE_TYPES value")
    func storageTypesParity() throws {
        guard let server = try Self.contractArray("SAMPLE_TYPES") else { return }
        #expect(Set(HealthSampleType.allCases.map(\.rawValue)).isSubset(of: Set(server)))
    }

    @Test("Units match INGEST_UNITS")
    func unitsParity() throws {
        let server = try Self.contractArray("INGEST_UNITS") ?? Self.pinnedUnits
        #expect(HealthUnit.allCases.map(\.rawValue) == server)
    }

    @Test("Limits match the backend constants")
    func limitsParity() {
        if let max = Self.contractNumber("MAX_SAMPLES_PER_PAYLOAD") { #expect(Double(HealthContract.maxSamplesPerPayload) == max) }
        if let maxW = Self.contractNumber("MAX_WORKOUTS_PER_PAYLOAD") { #expect(Double(HealthContract.maxWorkoutsPerPayload) == maxW) }
        if let maxD = Self.contractNumber("MAX_DELETED_PER_PAYLOAD") { #expect(Double(HealthContract.maxDeletedPerPayload) == maxD) }
        if let maxKcal = Self.contractNumber("MAX_WORKOUT_KCAL") { #expect(HealthContract.maxWorkoutKcal == maxKcal) }
        if let bytes = Self.contractNumber("MAX_INGEST_BYTES") { #expect(Double(HealthContract.maxIngestBytes) == bytes) }
        if let replay = Self.contractNumber("REPLAY_WINDOW_MS") { #expect(HealthContract.replayWindow * 1000 == replay) }
    }

    @Test("The v1 envelope has exactly the zod keys and no basal energy")
    func v1Envelope() throws {
        let start = Date(timeIntervalSince1970: 1_765_526_400)
        let samples = [
            HealthIngestSample(type: .activeEnergy, value: 12.5, start: start, end: start.addingTimeInterval(60), vendorSampleId: "a"),
            HealthIngestSample(type: .basalEnergy, value: 60, start: start, end: start.addingTimeInterval(3600), vendorSampleId: "b"),
        ]
        let v2 = HealthIngestV2Payload(sentAt: start, timeZone: TimeZone(identifier: "America/New_York")!, samples: samples)
        let json = try JSONValue.from(v2.v1Envelope())
        #expect(Set(json.objectValue!.keys) == ["source_kind", "sent_at", "tz", "samples"])
        #expect(json["source_kind"]?.stringValue == "apple_health_shortcut")
        #expect(json["tz"]?.stringValue == "America/New_York")
        let first = try #require(json["samples"]?.arrayValue?.first)
        #expect(json["samples"]?.arrayValue?.count == 1)
        #expect(Set(first.objectValue!.keys) == ["type", "value", "unit", "start_time", "end_time", "vendor_sample_id"])
        #expect(first["unit"]?.stringValue == "kcal")
        #expect(ISOInstant.date(first["start_time"]!.stringValue!) == start)
    }

    @Test("v2 adds workouts and typed sorted, unique deletions")
    func v2Payload() throws {
        let start = Date(timeIntervalSince1970: 1_765_526_400)
        let good = HealthIngestWorkout(vendorWorkoutId: "w", modality: .hiit, start: start, end: start.addingTimeInterval(1200),
                                       activeKcal: 250, distanceM: nil)
        let badDuration = HealthIngestWorkout(vendorWorkoutId: "x", modality: .hiit, start: start, end: start, activeKcal: -5, distanceM: nil)
        let badEmptyId = HealthIngestWorkout(vendorWorkoutId: "", modality: .strength, start: start, end: start.addingTimeInterval(600), activeKcal: 100, distanceM: nil)
        let del1 = DeletedHealthRecord(kind: .workout, vendorId: "w-del-1")
        let del2 = DeletedHealthRecord(kind: .sample, vendorId: "s-del-1")
        let delDup = DeletedHealthRecord(kind: .sample, vendorId: "s-del-1")
        let delEmpty = DeletedHealthRecord(kind: .sample, vendorId: "")
        let payload = HealthIngestV2Payload(sentAt: start, timeZone: .gmt, samples: [],
                                            workouts: [good, badDuration, badEmptyId],
                                            deleted: [del1, del2, delDup, delEmpty])
        #expect(payload.workouts == [good])
        #expect(payload.deleted == [del2, del1])
        let json = try JSONValue.parse(payload.encoded())
        #expect(json["version"]?.intValue == 2)
        #expect(json["source_kind"]?.stringValue == "apple_healthkit")
        #expect(json["workouts"]?.arrayValue?.first?["modality"]?.stringValue == "hiit")
        let deletedJSON = try #require(json["deleted"]?.arrayValue)
        #expect(deletedJSON.count == 2)
        #expect(deletedJSON[0]["kind"]?.stringValue == "sample")
        #expect(deletedJSON[0]["vendor_id"]?.stringValue == "s-del-1")
        #expect(deletedJSON[1]["kind"]?.stringValue == "workout")
        #expect(deletedJSON[1]["vendor_id"]?.stringValue == "w-del-1")
    }

    @Test("Invalid samples are rejected and empty vendorSampleId becomes nil")
    func invalidSample() {
        let now = Date()
        let nonFinite = HealthIngestSample(type: .stepCount, value: .infinity, start: now, end: now, vendorSampleId: nil)
        let reversedTime = HealthIngestSample(type: .activeEnergy, value: 50, start: now, end: now.addingTimeInterval(-60), vendorSampleId: "rev")
        let emptyVendor = HealthIngestSample(type: .bodyMass, value: 72.5, start: now, end: now, vendorSampleId: "")
        #expect(emptyVendor.vendorSampleId == nil)
        #expect(emptyVendor.isValid)
        #expect(!reversedTime.isValid)
        let payload = HealthIngestV2Payload(sentAt: now, timeZone: .gmt, samples: [nonFinite, reversedTime, emptyVendor])
        #expect(payload.samples == [emptyVendor])
    }

    @Test("HealthIngestResult decodes optional v2 workouts and deleted keys")
    func v2ResultDecoding() throws {
        let raw = """
        {"event_id":"ev-1","status":"applied","accepted":10,"updated":2,"skipped":1,
         "rejected":[{"index":3,"reason":"bad_unit"}],
         "workouts":{"written":4,"skipped":1},"deleted":3}
        """
        let decoded = try JSONDecoder().decode(HealthIngestResult.self, from: Data(raw.utf8))
        #expect(decoded.eventId == "ev-1")
        #expect(decoded.workouts == HealthIngestResult.WorkoutsSummary(written: 4, skipped: 1))
        #expect(decoded.deleted == 3)
        #expect(decoded.hasRejections)
        #expect(decoded.rejected.first?.index == 3)
    }

    @Test("Batches enforce sample cap, 500-workout cap, deleted cap, and byte budget")
    func batches() throws {
        let now = Date()
        let samples = (0..<12).map { HealthIngestSample(type: .stepCount, value: Double($0), start: now, end: now, vendorSampleId: "\($0)") }
        let workouts = (0..<650).map {
            HealthIngestWorkout(vendorWorkoutId: "w-\($0)", modality: .endurance, start: now, end: now.addingTimeInterval(1800), activeKcal: 200, distanceM: 3000)
        }
        let deleted = [DeletedHealthRecord(kind: .sample, vendorId: "d1"), DeletedHealthRecord(kind: .workout, vendorId: "d2")]
        let payload = HealthIngestV2Payload(sentAt: now, timeZone: .gmt, samples: samples, workouts: workouts, deleted: deleted)
        let batches = payload.batches(maxSamples: 5, maxWorkouts: 500, maxDeleted: 5, maxBytes: HealthContract.safeIngestBatchBytes)
        #expect(batches.allSatisfy { $0.samples.count <= 5 })
        #expect(batches.allSatisfy { $0.workouts.count <= 500 })
        #expect(batches.flatMap(\.samples).count == 12)
        #expect(batches.flatMap(\.workouts).count == 650)
        #expect(batches.flatMap(\.deleted) == deleted.sorted())

        // Byte budget split: force small maxBytes so a single count-legal chunk splits cleanly.
        let smallByteBatches = HealthIngestV2Payload(sentAt: now, timeZone: .gmt, samples: samples).batches(maxBytes: 600)
        #expect(smallByteBatches.count > 1)
        for b in smallByteBatches {
            #expect(try b.encoded().count <= 600)
        }
        #expect(smallByteBatches.flatMap(\.samples).count == 12)
    }

    @Test("Individual sleep stage samples preserve HealthKit UUID as vendor_sample_id")
    func sleepStageUUIDs() {
        let segments = [
            SleepSegment(id: "UUID-CORE-1", start: wake.addingTimeInterval(-8 * 3600), end: wake.addingTimeInterval(-5 * 3600), stage: .core),
            SleepSegment(id: "UUID-AWAKE-1", start: wake.addingTimeInterval(-5 * 3600), end: wake.addingTimeInterval(-4.5 * 3600), stage: .awake),
            SleepSegment(id: "UUID-DEEP-1", start: wake.addingTimeInterval(-4.5 * 3600), end: wake.addingTimeInterval(-2 * 3600), stage: .deep),
            SleepSegment(id: "UUID-INBED-1", start: wake.addingTimeInterval(-8.5 * 3600), end: wake, stage: .inBed),
        ]
        let stageSamples = SleepIntervalMerger.stageSamples(segments, deviceLabel: "Apple Watch")
        #expect(stageSamples.count == 3)
        #expect(stageSamples.map(\.vendorSampleId) == ["UUID-CORE-1", "UUID-DEEP-1", "UUID-INBED-1"])
        #expect(stageSamples.map(\.type) == [.sleepAsleep, .sleepAsleep, .sleepInBed])
        #expect(stageSamples[0].value == 180)
        #expect(stageSamples[1].value == 150)
        #expect(stageSamples.allSatisfy { $0.deviceLabel == "Apple Watch" })
    }

    // MARK: Sleep interval merging

    let wake = Date(timeIntervalSince1970: 1_765_526_400) // 2025-12-12 08:00 UTC

    @Test("Overlapping stages from two sources merge; awake time is cut out")
    func sleepMerge() {
        let segments = [
            SleepSegment(id: "core", start: wake.addingTimeInterval(-8 * 3600), end: wake.addingTimeInterval(-4 * 3600), stage: .core),
            SleepSegment(id: "watch", start: wake.addingTimeInterval(-6 * 3600), end: wake.addingTimeInterval(-1 * 3600), stage: .asleepUnspecified),
            SleepSegment(id: "rem", start: wake.addingTimeInterval(-1 * 3600), end: wake, stage: .rem),
            SleepSegment(id: "awake", start: wake.addingTimeInterval(-3 * 3600), end: wake.addingTimeInterval(-2.5 * 3600), stage: .awake),
        ]
        let asleep = SleepIntervalMerger.asleepIntervals(segments)
        #expect(asleep.count == 2)
        #expect(abs(asleep.reduce(0) { $0 + $1.minutes } - 450) < 1e-6)
    }

    @Test("Nightly samples: one per type per wake date with a stable vendor id")
    func nightlySamples() {
        let segments = [
            SleepSegment(id: "bed", start: wake.addingTimeInterval(-9 * 3600), end: wake, stage: .inBed),
            SleepSegment(id: "deep", start: wake.addingTimeInterval(-8 * 3600), end: wake.addingTimeInterval(-30 * 60), stage: .deep),
        ]
        let samples = SleepIntervalMerger.nightlySamples(segments, timeZone: .gmt)
        #expect(samples.map(\.type) == [.sleepAsleep, .sleepInBed])
        #expect(samples.map(\.vendorSampleId) == ["hk:sleep_asleep:2025-12-12", "hk:sleep_in_bed:2025-12-12"])
        #expect(samples.first?.value == 450)
        #expect(samples.allSatisfy { $0.unit == .min })
    }

    @Test("A night that crosses midnight is keyed by its local wake date")
    func wakeDateInZone() {
        let zone = TimeZone(identifier: "Pacific/Auckland")!
        let segments = [SleepSegment(id: "s", start: wake.addingTimeInterval(-6 * 3600), end: wake, stage: .core)]
        let id = SleepIntervalMerger.nightlySamples(segments, timeZone: zone).first?.vendorSampleId
        #expect(id == "hk:sleep_asleep:\(CalendarDay(wake, in: zone))")
    }

    // MARK: Modality mapping

    @Test("HealthKit activity names map to backend classes", arguments: [
        ("traditionalStrengthTraining", WorkoutModality.strength), ("running", .endurance), ("cycling", .endurance),
        ("highIntensityIntervalTraining", .hiit), ("yoga", .recovery), ("golf", .other), ("", .other),
    ])
    func modalityMapping(name: String, modality: WorkoutModality) {
        #expect(WorkoutModality.classify(activityName: name) == modality)
    }

    @Test("Modality raw values are the backend's names")
    func modalityNames() {
        #expect(WorkoutModality.allCases.map(\.rawValue) == ["strength", "endurance", "hiit", "recovery", "other"])
    }
}
