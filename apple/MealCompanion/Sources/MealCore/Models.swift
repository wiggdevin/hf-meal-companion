import Foundation

// Wire DTOs for the Meal Companion server. Names and keys follow the TypeScript contracts in the
// web repo (`lib/types.ts`, `lib/api-types.ts`, `lib/shopping/types.ts`, `lib/health/contract.ts`).
// The server revision is the only authority for calories and macros: nothing here holds a default
// target, and a missing revision is `needsProfile`, never a number.

// MARK: - Targets

/// `Macros` in `lib/types.ts`: kcal and grams.
public struct MacroTargets: Sendable, Hashable, Codable {
    public var kcal: Double
    public var protein: Double
    public var carbs: Double
    public var fat: Double

    public init(kcal: Double, protein: Double, carbs: Double, fat: Double) {
        self.kcal = kcal
        self.protein = protein
        self.carbs = carbs
        self.fat = fat
    }

    /// Every value is a finite, non-negative number. A malformed number is rejected, never read as 0.
    public var isWellFormed: Bool {
        [kcal, protein, carbs, fat].allSatisfy { $0.isFinite && $0 >= 0 }
    }
}

/// `TargetRevisionFloors` in `lib/types.ts`.
public struct MacroFloors: Sendable, Hashable, Codable {
    public var kcalMin: Double
    public var proteinGMin: Double
    public var fatGMin: Double
    public var carbGMin: Double

    public init(kcalMin: Double, proteinGMin: Double, fatGMin: Double, carbGMin: Double) {
        self.kcalMin = kcalMin
        self.proteinGMin = proteinGMin
        self.fatGMin = fatGMin
        self.carbGMin = carbGMin
    }

    public var isWellFormed: Bool {
        [kcalMin, proteinGMin, fatGMin, carbGMin].allSatisfy { $0.isFinite && $0 >= 0 }
    }
}

public enum DayType: String, Sendable, Codable, CaseIterable {
    case training
    case rest
}

/// The parts of a `TargetRevision` the native app reads.
public struct TargetRevisionSummary: Sendable, Hashable, Codable {
    public struct Inputs: Sendable, Hashable, Codable {
        public var trainingWeekdays: [Int]
        public var goal: String?
    }

    public var revision: Int
    public var effectiveFrom: CalendarDay
    public var training: MacroTargets
    public var rest: MacroTargets
    public var floors: MacroFloors?
    public var inputs: Inputs?
}

/// `GET /api/targets?date=` → `{ status: "ready", target }` or `{ status: "needs_profile", target: null }`.
public enum TargetsStatus: Sendable, Hashable, Decodable {
    case ready(TargetsResponse)
    case needsProfile

    private enum CodingKeys: String, CodingKey { case status, target }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        switch try container.decode(String.self, forKey: .status) {
        case "ready":
            let target = try container.decode(TargetsResponse.self, forKey: .target)
            // A row with a malformed number is refused, so the cache never shows a bad figure.
            guard target.resolved.training.isWellFormed, target.resolved.rest.isWellFormed else {
                self = .needsProfile
                return
            }
            self = .ready(target)
        default:
            self = .needsProfile
        }
    }

    public var target: TargetsResponse? {
        if case .ready(let target) = self { return target }
        return nil
    }
}

/// `TargetsResponse` in `lib/api-types.ts`.
public struct TargetsResponse: Sendable, Hashable, Codable {
    public struct Resolved: Sendable, Hashable, Codable {
        public var training: MacroTargets
        public var rest: MacroTargets
    }

    public var id: String
    public var mode: String
    public var resolved: Resolved
    public var raisedToFloor: Bool
    public var revision: TargetRevisionSummary?

    /// The day type for `day`: training when the revision lists that weekday (0 = Sunday, as in JS).
    public func dayType(on day: CalendarDay) -> DayType {
        guard let weekdays = revision?.inputs?.trainingWeekdays else { return .rest }
        return weekdays.contains(day.weekday - 1) ? .training : .rest
    }

