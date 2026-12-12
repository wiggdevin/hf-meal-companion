import Foundation

// Liquid Dynamic Nutrition, on-device preview.
//
// The server's `GET /api/nutrition/dynamic` result is the authority (Lane 3/4, Astra plan §2). This
// calculator exists so the phone can show a labelled preview offline and so the rules are pinned by
// tests on the client too. It never invents targets: with no server revision it answers
// `needs_profile`, and every hold fails closed (no suggested numbers at all).
//
// Rules (Astra plan §2):
// - Protein stays exactly at the revision's grams. Carbs move first, then fat, each within its floor.
// - Workout kcal and active energy are deduplicated: the larger counts, never both.
// - Poor sleep never reduces food.
// - The default policy is disabled (coefficient 0) until calibration.

public struct LiquidDynamicPolicy: Sendable, Hashable, Codable {
    /// Share of the surplus activity energy that is returned as food. 0 disables adjustment.
    public var coefficient: Double
    /// Largest daily increase in kcal.
    public var dailyCapKcal: Double
    /// Largest total increase across the trailing seven days, today included.
    public var weeklyCapKcal: Double
    /// Surplus below this many kcal is noise and changes nothing.
    public var deadbandKcal: Double
    public var label: String

    public init(coefficient: Double, dailyCapKcal: Double, weeklyCapKcal: Double, deadbandKcal: Double, label: String) {
        self.coefficient = max(0, min(1, coefficient.isFinite ? coefficient : 0))
        self.dailyCapKcal = max(0, dailyCapKcal.isFinite ? dailyCapKcal : 0)
        self.weeklyCapKcal = max(0, weeklyCapKcal.isFinite ? weeklyCapKcal : 0)
        self.deadbandKcal = max(0, deadbandKcal.isFinite ? deadbandKcal : 0)
        self.label = label
    }

    /// The shipped default: no adjustment until the server's calibration says otherwise.
    public static let disabled = LiquidDynamicPolicy(coefficient: 0, dailyCapKcal: 0, weeklyCapKcal: 0,
                                                     deadbandKcal: 0, label: "disabled")

    /// A labelled preview policy for display and tests; not a calibrated value.
    public static let preview = LiquidDynamicPolicy(coefficient: 0.5, dailyCapKcal: 300, weeklyCapKcal: 1000,
                                                    deadbandKcal: 50, label: "preview-uncalibrated")

    public var isEnabled: Bool { coefficient > 0 && dailyCapKcal > 0 }
}

/// Whether the account may receive any automatic adjustment.
public enum DynamicEligibility: String, Sendable, Hashable, Codable {
    case eligible
    /// Unknown age, consent or condition state: held, fail closed.
    case unknown
    case minor
    case medicalHold = "medical_hold"
}

/// The fuelling share each modality sends to carbohydrate; the rest goes to fat.
extension WorkoutModality {
    public var carbShare: Double {
        switch self {
        case .endurance: 1.0
        case .hiit: 0.85
        case .strength: 0.7
        case .recovery: 0.5
        case .other: 0.6
        }
    }
}

public struct LiquidDynamicInput: Sendable, Hashable {
    public var date: CalendarDay
    /// The server revision in force on `date`. nil → `needs_profile`.
    public var baseline: MacroTargets?
    public var baselineRevision: Int?
    public var floors: MacroFloors?
    public var eligibility: DynamicEligibility
    /// Active energy recorded today so far (HealthKit `active_energy`), nil when nothing synced.
    public var activeEnergyKcal: Double?
    /// The active energy the baseline already assumes for a full day.
    public var expectedActiveKcal: Double?
    /// Fraction of the local day elapsed (0…1); 1 for a past date.
    public var dayFraction: Double
    public var workouts: [WorkoutRecord]
    /// Kcal already added on the six days before `date`, for the weekly roll.
    public var priorWeekAddedKcal: Double
    public var coverage: LiquidDynamicState.Coverage
    /// Last night's sleep; recorded in reasons only. It never reduces food.
    public var sleep: SleepSummary?

    public init(date: CalendarDay, baseline: MacroTargets?, baselineRevision: Int?, floors: MacroFloors?,
                eligibility: DynamicEligibility, activeEnergyKcal: Double?, expectedActiveKcal: Double?,
                dayFraction: Double, workouts: [WorkoutRecord], priorWeekAddedKcal: Double,
                coverage: LiquidDynamicState.Coverage, sleep: SleepSummary? = nil) {
        self.date = date
        self.baseline = baseline
        self.baselineRevision = baselineRevision
        self.floors = floors
        self.eligibility = eligibility
        self.activeEnergyKcal = activeEnergyKcal
        self.expectedActiveKcal = expectedActiveKcal
        self.dayFraction = dayFraction
        self.workouts = workouts
        self.priorWeekAddedKcal = priorWeekAddedKcal
        self.coverage = coverage
        self.sleep = sleep
    }
}

public enum LiquidDynamicCalculator {
    public static let version = "liquid-1"

