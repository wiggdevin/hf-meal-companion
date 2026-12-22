#if canImport(HealthKit) && (os(iOS) || os(watchOS))
import Foundation
import HealthKit
import MealCore
public final class LiveHealthKitProvider: HealthDataProvider {
    public static var isHealthDataAvailable: Bool { HKHealthStore.isHealthDataAvailable() }
    private let store = HKHealthStore()
    public init() {}
    public var isAvailable: Bool { Self.isHealthDataAvailable }
    struct QuantitySpec: Sendable {
        let key: HealthAnchorKey, identifier: HKQuantityTypeIdentifier, sampleType: HealthSampleType, unit: @Sendable () -> HKUnit }
    static let quantities: [QuantitySpec] = [
        .init(key: .activeEnergy, identifier: .activeEnergyBurned, sampleType: .activeEnergy) { .kilocalorie() },
        .init(key: .basalEnergy, identifier: .basalEnergyBurned, sampleType: .basalEnergy) { .kilocalorie() },
        .init(key: .stepCount, identifier: .stepCount, sampleType: .stepCount) { .count() },
        .init(key: .bodyMass, identifier: .bodyMass, sampleType: .bodyMass) { .gramUnit(with: .kilo) },
        .init(key: .restingHeartRate, identifier: .restingHeartRate, sampleType: .restingHeartRate) {
            HKUnit.count().unitDivided(by: .minute())
        },
        .init(key: .hrvSdnn, identifier: .heartRateVariabilitySDNN, sampleType: .hrvSdnn) { .secondUnit(with: .milli) },]
    static let writeTypes: Set<HKSampleType> = [
        HKQuantityType(.dietaryEnergyConsumed), HKQuantityType(.dietaryProtein),
        HKQuantityType(.dietaryCarbohydrates), HKQuantityType(.dietaryFatTotal), HKQuantityType(.dietaryWater),]
    static var readTypes: Set<HKObjectType> {
        Set(quantities.map { HKQuantityType($0.identifier) } + [HKCategoryType(.sleepAnalysis), HKObjectType.workoutType()])
    }
    public func requestAuthorization() async throws {
        guard isAvailable else { throw HealthBridgeError.unavailable }
        do { try await store.requestAuthorization(toShare: Self.writeTypes, read: Self.readTypes) }
        catch { throw HealthBridgeError.healthKit(error.localizedDescription) }
    }
    public func hasRequestedAuthorization() async -> Bool {
        guard isAvailable else { return false }
        return (try? await store.statusForAuthorizationRequest(toShare: Self.writeTypes, read: Self.readTypes)) == .unnecessary }
    public func changes(since anchors: [String: Data], timeZone: TimeZone, now: Date) async throws -> HealthChangeSet {
        guard isAvailable else { throw HealthBridgeError.unavailable }
        // Totals first: today's numbers go up before anything that may have a backlog.
        var out = [try await hourlyTotals(anchor: anchors[HealthAnchorKey.hourlyTotals.rawValue], timeZone: timeZone, now: now)]
        for spec in Self.quantities where !HourlyTotals.types.contains(spec.sampleType) {
            let unit = spec.unit()
            out.append(try await anchored(key: spec.key, predicate: .quantitySample(type: HKQuantityType(spec.identifier)),
                                          anchor: anchors[spec.key.rawValue], limit: 2000, deleteKind: .sample) { s, d, n, m in
                .init(key: spec.key, samples: s.map {
                    HealthIngestSample(type: spec.sampleType, value: $0.quantity.doubleValue(for: unit), start: $0.startDate,
                                       end: $0.endDate, vendorSampleId: $0.uuid.uuidString, deviceLabel: $0.device?.model)
                }, deleted: d, newAnchor: n, hasMore: m)
            })
        }
        out.append(try await anchored(key: .sleep, predicate: .categorySample(type: HKCategoryType(.sleepAnalysis)),
                                      anchor: anchors["sleep_analysis"], limit: 2000, deleteKind: .sample) { s, d, n, m in
            let segs = s.flatMap { sample -> [HealthIngestSample] in
                guard let st = Self.stage(sample.value) else { return [] }
                return SleepIntervalMerger.stageSamples(
                    [.init(id: sample.uuid.uuidString, start: sample.startDate, end: sample.endDate, stage: st)],
                    deviceLabel: sample.device?.model)
            }
            return .init(key: .sleep, samples: segs, deleted: d, newAnchor: n, hasMore: m)
        })
        out.append(try await anchored(key: .workouts, predicate: .workout(), anchor: anchors["workouts"],
                                      limit: HealthContract.maxWorkoutsPerPayload, deleteKind: .workout) { w, d, n, m in
            .init(key: .workouts, workouts: w.map(Self.ingestWorkout), deleted: d, newAnchor: n, hasMore: m)
        })
        return HealthChangeSet(changes: out, sentAt: now, timeZone: timeZone)
    }
    private func hourlyTotals(anchor: Data?, timeZone: TimeZone, now: Date) async throws -> HealthTypeChanges {
        guard let start = HourlyTotals.windowStart(anchor: anchor, now: now, timeZone: timeZone) else {
            return .init(key: .hourlyTotals)
        }
        var samples: [HealthIngestSample] = []
        for spec in Self.quantities where HourlyTotals.types.contains(spec.sampleType) {
            let unit = spec.unit()
            let desc = HKStatisticsCollectionQueryDescriptor(
                predicate: .quantitySample(type: HKQuantityType(spec.identifier),
                                           predicate: HKQuery.predicateForSamples(withStart: start, end: now)),
                options: .cumulativeSum, anchorDate: start, intervalComponents: DateComponents(hour: 1))
            var buckets: [HourlyTotals.Bucket] = []
            do {
                try await desc.result(for: store).enumerateStatistics(from: start, to: now) { stats, _ in
                    guard let sum = stats.sumQuantity()?.doubleValue(for: unit) else { return }
                    buckets.append(.init(start: stats.startDate, value: sum))
                }
            } catch let e as HKError where e.code == .errorNoData { continue }
            catch { _ = try await run { throw error } }
            samples += HourlyTotals.samples(spec.sampleType, buckets, now: now)
        }
        return .init(key: .hourlyTotals, samples: samples, newAnchor: HourlyTotals.anchor(at: now))
    }
    private func anchored<S: HKSample>(key: HealthAnchorKey, predicate: HKSamplePredicate<S>, anchor: Data?, limit: Int,
                                     deleteKind: DeletedHealthRecord.Kind,
                                     build: ([S], [DeletedHealthRecord], Data?, Bool) -> HealthTypeChanges
    ) async throws -> HealthTypeChanges {
        let desc = HKAnchoredObjectQueryDescriptor(predicates: [predicate], anchor: Self.unarchive(anchor), limit: limit)
        let res = try await run { try await desc.result(for: self.store) }
        return build(res.addedSamples, res.deletedObjects.map { .init(kind: deleteKind, vendorId: $0.uuid.uuidString) },
                     Self.archive(res.newAnchor), res.addedSamples.count + res.deletedObjects.count >= limit)
    }
    func sleepSegments(endingOn night: CalendarDay, timeZone: TimeZone) async throws -> [SleepSegment] {
        let start = night.adding(days: -1).start(in: timeZone).addingTimeInterval(12 * 3600)
        let end = night.start(in: timeZone).addingTimeInterval(36 * 3600)
        let desc = HKSampleQueryDescriptor(
            predicates: [.categorySample(type: HKCategoryType(.sleepAnalysis),
                                         predicate: HKQuery.predicateForSamples(withStart: start, end: end))],
            sortDescriptors: [SortDescriptor(\.startDate)])
        return try await run { try await desc.result(for: self.store) }.compactMap { s in
            Self.stage(s.value).map { .init(id: s.uuid.uuidString, start: s.startDate, end: s.endDate, stage: $0) }
        }
    }
    static func stage(_ raw: Int) -> SleepStage? {
        switch HKCategoryValueSleepAnalysis(rawValue: raw) {
        case .inBed: .inBed; case .asleepUnspecified: .asleepUnspecified; case .awake: .awake
        case .asleepCore: .core; case .asleepDeep: .deep; case .asleepREM: .rem; default: nil }
    }
    static func ingestWorkout(_ w: HKWorkout) -> HealthIngestWorkout {
        let kcal = w.statistics(for: HKQuantityType(.activeEnergyBurned))?.sumQuantity()?.doubleValue(for: .kilocalorie())
        let dist = [HKQuantityTypeIdentifier.distanceWalkingRunning, .distanceCycling, .distanceSwimming]
            .lazy.compactMap { w.statistics(for: HKQuantityType($0))?.sumQuantity()?.doubleValue(for: .meter()) }.first
        return .init(vendorWorkoutId: w.uuid.uuidString,
                     modality: WorkoutModality.classify(activityName: activityName(w.workoutActivityType)),
                     start: w.startDate, end: w.endDate, activeKcal: kcal, distanceM: dist)
    }
    private static let activityNames: [HKWorkoutActivityType: String] = [
        .traditionalStrengthTraining: "traditionalStrengthTraining", .functionalStrengthTraining: "functionalStrengthTraining",
        .coreTraining: "coreTraining", .barre: "barre", .climbing: "climbing", .running: "running",
        .cycling: "cycling", .swimming: "swimming", .walking: "walking", .hiking: "hiking", .rowing: "rowing",
        .elliptical: "elliptical", .stairClimbing: "stairClimbing", .stairs: "stairs", .stepTraining: "stepTraining",
        .crossCountrySkiing: "crossCountrySkiing", .downhillSkiing: "downhillSkiing", .snowboarding: "snowboarding",
        .mixedCardio: "mixedCardio", .handCycling: "handCycling", .cardioDance: "cardioDance",
        .socialDance: "socialDance", .highIntensityIntervalTraining: "highIntensityIntervalTraining",
        .crossTraining: "crossTraining", .jumpRope: "jumpRope", .kickboxing: "kickboxing", .boxing: "boxing",
        .martialArts: "martialArts", .yoga: "yoga", .pilates: "pilates", .flexibility: "flexibility",
        .mindAndBody: "mindAndBody", .cooldown: "cooldown", .preparationAndRecovery: "preparationAndRecovery", .taiChi: "taiChi",]
    static func activityName(_ type: HKWorkoutActivityType) -> String { activityNames[type] ?? "other" }
    public func recentWorkouts(days: Int) async throws -> [WorkoutRecord] {
        guard isAvailable else { return [] }
        let start = Calendar.current.date(byAdding: .day, value: -max(1, days), to: Date()) ?? Date()
        let desc = HKSampleQueryDescriptor(predicates: [.workout(HKQuery.predicateForSamples(withStart: start, end: nil))],
                                         sortDescriptors: [SortDescriptor(\.endDate, order: .reverse)], limit: 50)
        return try await run { try await desc.result(for: self.store) }.map { w in
            let i = Self.ingestWorkout(w)
            return .init(id: i.vendorWorkoutId, modality: i.modality, start: w.startDate, end: w.endDate,
                         activeKcal: i.activeKcal, distanceM: i.distanceM, source: "healthkit")
        }
    }
    public func lastNightSleep(timeZone: TimeZone, now: Date) async throws -> SleepSummary? {
        guard isAvailable else { return nil }
        let today = CalendarDay(now, in: timeZone), segs = try await sleepSegments(endingOn: today, timeZone: timeZone)
        let asleep = SleepIntervalMerger.asleepIntervals(segs).filter { CalendarDay($0.end, in: timeZone) == today }
        guard !asleep.isEmpty else { return nil }
        let inBed = SleepIntervalMerger.inBedIntervals(segs).filter { CalendarDay($0.end, in: timeZone) == today }
        return .init(wakeDate: today, asleepMinutes: asleep.reduce(0) { $0 + $1.minutes },
                     inBedMinutes: inBed.isEmpty ? nil : inBed.reduce(0) { $0 + $1.minutes },
                     restingHeartRate: try await latest(.restingHeartRate, unit: HKUnit.count().unitDivided(by: .minute())),
                     hrvSdnn: try await latest(.heartRateVariabilitySDNN, unit: .secondUnit(with: .milli)), readiness: nil)
    }
    private func latest(_ id: HKQuantityTypeIdentifier, unit: HKUnit) async throws -> Double? {
        let desc = HKSampleQueryDescriptor(predicates: [.quantitySample(type: HKQuantityType(id))],
                                         sortDescriptors: [SortDescriptor(\.endDate, order: .reverse)], limit: 1)
        return try await run { try await desc.result(for: self.store) }.first?.quantity.doubleValue(for: unit)
    }
    public func write(_ entry: NutritionEntry) async throws {
        guard isAvailable else { throw HealthBridgeError.unavailable }
        let pairs: [(HKQuantityTypeIdentifier, Double?, HKUnit)] = [
            (.dietaryEnergyConsumed, entry.kcal, .kilocalorie()), (.dietaryProtein, entry.proteinG, .gram()),
            (.dietaryCarbohydrates, entry.carbsG, .gram()), (.dietaryFatTotal, entry.fatG, .gram()),
            (.dietaryWater, entry.waterMl, .literUnit(with: .milli)),]
        let samples = pairs.compactMap { id, v, unit -> HKObject? in
            guard let v, v.isFinite, v > 0 else { return nil }
            return HKQuantitySample(type: HKQuantityType(id), quantity: HKQuantity(unit: unit, doubleValue: v),
                                    start: entry.date, end: entry.date)
        }
        if !samples.isEmpty { try await run { try await self.store.save(samples) } }
    }
    public func startObserving(_ onChange: @escaping @Sendable () async -> Void) async throws {
        guard isAvailable else { return }
        let types: [HKSampleType] = Self.quantities.map { HKQuantityType($0.identifier) }
            + [HKCategoryType(.sleepAnalysis), HKObjectType.workoutType()]
        var failure: (any Error)?
        let bulk = Set(HourlyTotals.types), hourly = Set(Self.quantities.filter { bulk.contains($0.sampleType) }
            .map { HKQuantityType($0.identifier) as HKSampleType })
        for t in types {
            store.execute(HKObserverQuery(sampleType: t, predicate: nil) { @Sendable _, done, err in
                guard err == nil else { done(); return }
                let finish = ObserverCompletion(done); Task { await onChange(); finish.call() }
            })
            #if os(iOS)
            do { try await run { try await self.store.enableBackgroundDelivery(for: t, frequency: hourly.contains(t) ? .hourly : .immediate) } }
            catch { failure = failure ?? error }
            #endif
        }
        if let failure { throw failure }
    }
    private struct ObserverCompletion: @unchecked Sendable { let call: () -> Void; init(_ c: @escaping () -> Void) { call = c } }
    private func run<T>(_ body: () async throws -> T) async throws -> T {
        do { return try await body() } catch let e as HealthBridgeError { throw e } catch {
            if let hk = error as? HKError, [.errorAuthorizationDenied, .errorAuthorizationNotDetermined].contains(hk.code) {
                throw HealthBridgeError.notAuthorized }
            throw HealthBridgeError.healthKit(error.localizedDescription)
        }
    }
    static func archive(_ a: HKQueryAnchor) -> Data? {
        try? NSKeyedArchiver.archivedData(withRootObject: a, requiringSecureCoding: true)
    }
    static func unarchive(_ d: Data?) -> HKQueryAnchor? {
        d.flatMap { try? NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: $0) }
    }
}
#endif