    public func macros(for dayType: DayType) -> MacroTargets {
        dayType == .training ? resolved.training : resolved.rest
    }
}

// MARK: - Today

public struct MealItem: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var name: String
    public var quantity: Double
    public var unit: String

    public init(id: String, name: String, quantity: Double, unit: String) {
        self.id = id
        self.name = name
        self.quantity = quantity
        self.unit = unit
    }
}

/// One meal on a day: built by the server from the account's own foods. The native app never
/// composes a plate itself.
public struct MealSlot: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var title: String
    /// Local clock time, `HH:mm`, when the plan sets one.
    public var time: String?
    public var macros: MacroTargets
    public var items: [MealItem]
    public var eaten: Bool

    public init(id: String, title: String, time: String?, macros: MacroTargets, items: [MealItem], eaten: Bool) {
        self.id = id
        self.title = title
        self.time = time
        self.macros = macros
        self.items = items
        self.eaten = eaten
    }
}

/// A day on the phone. `targets == nil` is `needs_profile`: the day shows no calorie figure.
public struct DayPlan: Sendable, Hashable, Codable {
    public var date: CalendarDay
    public var dayType: DayType
    public var targets: MacroTargets?
    public var slots: [MealSlot]
    public var waterMl: Double
    public var waterGoalMl: Double?

    public init(date: CalendarDay, dayType: DayType, targets: MacroTargets?, slots: [MealSlot],
                waterMl: Double = 0, waterGoalMl: Double? = nil) {
        self.date = date
        self.dayType = dayType
        self.targets = targets
        self.slots = slots
        self.waterMl = waterMl
        self.waterGoalMl = waterGoalMl
    }

    public var needsProfile: Bool { targets == nil }

    /// What the ticked meals add up to.
    public var eaten: MacroTargets {
        slots.filter(\.eaten).reduce(MacroTargets(kcal: 0, protein: 0, carbs: 0, fat: 0)) { sum, slot in
            MacroTargets(kcal: sum.kcal + slot.macros.kcal, protein: sum.protein + slot.macros.protein,
                         carbs: sum.carbs + slot.macros.carbs, fat: sum.fat + slot.macros.fat)
        }
    }
}

// MARK: - Shopping

/// `ShoppingPeriod` in `lib/shopping/types.ts`, the fields the native list reads.
public struct ShoppingList: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var title: String?
    public var startDate: CalendarDay
    public var endDate: CalendarDay
    public var timezone: String
    public var revision: Int
    /// Filled by `GET /api/shopping/periods/[id]`; empty in the period list.
    public var items: [ShoppingItem]

    private enum CodingKeys: String, CodingKey { case id, title, startDate, endDate, timezone, revision, items }

    public init(id: String, title: String?, startDate: CalendarDay, endDate: CalendarDay, timezone: String,
                revision: Int, items: [ShoppingItem] = []) {
        self.id = id
        self.title = title
        self.startDate = startDate
        self.endDate = endDate
        self.timezone = timezone
        self.revision = revision
        self.items = items
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = try c.decodeIfPresent(String.self, forKey: .title)
        startDate = try c.decode(CalendarDay.self, forKey: .startDate)
        endDate = try c.decode(CalendarDay.self, forKey: .endDate)
        timezone = try c.decode(String.self, forKey: .timezone)
        revision = try c.decode(Int.self, forKey: .revision)
        items = try c.decodeIfPresent([ShoppingItem].self, forKey: .items) ?? []
    }

    public var displayTitle: String { title ?? "Shopping list" }
    public var checkedCount: Int { items.filter(\.checked).count }
}

/// `ShoppingLine` in `lib/shopping/types.ts`, the fields the native list reads and writes.
public struct ShoppingItem: Sendable, Hashable, Codable, Identifiable {
    public enum Origin: String, Sendable, Codable { case plan, manual }

    public var id: String
    public var periodId: String
    public var origin: Origin
    public var name: String
    public var category: String
    public var buyGrams: Double?
    public var checked: Bool
    public var note: String?
    public var revision: Int