    public static func evaluate(_ input: LiquidDynamicInput, policy: LiquidDynamicPolicy = .disabled,
                                now: Date = Date()) -> LiquidDynamicState {
        func result(_ status: LiquidDynamicState.Status, _ reasons: [String],
                    suggested: MacroTargets? = nil, delta: LiquidDynamicState.Delta? = nil) -> LiquidDynamicState {
            LiquidDynamicState(version: version, date: input.date, baselineRevision: input.baselineRevision,
                               status: status, baseline: input.baseline, suggested: suggested, delta: delta,
                               coverage: input.coverage, reasons: reasons, asOf: ISOInstant.string(now),
                               isLocalPreview: true)
        }

        // 1. Authority: a well-formed server revision or nothing.
        guard let baseline = input.baseline, baseline.isWellFormed else {
            return result(.needsProfile, ["no_target_revision"])
        }
        // 2. Holds fail closed.
        switch input.eligibility {
        case .eligible: break
        case .unknown: return result(.held, ["eligibility_unknown"])
        case .minor: return result(.held, ["minor"])
        case .medicalHold: return result(.held, ["medical_hold"])
        }
        guard let floors = input.floors, floors.isWellFormed else {
            return result(.held, ["floors_incomplete"])
        }
        // 3. Coverage.
        let workoutKcal = input.workouts.compactMap(\.activeKcal).filter { $0.isFinite && $0 > 0 }.reduce(0, +)
        let active = input.activeEnergyKcal.flatMap { $0.isFinite && $0 >= 0 ? $0 : nil }
        guard active != nil || workoutKcal > 0, input.coverage.activityDays > 0 else {
            return result(.insufficient, ["no_activity_coverage"])
        }

        var reasons: [String] = ["policy:\(policy.label)"]
        if let sleep = input.sleep, let asleep = sleep.asleepMinutes, asleep < 360 {
            reasons.append("short_sleep_no_reduction")
        }
        let unchanged = LiquidDynamicState.Delta(kcal: 0, carbs: 0, fat: 0)

        // 4. Surplus: deduplicated activity over what the baseline already expects by now.
        let observed = max(active ?? 0, workoutKcal)
        let fraction = max(0, min(1, input.dayFraction.isFinite ? input.dayFraction : 1))
        let expected = max(0, input.expectedActiveKcal ?? 0) * fraction
        let surplus = observed - expected
        guard policy.isEnabled else {
            return result(.preview, reasons + ["policy_disabled"], suggested: baseline, delta: unchanged)
        }
        guard surplus > policy.deadbandKcal else {
            // Less activity than expected never cuts food.
            return result(.preview, reasons + ["within_expected"], suggested: baseline, delta: unchanged)
        }

        // 5. Caps: daily, then the weekly roll.
        let weeklyRoom = max(0, policy.weeklyCapKcal - max(0, input.priorWeekAddedKcal))
        var addKcal = min(surplus * policy.coefficient, policy.dailyCapKcal, weeklyRoom)
        if addKcal < surplus * policy.coefficient { reasons.append(weeklyRoom < policy.dailyCapKcal ? "weekly_cap" : "daily_cap") }
        addKcal = max(0, addKcal)

        // 6. Split by modality: the kcal-weighted carb share of today's workouts.
        let share = carbShare(input.workouts)
        var carbs = (addKcal * share / 4).rounded()
        var fat = (addKcal * (1 - share) / 9).rounded()

        // 7. Floors. An increase cannot break a floor, but the suggestion is still checked against
        // them so a malformed baseline below its floor never reaches the screen as "suggested".
        var suggested = MacroTargets(kcal: 0, protein: baseline.protein,
                                     carbs: baseline.carbs + carbs, fat: baseline.fat + fat)
        suggested.carbs = max(suggested.carbs, floors.carbGMin)
        suggested.fat = max(suggested.fat, floors.fatGMin)
        carbs = suggested.carbs - baseline.carbs
        fat = suggested.fat - baseline.fat
        let deltaKcal = 4 * carbs + 9 * fat
        suggested.kcal = baseline.kcal + deltaKcal
        guard suggested.kcal >= floors.kcalMin else { return result(.held, ["below_kcal_floor"]) }
        if deltaKcal > 0 { reasons.append("activity_surplus") }
        return result(.preview, reasons, suggested: suggested,
                      delta: LiquidDynamicState.Delta(kcal: deltaKcal, carbs: carbs, fat: fat))
    }

    /// The kcal-weighted carb share of the workouts; `other` when there are none.
    public static func carbShare(_ workouts: [WorkoutRecord]) -> Double {
        let weighted = workouts.map { ($0.modality.carbShare, max(0, $0.activeKcal ?? $0.minutes * 5)) }
        let total = weighted.reduce(0) { $0 + $1.1 }
        guard total > 0 else { return WorkoutModality.other.carbShare }
        return weighted.reduce(0) { $0 + $1.0 * $1.1 } / total
    }
}
