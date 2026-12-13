#if canImport(HealthKit) && (os(iOS) || os(watchOS))
import Foundation
import HealthKit
import MealCore

/// The real Apple Health provider (iPhone and Watch).
///
/// Reads: active and basal energy, steps, body mass, sleep analysis (Core, Deep, REM and Asleep
/// unioned per night), resting heart rate, HRV SDNN and workouts. Writes: dietary energy, protein,
/// carbohydrates, total fat and water. Sync uses anchored object queries, so each pass returns only
/// what changed, deletions included.
public final class LiveHealthKitProvider: HealthDataProvider {
    public static var isHealthDataAvailable: Bool { HKHealthStore.isHealthDataAvailable() }

    private let store = HKHealthStore()

    public init() {}

    public var isAvailable: Bool { Self.isHealthDataAvailable }

    // MARK: Types

    struct QuantitySpec: Sendable {
        let key: HealthAnchorKey
        let identifier: HKQuantityTypeIdentifier
        let sampleType: HealthSampleType
        let unit: @Sendable () -> HKUnit
    }

    static let quantities: [QuantitySpec] = [
        QuantitySpec(key: .activeEnergy, identifier: .activeEnergyBurned, sampleType: .activeEnergy, unit: { .kilocalorie() }),
        QuantitySpec(key: .basalEnergy, identifier: .basalEnergyBurned, sampleType: .basalEnergy, unit: { .kilocalorie() }),
        QuantitySpec(key: .stepCount, identifier: .stepCount, sampleType: .stepCount, unit: { .count() }),
        QuantitySpec(key: .bodyMass, identifier: .bodyMass, sampleType: .bodyMass, unit: { .gramUnit(with: .kilo) }),
        QuantitySpec(key: .restingHeartRate, identifier: .restingHeartRate, sampleType: .restingHeartRate,
                     unit: { HKUnit.count().unitDivided(by: .minute()) }),
        QuantitySpec(key: .hrvSdnn, identifier: .heartRateVariabilitySDNN, sampleType: .hrvSdnn,
                     unit: { .secondUnit(with: .milli) }),
    ]

    static let writeTypes: Set<HKSampleType> = [
        HKQuantityType(.dietaryEnergyConsumed), HKQuantityType(.dietaryProtein),
        HKQuantityType(.dietaryCarbohydrates), HKQuantityType(.dietaryFatTotal), HKQuantityType(.dietaryWater),
    ]

    static var readTypes: Set<HKObjectType> {
        var types: Set<HKObjectType> = Set(quantities.map { HKQuantityType($0.identifier) })
        types.insert(HKCategoryType(.sleepAnalysis))
        types.insert(HKObjectType.workoutType())
        return types
    }

    // MARK: Authorization

    public func requestAuthorization() async throws {
        guard isAvailable else { throw HealthBridgeError.unavailable }
        do {
            try await store.requestAuthorization(toShare: Self.writeTypes, read: Self.readTypes)
        } catch {
            throw HealthBridgeError.healthKit(error.localizedDescription)
        }
    }

    public func hasRequestedAuthorization() async -> Bool {
        guard isAvailable else { return false }
        let status = try? await store.statusForAuthorizationRequest(toShare: Self.writeTypes, read: Self.readTypes)
        return status == .unnecessary
    }

    // MARK: Anchored sync

    /// Bounded page sizes so large initial imports checkpoint anchors after each accepted page.
    private static let samplePageLimit = 2000
    private static let workoutPageLimit = HealthContract.maxWorkoutsPerPayload

