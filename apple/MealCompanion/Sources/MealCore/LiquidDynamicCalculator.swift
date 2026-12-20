import Foundation

// On-device Liquid Dynamic preview (server `/api/nutrition/dynamic` is authoritative).
// Holds fail closed, protein never moves, workouts & active energy deduplicate via max(), poor sleep never cuts food.
public struct LiquidDynamicPolicy: Sendable, Hashable, Codable {
    public var coefficient, dailyCapKcal, weeklyCapKcal, deadbandKcal: Double
    public var label: String
    private static func nonNeg(_ v: Double) -> Double { max(0, v.isFinite ? v : 0) }

    public init(coefficient: Double, dailyCapKcal: Double, weeklyCapKcal: Double, deadbandKcal: Double, label: String) {
        self.coefficient = min(1, Self.nonNeg(coefficient))
        (self.dailyCapKcal, self.weeklyCapKcal) = (Self.nonNeg(dailyCapKcal), Self.nonNeg(weeklyCapKcal))
        (self.deadbandKcal, self.label) = (Self.nonNeg(deadbandKcal), label)
    }
    public static let disabled = Self(coefficient: 0, dailyCapKcal: 0, weeklyCapKcal: 0, deadbandKcal: 0, label: "disabled")
    public static let preview = Self(coefficient: 0.5, dailyCapKcal: 300, weeklyCapKcal: 1000,
                                     deadbandKcal: 50, label: "preview-uncalibrated")
    public var isEnabled: Bool { coefficient > 0 && dailyCapKcal > 0 }
}
public enum DynamicEligibility: String, Sendable, Hashable, Codable {
    case eligible, unknown, minor, medicalHold = "medical_hold"
}
extension WorkoutModality {
    public var carbShare: Double {
        switch self { case .endurance: 1.0; case .hiit: 0.85; case .strength: 0.7; case .recovery: 0.5; case .other: 0.6 }
    }
}
public struct LiquidDynamicInput: Sendable, Hashable {
    public var date: CalendarDay
    public var baseline: MacroTargets?
    public var baselineRevision: Int?
    public var floors: MacroFloors?
    public var eligibility: DynamicEligibility
    public var activeEnergyKcal, expectedActiveKcal: Double?
    public var dayFraction, priorWeekAddedKcal: Double
    public var workouts: [WorkoutRecord]
    public var coverage: LiquidDynamicState.Coverage
    public var sleep: SleepSummary?
    public init(date: CalendarDay, baseline: MacroTargets?, baselineRevision: Int?, floors: MacroFloors?,
                eligibility: DynamicEligibility, activeEnergyKcal: Double?, expectedActiveKcal: Double?,
                dayFraction: Double, workouts: [WorkoutRecord], priorWeekAddedKcal: Double,
                coverage: LiquidDynamicState.Coverage, sleep: SleepSummary? = nil) {
        (self.date, self.baseline, self.baselineRevision, self.floors) = (date, baseline, baselineRevision, floors)
        (self.eligibility, self.activeEnergyKcal, self.expectedActiveKcal) = (eligibility, activeEnergyKcal, expectedActiveKcal)
        (self.dayFraction, self.workouts, self.priorWeekAddedKcal) = (dayFraction, workouts, priorWeekAddedKcal)
        (self.coverage, self.sleep) = (coverage, sleep)
    }
}
public enum LiquidDynamicCalculator {
    public static let version = "liquid-1"
    public static func evaluate(_ input: LiquidDynamicInput, policy: LiquidDynamicPolicy = .disabled,
                                now: Date = Date()) -> LiquidDynamicState {
        func state(_ status: LiquidDynamicState.Status, _ reasons: [String],
                   suggested: MacroTargets? = nil, delta: LiquidDynamicState.Delta? = nil) -> LiquidDynamicState {
            LiquidDynamicState(version: version, date: input.date, baselineRevision: input.baselineRevision,
                               status: status, baseline: input.baseline, suggested: suggested, delta: delta,
                               coverage: input.coverage, reasons: reasons, asOf: ISOInstant.string(now), isLocalPreview: true)
        }
        guard let baseline = input.baseline, baseline.isWellFormed else { return state(.needsProfile, ["no_target_revision"]) }
        let holdReason: String? = switch input.eligibility {
        case .eligible: nil; case .unknown: "eligibility_unknown"; case .minor: "minor"; case .medicalHold: "medical_hold"
        }
        if let holdReason { return state(.held, [holdReason]) }
        guard let floors = input.floors, floors.isWellFormed else { return state(.held, ["floors_incomplete"]) }
        let workoutKcal = input.workouts.compactMap(\.activeKcal).filter { $0.isFinite && $0 > 0 }.reduce(0, +)
        let active = input.activeEnergyKcal.flatMap { $0.isFinite && $0 >= 0 ? $0 : nil }
        guard active != nil || workoutKcal > 0, input.coverage.activityDays > 0 else {
            return state(.insufficient, ["no_activity_coverage"])
        }
        var reasons = ["policy:\(policy.label)"]
        if let asleep = input.sleep?.asleepMinutes, asleep < 360 { reasons.append("short_sleep_no_reduction") }
        let unchanged = LiquidDynamicState.Delta(kcal: 0, carbs: 0, fat: 0)
        let fraction = max(0, min(1, input.dayFraction.isFinite ? input.dayFraction : 1))
        let surplus = max(active ?? 0, workoutKcal) - max(0, input.expectedActiveKcal ?? 0) * fraction
        guard policy.isEnabled else { return state(.preview, reasons + ["policy_disabled"], suggested: baseline, delta: unchanged) }
        guard surplus > policy.deadbandKcal else {
            return state(.preview, reasons + ["within_expected"], suggested: baseline, delta: unchanged)
        }
        let weeklyRoom = max(0, policy.weeklyCapKcal - max(0, input.priorWeekAddedKcal))
        let rawAdd = surplus * policy.coefficient
        let addKcal = max(0, min(rawAdd, policy.dailyCapKcal, weeklyRoom))
        if addKcal < rawAdd { reasons.append(weeklyRoom < policy.dailyCapKcal ? "weekly_cap" : "daily_cap") }
        let share = carbShare(input.workouts)
        let carbs = max(baseline.carbs + (addKcal * share / 4).rounded(), floors.carbGMin) - baseline.carbs
        let fat = max(baseline.fat + (addKcal * (1 - share) / 9).rounded(), floors.fatGMin) - baseline.fat
        let deltaKcal = 4 * carbs + 9 * fat
        let suggested = MacroTargets(kcal: baseline.kcal + deltaKcal, protein: baseline.protein,
                                     carbs: baseline.carbs + carbs, fat: baseline.fat + fat)
        guard suggested.kcal >= floors.kcalMin else { return state(.held, ["below_kcal_floor"]) }
        if deltaKcal > 0 { reasons.append("activity_surplus") }
        return state(.preview, reasons, suggested: suggested, delta: .init(kcal: deltaKcal, carbs: carbs, fat: fat))
    }
    public static func carbShare(_ workouts: [WorkoutRecord]) -> Double {
        let weighted = workouts.map { ($0.modality.carbShare, max(0, $0.activeKcal ?? $0.minutes * 5)) }
        let total = weighted.reduce(0) { $0 + $1.1 }
        return total > 0 ? weighted.reduce(0) { $0 + $1.0 * $1.1 } / total : WorkoutModality.other.carbShare
    }
}