    public init(id: String, periodId: String, origin: Origin, name: String, category: String,
                buyGrams: Double?, checked: Bool, note: String?, revision: Int) {
        self.id = id
        self.periodId = periodId
        self.origin = origin
        self.name = name
        self.category = category
        self.buyGrams = buyGrams
        self.checked = checked
        self.note = note
        self.revision = revision
    }

    public var aisle: Aisle { Aisle.classify(name) }
}

/// Store aisles for the native check-off list. A display grouping only: it never filters a food.
public enum Aisle: String, Sendable, Codable, CaseIterable, Comparable {
    case produce, protein, dairy, bakery, pantry, frozen, drinks, other

    public var title: String {
        switch self {
        case .produce: "Produce"
        case .protein: "Meat & fish"
        case .dairy: "Dairy & eggs"
        case .bakery: "Bakery"
        case .pantry: "Pantry"
        case .frozen: "Frozen"
        case .drinks: "Drinks"
        case .other: "Other"
        }
    }

    private static let words: [(Aisle, [String])] = [
        (.frozen, ["frozen"]),
        (.produce, ["apple", "banana", "berry", "berries", "spinach", "lettuce", "kale", "tomato", "onion",
                    "garlic", "pepper", "carrot", "broccoli", "avocado", "lemon", "lime", "potato", "cucumber",
                    "zucchini", "mushroom", "orange", "grape", "herb", "cilantro", "parsley", "celery", "fruit"]),
        (.protein, ["chicken", "beef", "pork", "turkey", "salmon", "tuna", "fish", "shrimp", "steak", "lamb",
                    "tofu", "tempeh", "mince", "bacon", "sausage", "cod"]),
        (.dairy, ["milk", "cheese", "yogurt", "yoghurt", "butter", "cream", "egg", "kefir"]),
        (.bakery, ["bread", "bagel", "tortilla", "bun", "roll", "pita", "wrap"]),
        (.drinks, ["water", "juice", "coffee", "tea", "soda", "kombucha"]),
        (.pantry, ["rice", "oat", "pasta", "flour", "bean", "lentil", "oil", "sauce", "spice", "salt", "sugar",
                   "honey", "nut", "seed", "quinoa", "cereal", "can", "stock", "broth", "vinegar"]),
    ]

    /// Keyword grouping on the item's words; anything unmatched is `other`.
    public static func classify(_ name: String) -> Aisle {
        let tokens = name.lowercased().split { !$0.isLetter }.map(String.init)
        for (aisle, keys) in words {
            if tokens.contains(where: { token in keys.contains { token == $0 || token == $0 + "s" || token == $0 + "es" } }) {
                return aisle
            }
        }
        return .other
    }

    public static func < (lhs: Aisle, rhs: Aisle) -> Bool {
        allCases.firstIndex(of: lhs)! < allCases.firstIndex(of: rhs)!
    }
}

// MARK: - Exercise and sleep

/// The backend's workout classes (`health_workouts.modality`).
public enum WorkoutModality: String, Sendable, Codable, CaseIterable {
    case strength, endurance, hiit, recovery, other
}

public struct WorkoutRecord: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var modality: WorkoutModality
    public var start: Date
    public var end: Date
    public var activeKcal: Double?
    public var distanceM: Double?
    /// `apple_healthkit`, `manual`, …
    public var source: String

    public init(id: String, modality: WorkoutModality, start: Date, end: Date, activeKcal: Double?,
                distanceM: Double?, source: String) {
        self.id = id
        self.modality = modality
        self.start = start
        self.end = end
        self.activeKcal = activeKcal
        self.distanceM = distanceM
        self.source = source
    }

    public var minutes: Double { max(0, end.timeIntervalSince(start) / 60) }
}

/// One night, keyed by the day it ends on (the wake date).
public struct SleepSummary: Sendable, Hashable, Codable {
    public var wakeDate: CalendarDay
    public var asleepMinutes: Double?
    public var inBedMinutes: Double?
    public var restingHeartRate: Double?
    public var hrvSdnn: Double?
    public var readiness: Double?