    public func changes(since anchors: [String: Data], timeZone: TimeZone, now: Date) async throws -> HealthChangeSet {
        guard isAvailable else { throw HealthBridgeError.unavailable }
        var typeChanges: [HealthTypeChanges] = []

        for spec in Self.quantities {
            let descriptor = HKAnchoredObjectQueryDescriptor(
                predicates: [.quantitySample(type: HKQuantityType(spec.identifier))],
                anchor: Self.unarchive(anchors[spec.key.rawValue]),
                limit: Self.samplePageLimit)
            let result = try await run { try await descriptor.result(for: self.store) }
            let unit = spec.unit()
            let samples: [HealthIngestSample] = result.addedSamples.map { sample in
                HealthIngestSample(
                    type: spec.sampleType, value: sample.quantity.doubleValue(for: unit),
                    start: sample.startDate, end: sample.endDate, vendorSampleId: sample.uuid.uuidString,
                    deviceLabel: sample.device?.model)
            }
            let deleted = result.deletedObjects.map {
                DeletedHealthRecord(kind: .sample, vendorId: $0.uuid.uuidString)
            }
            let count = result.addedSamples.count + result.deletedObjects.count
            typeChanges.append(HealthTypeChanges(
                key: spec.key,
                samples: samples,
                deleted: deleted,
                newAnchor: Self.archive(result.newAnchor),
                hasMore: count >= Self.samplePageLimit
            ))
        }

        // Sleep: send individual HealthKit sleep stage samples with their exact `sample.uuid.uuidString`
        // as `vendor_sample_id`. The backend (`lib/health/daily.ts`) unions `apple_healthkit`
        // `sleep_asleep` stages per night, and stage deletions match `health_ingest_record_v2` by UUID.
        let sleepDescriptor = HKAnchoredObjectQueryDescriptor(
            predicates: [.categorySample(type: HKCategoryType(.sleepAnalysis))],
            anchor: Self.unarchive(anchors[HealthAnchorKey.sleep.rawValue]),
            limit: Self.samplePageLimit)
        let sleepResult = try await run { try await sleepDescriptor.result(for: self.store) }
        var sleepSamples: [HealthIngestSample] = []
        for sample in sleepResult.addedSamples {
            guard let stage = Self.stage(sample.value) else { continue }
            let segment = SleepSegment(id: sample.uuid.uuidString, start: sample.startDate,
                                       end: sample.endDate, stage: stage)
            sleepSamples += SleepIntervalMerger.stageSamples([segment], deviceLabel: sample.device?.model)
        }
        let sleepDeleted = sleepResult.deletedObjects.map {
            DeletedHealthRecord(kind: .sample, vendorId: $0.uuid.uuidString)
        }
        let sleepCount = sleepResult.addedSamples.count + sleepResult.deletedObjects.count
        typeChanges.append(HealthTypeChanges(
            key: .sleep,
            samples: sleepSamples,
            deleted: sleepDeleted,
            newAnchor: Self.archive(sleepResult.newAnchor),
            hasMore: sleepCount >= Self.samplePageLimit
        ))

        let workoutDescriptor = HKAnchoredObjectQueryDescriptor(
            predicates: [.workout()],
            anchor: Self.unarchive(anchors[HealthAnchorKey.workouts.rawValue]),
            limit: Self.workoutPageLimit)
        let workoutResult = try await run { try await workoutDescriptor.result(for: self.store) }
        let workouts = workoutResult.addedSamples.map(Self.ingestWorkout)
        let workoutDeleted = workoutResult.deletedObjects.map {
            DeletedHealthRecord(kind: .workout, vendorId: $0.uuid.uuidString)
        }
        let workoutCount = workoutResult.addedSamples.count + workoutResult.deletedObjects.count
        typeChanges.append(HealthTypeChanges(
            key: .workouts,
            workouts: workouts,
            deleted: workoutDeleted,
            newAnchor: Self.archive(workoutResult.newAnchor),
            hasMore: workoutCount >= Self.workoutPageLimit
        ))

        return HealthChangeSet(changes: typeChanges, sentAt: now, timeZone: timeZone)
    }