    public init(wakeDate: CalendarDay, asleepMinutes: Double?, inBedMinutes: Double?,
                restingHeartRate: Double?, hrvSdnn: Double?, readiness: Double?) {
        self.wakeDate = wakeDate
        self.asleepMinutes = asleepMinutes
        self.inBedMinutes = inBedMinutes
        self.restingHeartRate = restingHeartRate
        self.hrvSdnn = hrvSdnn
        self.readiness = readiness
    }
}

// MARK: - Liquid Dynamic Nutrition

/// The server's `DynamicNutritionResult` (`GET /api/nutrition/dynamic?date=`), and the shape the
/// offline preview in `LiquidDynamicCalculator` returns. The server result is the authority; the
/// local one is labelled a preview.
public struct LiquidDynamicState: Sendable, Hashable, Codable {
    public enum Status: String, Sendable, Codable {
        case needsProfile = "needs_profile"
        case held
        case insufficient
        case preview
    }

    public struct Delta: Sendable, Hashable, Codable {
        public var kcal: Double
        /// Always 0: protein never moves.
        public var protein: Double
        public var carbs: Double
        public var fat: Double

        public init(kcal: Double, protein: Double = 0, carbs: Double, fat: Double) {
            self.kcal = kcal
            self.protein = protein
            self.carbs = carbs
            self.fat = fat
        }
    }

    public struct Coverage: Sendable, Hashable, Codable {
        public var activityDays: Int
        public var sleepNights: Int
        public var baselineDays: Int

        public init(activityDays: Int, sleepNights: Int, baselineDays: Int) {
            self.activityDays = activityDays
            self.sleepNights = sleepNights
            self.baselineDays = baselineDays
        }
    }

    public var version: String
    public var date: CalendarDay
    public var baselineRevision: Int?
    public var status: Status
    public var baseline: MacroTargets?
    public var suggested: MacroTargets?
    public var delta: Delta?
    public var coverage: Coverage
    public var reasons: [String]
    public var asOf: String
    /// True when this came from the on-device preview, not the server.
    public var isLocalPreview: Bool

    private enum CodingKeys: String, CodingKey {
        case version, date, baselineRevision, status, baseline, suggested, delta, coverage, reasons, asOf, isLocalPreview
    }

    public init(version: String, date: CalendarDay, baselineRevision: Int?, status: Status, baseline: MacroTargets?,
                suggested: MacroTargets?, delta: Delta?, coverage: Coverage, reasons: [String], asOf: String,
                isLocalPreview: Bool) {
        self.version = version
        self.date = date
        self.baselineRevision = baselineRevision
        self.status = status
        self.baseline = baseline
        self.suggested = suggested
        self.delta = delta
        self.coverage = coverage
        self.reasons = reasons
        self.asOf = asOf
        self.isLocalPreview = isLocalPreview
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        version = try c.decode(String.self, forKey: .version)
        date = try c.decode(CalendarDay.self, forKey: .date)
        baselineRevision = try c.decodeIfPresent(Int.self, forKey: .baselineRevision)
        status = try c.decode(Status.self, forKey: .status)
        baseline = try c.decodeIfPresent(MacroTargets.self, forKey: .baseline)
        suggested = try c.decodeIfPresent(MacroTargets.self, forKey: .suggested)
        delta = try c.decodeIfPresent(Delta.self, forKey: .delta)
        coverage = try c.decode(Coverage.self, forKey: .coverage)
        reasons = try c.decodeIfPresent([String].self, forKey: .reasons) ?? []
        asOf = try c.decode(String.self, forKey: .asOf)
        isLocalPreview = try c.decodeIfPresent(Bool.self, forKey: .isLocalPreview) ?? false
        // Fail closed: anything but a preview carries no suggested numbers, and a suggestion that
        // moved protein is not shown at all.
        if status != .preview || (delta.map { $0.protein != 0 } ?? false) {
            suggested = nil
            delta = nil
        }
    }
}