    /// Every sleep segment for the night that ends on `night` (noon the day before to noon after).
    func sleepSegments(endingOn night: CalendarDay, timeZone: TimeZone) async throws -> [SleepSegment] {
        let start = night.adding(days: -1).start(in: timeZone).addingTimeInterval(12 * 3600)
        let end = night.start(in: timeZone).addingTimeInterval(36 * 3600)
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end)
        let descriptor = HKSampleQueryDescriptor(
            predicates: [.categorySample(type: HKCategoryType(.sleepAnalysis), predicate: predicate)],
            sortDescriptors: [SortDescriptor(\.startDate)])
        let found = try await run { try await descriptor.result(for: self.store) }
        return found.compactMap { sample in
            guard let stage = Self.stage(sample.value) else { return nil }
            return SleepSegment(id: sample.uuid.uuidString, start: sample.startDate, end: sample.endDate, stage: stage)
        }
    }

    static func stage(_ raw: Int) -> SleepStage? {
        switch HKCategoryValueSleepAnalysis(rawValue: raw) {
        case .inBed: .inBed
        case .asleepUnspecified: .asleepUnspecified
        case .awake: .awake
        case .asleepCore: .core
        case .asleepDeep: .deep
        case .asleepREM: .rem
        default: nil
        }
    }

    static func ingestWorkout(_ workout: HKWorkout) -> HealthIngestWorkout {
        let kcal = workout.statistics(for: HKQuantityType(.activeEnergyBurned))?.sumQuantity()?
            .doubleValue(for: .kilocalorie())
        let distanceTypes: [HKQuantityTypeIdentifier] = [.distanceWalkingRunning, .distanceCycling, .distanceSwimming]
        let distance = distanceTypes.lazy.compactMap {
            workout.statistics(for: HKQuantityType($0))?.sumQuantity()?.doubleValue(for: .meter())
        }.first
        return HealthIngestWorkout(vendorWorkoutId: workout.uuid.uuidString,
                                   modality: WorkoutModality.classify(activityName: activityName(workout.workoutActivityType)),
                                   start: workout.startDate, end: workout.endDate, activeKcal: kcal, distanceM: distance)
    }

    /// The case name `WorkoutModality.classify` expects.
    static func activityName(_ type: HKWorkoutActivityType) -> String {
        switch type {
        case .traditionalStrengthTraining: "traditionalStrengthTraining"
        case .functionalStrengthTraining: "functionalStrengthTraining"
        case .coreTraining: "coreTraining"
        case .barre: "barre"
        case .climbing: "climbing"
        case .running: "running"
        case .cycling: "cycling"
        case .swimming: "swimming"
        case .walking: "walking"
        case .hiking: "hiking"
        case .rowing: "rowing"
        case .elliptical: "elliptical"
        case .stairClimbing: "stairClimbing"
        case .stairs: "stairs"
        case .stepTraining: "stepTraining"
        case .crossCountrySkiing: "crossCountrySkiing"
        case .downhillSkiing: "downhillSkiing"
        case .snowboarding: "snowboarding"
        case .mixedCardio: "mixedCardio"
        case .handCycling: "handCycling"
        case .cardioDance: "cardioDance"
        case .socialDance: "socialDance"
        case .highIntensityIntervalTraining: "highIntensityIntervalTraining"
        case .crossTraining: "crossTraining"
        case .jumpRope: "jumpRope"
        case .kickboxing: "kickboxing"
        case .boxing: "boxing"
        case .martialArts: "martialArts"
        case .yoga: "yoga"
        case .pilates: "pilates"
        case .flexibility: "flexibility"
        case .mindAndBody: "mindAndBody"
        case .cooldown: "cooldown"
        case .preparationAndRecovery: "preparationAndRecovery"
        case .taiChi: "taiChi"
        default: "other"
        }
    }

    // MARK: Reads for the screens

    public func recentWorkouts(days: Int) async throws -> [WorkoutRecord] {
        guard isAvailable else { return [] }
        let start = Calendar.current.date(byAdding: .day, value: -max(1, days), to: Date()) ?? Date()
        let descriptor = HKSampleQueryDescriptor(
            predicates: [.workout(HKQuery.predicateForSamples(withStart: start, end: nil))],
            sortDescriptors: [SortDescriptor(\.endDate, order: .reverse)], limit: 50)
        let found = try await run { try await descriptor.result(for: self.store) }
        return found.map { w in
            let ingest = Self.ingestWorkout(w)
            return WorkoutRecord(id: ingest.vendorWorkoutId, modality: ingest.modality, start: w.startDate, end: w.endDate,
                                 activeKcal: ingest.activeKcal, distanceM: ingest.distanceM, source: "healthkit")
        }
    }

    public func lastNightSleep(timeZone: TimeZone, now: Date) async throws -> SleepSummary? {
        guard isAvailable else { return nil }
        let today = CalendarDay(now, in: timeZone)
        let segments = try await sleepSegments(endingOn: today, timeZone: timeZone)
        let asleep = SleepIntervalMerger.asleepIntervals(segments).filter { CalendarDay($0.end, in: timeZone) == today }
        guard !asleep.isEmpty else { return nil }
        let inBed = SleepIntervalMerger.inBedIntervals(segments).filter { CalendarDay($0.end, in: timeZone) == today }
        return SleepSummary(wakeDate: today, asleepMinutes: asleep.reduce(0) { $0 + $1.minutes },
                            inBedMinutes: inBed.isEmpty ? nil : inBed.reduce(0) { $0 + $1.minutes },
                            restingHeartRate: try await latest(.restingHeartRate, unit: HKUnit.count().unitDivided(by: .minute())),
                            hrvSdnn: try await latest(.heartRateVariabilitySDNN, unit: .secondUnit(with: .milli)),
                            readiness: nil)
    }

    private func latest(_ identifier: HKQuantityTypeIdentifier, unit: HKUnit) async throws -> Double? {
        let descriptor = HKSampleQueryDescriptor(
            predicates: [.quantitySample(type: HKQuantityType(identifier))],
            sortDescriptors: [SortDescriptor(\.endDate, order: .reverse)], limit: 1)
        return try await run { try await descriptor.result(for: self.store) }.first?.quantity.doubleValue(for: unit)
    }

    // MARK: Writes

    public func write(_ entry: NutritionEntry) async throws {
        guard isAvailable else { throw HealthBridgeError.unavailable }
        let pairs: [(HKQuantityTypeIdentifier, Double?, HKUnit)] = [
            (.dietaryEnergyConsumed, entry.kcal, .kilocalorie()),
            (.dietaryProtein, entry.proteinG, .gram()),
            (.dietaryCarbohydrates, entry.carbsG, .gram()),
            (.dietaryFatTotal, entry.fatG, .gram()),
            (.dietaryWater, entry.waterMl, .literUnit(with: .milli)),
        ]
        let samples: [HKObject] = pairs.compactMap { identifier, value, unit in
            guard let value, value.isFinite, value > 0 else { return nil }
            return HKQuantitySample(type: HKQuantityType(identifier), quantity: HKQuantity(unit: unit, doubleValue: value),
                                    start: entry.date, end: entry.date)
        }
        guard !samples.isEmpty else { return }
        try await run { try await self.store.save(samples) }
    }

    // MARK: Background delivery

    public func startObserving(_ onChange: @escaping @Sendable () async -> Void) async throws {
        guard isAvailable else { return }
        let types: [HKSampleType] = Self.quantities.map { HKQuantityType($0.identifier) }
            + [HKCategoryType(.sleepAnalysis), HKObjectType.workoutType()]
        var failure: (any Error)?
        for type in types {
            let query = HKObserverQuery(sampleType: type, predicate: nil) { @Sendable _, completion, error in
                guard error == nil else { completion(); return }
                // Complete only after the upload: iOS keeps a background-launched app awake until then.
                let done = ObserverCompletion(completion)
                Task {
                    await onChange()
                    done.call()
                }
            }
            store.execute(query)
            #if os(iOS)
            // One refused type must not stop the others from being observed.
            do { try await run { try await self.store.enableBackgroundDelivery(for: type, frequency: .immediate) } }
            catch { failure = failure ?? error }
            #endif
        }
        if let failure { throw failure }
    }

    // MARK: Helpers

    /// HealthKit's observer completion handler is not marked Sendable. HealthKit allows it to be
    /// called once from any thread, which is all the upload Task does with it.
    private struct ObserverCompletion: @unchecked Sendable {
        let call: () -> Void
        init(_ call: @escaping () -> Void) { self.call = call }
    }

    private func run<T>(_ body: () async throws -> T) async throws -> T {
        do { return try await body() } catch let error as HealthBridgeError { throw error } catch {
            if let hk = error as? HKError, hk.code == .errorAuthorizationDenied || hk.code == .errorAuthorizationNotDetermined {
                throw HealthBridgeError.notAuthorized
            }
            throw HealthBridgeError.healthKit(error.localizedDescription)
        }
    }

    static func archive(_ anchor: HKQueryAnchor) -> Data? {
        try? NSKeyedArchiver.archivedData(withRootObject: anchor, requiringSecureCoding: true)
    }

    static func unarchive(_ data: Data?) -> HKQueryAnchor? {
        guard let data else { return nil }
        return try? NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: data)
    }
}
#endif
