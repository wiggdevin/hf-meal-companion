import Foundation
#if canImport(CryptoKit)
import CryptoKit
#endif

// Wire DTOs mirrored from `lib/types.ts`, `lib/api-types.ts`, `lib/shopping/types.ts`, `lib/health/contract.ts`.
public enum MealServerDefaults {
    public static let defaultServerURL = "https://hf-mc-3320b3f7.vercel.app"
    public static let retiredServerURLs: Set<String> = [
        "https://hf-meal-companion-git-feat-meal-c-fe39c1-devin-wiggins-projects.vercel.app",
    ]
}

public enum ServerOrigin {
    public static func normalize(_ url: URL) -> String {
        guard let c = URLComponents(url: url, resolvingAgainstBaseURL: true),
              let scheme = c.scheme?.lowercased(), !scheme.isEmpty,
              let host = c.host?.lowercased(), !host.isEmpty else {
            return url.absoluteString.trimmed().lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        }
        let defaultPort = (scheme == "https" && c.port == 443) || (scheme == "http" && c.port == 80)
        return (c.port != nil && !defaultPort) ? "\(scheme)://\(host):\(c.port!)" : "\(scheme)://\(host)"
    }
    public static func credentialAccount(baseURL: URL, accountId: String) -> String { "\(normalize(baseURL))|\(accountId)" }
    public static func storageFolderKey(baseURL: URL?, accountId: String) -> String {
        let allowed = Set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_")
        let raw = String(accountId.map { allowed.contains($0) ? $0 : "_" }.prefix(36))
        let safe = raw.isEmpty || raw.allSatisfy({ $0 == "_" }) ? "default" : raw
        guard let baseURL else { return String(safe.prefix(64)) }
        return "\(safe)_\(shortHash("\(normalize(baseURL))|\(accountId)"))"
    }
    private static func shortHash(_ input: String) -> String {
        #if canImport(CryptoKit)
        SHA256.hash(data: Data(input.utf8)).prefix(8).map { String(format: "%02x", $0) }.joined()
        #else
        var hash: UInt64 = 14_695_981_039_346_656_037
        for byte in input.utf8 { hash = (hash ^ UInt64(byte)) &* 1_099_511_628_211 }
        return String(format: "%016llx", hash)
        #endif
    }
}

public enum WaterUnits {
    public static let mlPerCup: Double = 240, maxCups: Int = 30
    public static func clampedCups(_ cups: Int) -> Int { min(maxCups, max(0, cups)) }
    public static func ml(fromCups cups: Int) -> Double { Double(clampedCups(cups)) * mlPerCup }
    public static func cups(fromMl ml: Double) -> Int { ml.isFinite && ml > 0 ? clampedCups(Int((ml / mlPerCup).rounded())) : 0 }
}

public enum WorkoutValidationError: Error, Sendable, Hashable, CustomStringConvertible {
    case invalidDuration, invalidActiveKcal
    public var description: String {
        self == .invalidDuration ? "Workout duration must be between 1 and 1,440 minutes."
            : "Active kcal must be a number between 0 and 10,000."
    }
}

public enum WorkoutValidation {
    public static let maxMinutes = 24 * 60, maxKcal = HealthContract.maxWorkoutKcal
    public static func validActiveKcal(_ value: Double?) -> Double? {
        value.flatMap { $0.isFinite && (0...maxKcal).contains($0) ? $0 : nil }
    }
    public static func parseActiveKcal(_ text: String) -> Result<Double?, WorkoutValidationError> {
        guard let trimmed = text.trimmedNonEmpty() else { return .success(nil) }
        guard let value = validActiveKcal(Double(trimmed)) else { return .failure(.invalidActiveKcal) }
        return .success(value)
    }
    public static func safeDisplayInt(_ value: Double, min lower: Int = 0, max upper: Int = 100_000) -> Int? {
        guard value.isFinite else { return nil }
        let rounded = value.rounded()
        return (Double(lower)...Double(upper)).contains(rounded) ? Int(rounded) : nil
    }
}

// MARK: - Targets & Onboarding

public struct MacroTargets: Sendable, Hashable, Codable {
    public var kcal, protein, carbs, fat: Double
    public init(kcal: Double, protein: Double, carbs: Double, fat: Double) {
        (self.kcal, self.protein, self.carbs, self.fat) = (kcal, protein, carbs, fat)
    }
    public var isWellFormed: Bool { allNonNegativeFinite(kcal, protein, carbs, fat) }
}
public struct MacroFloors: Sendable, Hashable, Codable {
    public var kcalMin, proteinGMin, fatGMin, carbGMin: Double
    public init(kcalMin: Double, proteinGMin: Double, fatGMin: Double, carbGMin: Double) {
        (self.kcalMin, self.proteinGMin, self.fatGMin, self.carbGMin) = (kcalMin, proteinGMin, fatGMin, carbGMin)
    }
    public var isWellFormed: Bool { allNonNegativeFinite(kcalMin, proteinGMin, fatGMin, carbGMin) }
}
public enum DayType: String, Sendable, Codable, CaseIterable { case training, rest }

public struct TargetRevisionSummary: Sendable, Hashable, Codable {
    public struct Inputs: Sendable, Hashable, Codable { public var trainingWeekdays: [Int]; public var goal: String? }
    public var revision: Int
    public var effectiveFrom: CalendarDay
    public var training, rest: MacroTargets
    public var floors: MacroFloors?
    public var inputs: Inputs?
}
public enum TargetsStatus: Sendable, Hashable, Decodable {
    case ready(TargetsResponse), needsProfile
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        guard try c.req("status") == "ready" else { self = .needsProfile; return }
        let target: TargetsResponse = try c.req("target")
        self = (target.resolved.training.isWellFormed && target.resolved.rest.isWellFormed) ? .ready(target) : .needsProfile
    }
    public var target: TargetsResponse? { if case .ready(let t) = self { return t }; return nil }
}
public struct TargetsResponse: Sendable, Hashable, Codable {
    public struct Resolved: Sendable, Hashable, Codable { public var training, rest: MacroTargets }
    public var id, mode: String
    public var resolved: Resolved
    public var raisedToFloor: Bool
    public var revision: TargetRevisionSummary?
    public func dayType(on day: CalendarDay) -> DayType {
        revision?.inputs?.trainingWeekdays.contains(day.weekday - 1) == true ? .training : .rest
    }
    public func macros(for dayType: DayType) -> MacroTargets { dayType == .training ? resolved.training : resolved.rest }
}
public enum ProfileSex: String, Sendable, Hashable, Codable, CaseIterable, Identifiable {
    case female, male, unspecified
    public var id: String { rawValue }
    public var title: String {
        switch self { case .female: "Female"; case .male: "Male"; case .unspecified: "Prefer not to say" }
    }
}
public enum ProfileActivityLevel: String, Sendable, Hashable, Codable, CaseIterable, Identifiable {
    case sedentary, light, moderate, active, veryActive = "very_active"
    public var id: String { rawValue }
    public var title: String {
        switch self {
        case .sedentary: "Sedentary"; case .light: "Light"; case .moderate: "Moderate"
        case .active: "Active"; case .veryActive: "Very active"
        }
    }
    public var detail: String {
        switch self {
        case .sedentary: "Desk job, minimal movement"
        case .light: "Light walks or 1–2 workouts/wk"
        case .moderate: "Active job or 3–4 workouts/wk"
        case .active: "Daily movement or 5+ workouts/wk"
        case .veryActive: "Physical job + intense training"
        }
    }
}
public enum ProfileGoal: String, Sendable, Hashable, Codable, CaseIterable, Identifiable {
    case loseFat = "lose_fat", maintain, recomp, gainMuscle = "gain_muscle"
    public var id: String { rawValue }
    public var title: String {
        switch self {
        case .loseFat: "Lose fat"; case .maintain: "Maintain"; case .recomp: "Recomp"; case .gainMuscle: "Gain muscle"
        }
    }
    public var ratePresetsBpWeek: [Int] {
        switch self { case .loseFat: [-25, -50, -75]; case .maintain, .recomp: [0]; case .gainMuscle: [10, 20, 25] }
    }
    public var defaultRateBpWeek: Int { self == .loseFat ? -50 : (self == .gainMuscle ? 20 : 0) }
}
public enum AgeGate {
    public static func isAdult(birthDate: Date, on referenceDate: Date = Date(),
                               calendar: Calendar = Calendar(identifier: .gregorian)) -> Bool {
        (calendar.dateComponents([.year], from: birthDate, to: referenceDate).year ?? 0) >= 18
    }
    public static func isAdult(birthDay: CalendarDay, on referenceDay: CalendarDay = CalendarDay(Date(), in: .current)) -> Bool {
        let cutoff = referenceDay.year - 18
        if birthDay.year != cutoff { return birthDay.year < cutoff }
        return (birthDay.month, birthDay.day) <= (referenceDay.month, referenceDay.day)
    }
    public static func birthYear(from birthDate: Date, timeZone: TimeZone = .current) -> Int {
        CalendarDay.gregorian(in: timeZone).component(.year, from: birthDate)
    }
}

/// Wire DTO for `POST /api/targets` (`deriveSchema`): explicitly emits `null` for nullable fields required by Zod.
public struct TargetDeriveRequestDTO: Sendable, Hashable, Codable {
    public struct SettingsPayload: Sendable, Hashable, Codable {
        public var sex: ProfileSex
        public var birthYear: Int
        public var heightCm, weightKg: Double
        public var bodyFatPct, proteinG: Double?
        public var activityLevel: ProfileActivityLevel
        public var goal: ProfileGoal
        public var goalRateBpWeek, trainingKcal, restKcal: Int?

        public init(sex: ProfileSex, birthYear: Int, heightCm: Double, weightKg: Double, bodyFatPct: Double? = nil,
                    activityLevel: ProfileActivityLevel, goal: ProfileGoal, goalRateBpWeek: Int? = nil,
                    trainingKcal: Int? = nil, restKcal: Int? = nil, proteinG: Double? = nil) {
            (self.sex, self.birthYear, self.heightCm, self.weightKg) = (sex, birthYear, heightCm, weightKg)
            (self.bodyFatPct, self.activityLevel, self.goal) = (bodyFatPct, activityLevel, goal)
            self.goalRateBpWeek = goalRateBpWeek ?? goal.defaultRateBpWeek
            (self.trainingKcal, self.restKcal, self.proteinG) = (trainingKcal, restKcal, proteinG)
        }
        public func encode(to encoder: Encoder) throws {
            var c = encoder.anyContainer()
            try c.write(.set("sex", sex), .set("birthYear", birthYear), .set("heightCm", heightCm),
                        .set("weightKg", weightKg), .set("bodyFatPct", bodyFatPct), .set("activityLevel", activityLevel),
                        .set("goal", goal), .set("goalRateBpWeek", goalRateBpWeek), .set("trainingKcal", trainingKcal),
                        .set("restKcal", restKcal), .set("proteinG", proteinG))
        }
    }
    public var operation, requestId, source: String
    public var effectiveFrom: CalendarDay
    public var latestWeighInKg: Double?
    public var trainingWeekdays: [Int]
    public var settings: SettingsPayload
    public init(requestId: String = UUID().uuidString.lowercased(), source: String = "derived",
                effectiveFrom: CalendarDay = CalendarDay(Date(), in: .current), latestWeighInKg: Double? = nil,
                trainingWeekdays: [Int] = [1, 3, 5], settings: SettingsPayload) {
        (self.operation, self.requestId, self.source, self.effectiveFrom) = ("derive", requestId, source, effectiveFrom)
        self.latestWeighInKg = latestWeighInKg ?? settings.weightKg
        self.trainingWeekdays = Array(Set(trainingWeekdays.filter { (0...6).contains($0) })).sorted()
        self.settings = settings
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.anyContainer()
        try c.write(.set("operation", operation), .set("requestId", requestId), .set("source", source),
                    .set("effectiveFrom", effectiveFrom), .set("latestWeighInKg", latestWeighInKg),
                    .set("trainingWeekdays", trainingWeekdays), .set("settings", settings))
    }
}
// MARK: - Today
public struct MealItem: Sendable, Hashable, Codable, Identifiable {
    public var id, name, unit: String
    public var quantity: Double
    public init(id: String, name: String, quantity: Double, unit: String) {
        (self.id, self.name, self.quantity, self.unit) = (id, name, quantity, unit)
    }
}
public struct MealSlot: Sendable, Hashable, Codable, Identifiable {
    public var id, title: String
    public var time: String?
    public var macros: MacroTargets
    public var items: [MealItem]
    public var eaten: Bool
    public init(id: String, title: String, time: String?, macros: MacroTargets, items: [MealItem], eaten: Bool) {
        (self.id, self.title, self.time, self.macros, self.items, self.eaten) = (id, title, time, macros, items, eaten)
    }
}
public struct DayPlan: Sendable, Hashable, Codable {
    public var date: CalendarDay
    public var dayType: DayType
    public var targets, measuredTotals: MacroTargets?
    public var slots: [MealSlot]
    public var waterMl: Double
    public var waterGoalMl: Double?
    public init(date: CalendarDay, dayType: DayType, targets: MacroTargets?, slots: [MealSlot],
                waterMl: Double = 0, waterGoalMl: Double? = nil, measuredTotals: MacroTargets? = nil) {
        (self.date, self.dayType, self.targets, self.slots) = (date, dayType, targets, slots)
        (self.waterMl, self.waterGoalMl, self.measuredTotals) = (waterMl, waterGoalMl, measuredTotals)
    }
    public var needsProfile: Bool { targets == nil }
    public var eaten: MacroTargets {
        let ticked = slots.filter(\.eaten)
        if ticked.isEmpty, let measuredTotals, measuredTotals.isWellFormed { return measuredTotals }
        return ticked.reduce(MacroTargets(kcal: 0, protein: 0, carbs: 0, fat: 0)) { sum, slot in
            MacroTargets(kcal: sum.kcal + slot.macros.kcal, protein: sum.protein + slot.macros.protein,
                         carbs: sum.carbs + slot.macros.carbs, fat: sum.fat + slot.macros.fat)
        }
    }
}
public struct ServerTodayDTO: Sendable, Hashable, Codable {
    public struct Water: Sendable, Hashable, Codable {
        public var cups, rev: Int
        public init(cups: Int, rev: Int) { (self.cups, self.rev) = (cups, rev) }
    }
    public struct NutrientTotal: Sendable, Hashable, Codable {
        public var code: String
        public var amount: Double
        public var unit: String?
        public var itemsWithValue, itemsTotal: Int?
        public var coverage: Double?
    }
    public struct Totals: Sendable, Hashable, Codable {
        public var localDate: String?
        public var nutrients: [NutrientTotal]?
        public var microCoveragePct: Double?
        private enum CodingKeys: String, CodingKey {
            case nutrients, localDate = "local_date", microCoveragePct = "micro_coverage_pct"
        }
        public var macros: MacroTargets? {
            guard let nutrients, !nutrients.isEmpty else { return nil }
            func amt(_ code: String) -> Double { nutrients.first { $0.code == code }?.amount ?? 0 }
            let result = MacroTargets(kcal: amt("energy_kcal"), protein: amt("protein"),
                                      carbs: amt("carbohydrate"), fat: amt("fat_total"))
            return result.isWellFormed ? result : nil
        }
    }
    public struct LoggedItem: Sendable, Hashable, Codable {
        public var id, name: String
        public var seq: Int?
        public var qty, grams: Double?
        public var unit, portionLabel: String?
        public var macros: MacroTargets?
    }
    public struct LoggedFood: Sendable, Hashable, Codable {
        public var id, name: String
        public var slot, foodId, portionLabel, note, at: String?
        public var qty, grams: Double?
        public var macros: MacroTargets
        public var items: [LoggedItem]?
    }
    public struct LoggedEntry: Sendable, Hashable, Codable {
        public var slot: String
        public var entry: LoggedFood
    }

    public var date: CalendarDay
    public var zone: String?
    public var status: String
    public var target: TargetsResponse?
    public var totals: Totals?
    public var water: Water?
    public var meals: [LoggedEntry]
    public init(date: CalendarDay, zone: String? = nil, status: String, target: TargetsResponse? = nil,
                totals: Totals? = nil, water: Water? = nil, meals: [LoggedEntry] = []) {
        (self.date, self.zone, self.status, self.target) = (date, zone, status, target)
        (self.totals, self.water, self.meals) = (totals, water, meals)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        (date, zone, status) = try (c.req("date"), c.opt("zone"), c.opt("status") ?? "needs_profile")
        (target, totals, water, meals) = try (c.opt("target"), c.opt("totals"), c.opt("water"), c.opt("meals") ?? [])
    }
    public func toDayPlan() -> DayPlan {
        let dayType = target?.dayType(on: date) ?? .rest
        let candidate = status == "ready" ? target?.macros(for: dayType) : nil
        let tz = zone.flatMap(TimeZone.init(identifier:)) ?? .current
        let slots = meals.map { logged -> MealSlot in
            let e = logged.entry
            let items = (e.items ?? []).map { item in
                let qty = item.qty ?? item.grams ?? 1
                return MealItem(id: item.id, name: item.name, quantity: qty.isFinite ? qty : 0,
                                unit: item.unit ?? (item.grams != nil ? "g" : "each"))
            }
            let safe = e.macros.isWellFormed ? e.macros : MacroTargets(kcal: 0, protein: 0, carbs: 0, fat: 0)
            return MealSlot(id: e.id, title: e.name.isEmpty ? logged.slot : e.name,
                            time: e.at.flatMap { Self.clockTime($0, in: tz) }, macros: safe, items: items, eaten: true)
        }
        return DayPlan(date: date, dayType: dayType, targets: candidate?.isWellFormed == true ? candidate : nil,
                       slots: slots, waterMl: WaterUnits.ml(fromCups: water?.cups ?? 0),
                       waterGoalMl: nil, measuredTotals: totals?.macros)
    }
    private static func clockTime(_ iso: String, in timeZone: TimeZone) -> String? {
        guard let date = ISOInstant.date(iso) else { return nil }
        let parts = CalendarDay.gregorian(in: timeZone).dateComponents([.hour, .minute], from: date)
        guard let h = parts.hour, let m = parts.minute else { return nil }
        return String(format: "%02d:%02d", h, m)
    }
}
// MARK: - Shopping
public struct ShoppingPurchaseWindow: Sendable, Hashable, Codable, Identifiable {
    public var id, periodId, lineId: String
    public var windowStartDate, windowEndDate: CalendarDay
    public var needGrams, confirmedStockGrams, buyGrams: Double?
    public var checked: Bool
    public var note: String?
    public var revision: Int
    public init(id: String, periodId: String, lineId: String, windowStartDate: CalendarDay, windowEndDate: CalendarDay,
                needGrams: Double? = nil, confirmedStockGrams: Double? = nil, buyGrams: Double? = nil,
                checked: Bool = false, note: String? = nil, revision: Int = 1) {
        (self.id, self.periodId, self.lineId) = (id, periodId, lineId)
        (self.windowStartDate, self.windowEndDate) = (windowStartDate, windowEndDate)
        (self.needGrams, self.confirmedStockGrams, self.buyGrams) = (needGrams, confirmedStockGrams, buyGrams)
        (self.checked, self.note, self.revision) = (checked, note, revision)
    }
}
public struct ShoppingPeriodDetailDTO: Sendable, Hashable, Codable {
    public var period: ShoppingList
    public var lines: [ShoppingItem]
    public var purchaseWindows: [ShoppingPurchaseWindow]
    public var readComplete: Bool
    public init(period: ShoppingList, lines: [ShoppingItem],
                purchaseWindows: [ShoppingPurchaseWindow] = [], readComplete: Bool = true) {
        (self.period, self.lines, self.purchaseWindows, self.readComplete) = (period, lines, purchaseWindows, readComplete)
    }
    public func toShoppingList() -> ShoppingList {
        var list = period
        (list.items, list.purchaseWindows, list.readComplete) = (lines, purchaseWindows, readComplete)
        return list
    }
}
public struct ShoppingList: Sendable, Hashable, Codable, Identifiable {
    public var id, timezone: String
    public var title: String?
    public var startDate, endDate: CalendarDay
    public var revision: Int
    public var items: [ShoppingItem]
    public var purchaseWindows: [ShoppingPurchaseWindow]
    public var readComplete: Bool
    public init(id: String, title: String?, startDate: CalendarDay, endDate: CalendarDay, timezone: String, revision: Int,
                items: [ShoppingItem] = [], purchaseWindows: [ShoppingPurchaseWindow] = [], readComplete: Bool = true) {
        (self.id, self.title, self.startDate, self.endDate, self.timezone) = (id, title, startDate, endDate, timezone)
        (self.revision, self.items, self.purchaseWindows, self.readComplete) = (revision, items, purchaseWindows, readComplete)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        (id, title, startDate, endDate) = try (c.req("id"), c.opt("title"), c.req("startDate"), c.req("endDate"))
        (timezone, revision, items) = try (c.req("timezone"), c.req("revision"), c.opt("items") ?? [])
        (purchaseWindows, readComplete) = try (c.opt("purchaseWindows") ?? [], c.opt("readComplete") ?? true)
    }
    public var displayTitle: String { title ?? "Shopping list" }
    public var checkedCount: Int { items.filter(\.checked).count }
}
public struct ShoppingItem: Sendable, Hashable, Codable, Identifiable {
    public enum Origin: String, Sendable, Codable { case plan, manual }
    public var id, periodId, name, category: String
    public var origin: Origin
    public var buyGrams: Double?
    public var checked: Bool
    public var note: String?
    public var revision: Int
    public init(id: String, periodId: String, origin: Origin, name: String, category: String,
                buyGrams: Double?, checked: Bool, note: String?, revision: Int) {
        (self.id, self.periodId, self.origin, self.name, self.category) = (id, periodId, origin, name, category)
        (self.buyGrams, self.checked, self.note, self.revision) = (buyGrams, checked, note, revision)
    }
    public var aisle: Aisle { Aisle.classify(name) }
}
public enum Aisle: String, Sendable, Codable, CaseIterable, Comparable {
    case produce, protein, dairy, bakery, pantry, frozen, drinks, other
    public var title: String {
        switch self {
        case .produce: "Produce"; case .protein: "Meat & fish"; case .dairy: "Dairy & eggs"; case .bakery: "Bakery"
        case .pantry: "Pantry"; case .frozen: "Frozen"; case .drinks: "Drinks"; case .other: "Other"
        }
    }
    private static let words: [(Aisle, [String])] = [
        (.frozen, ["frozen"]),
        (.produce, ["apple", "banana", "berry", "berries", "spinach", "lettuce", "kale", "tomato", "onion", "garlic",
                    "pepper", "carrot", "broccoli", "avocado", "lemon", "lime", "potato", "cucumber", "zucchini",
                    "mushroom", "orange", "grape", "herb", "cilantro", "parsley", "celery", "fruit"]),
        (.protein, ["chicken", "beef", "pork", "turkey", "salmon", "tuna", "fish", "shrimp", "steak", "lamb",
                    "tofu", "tempeh", "mince", "bacon", "sausage", "cod"]),
        (.dairy, ["milk", "cheese", "yogurt", "yoghurt", "butter", "cream", "egg", "kefir"]),
        (.bakery, ["bread", "bagel", "tortilla", "bun", "roll", "pita", "wrap"]),
        (.drinks, ["water", "juice", "coffee", "tea", "soda", "kombucha"]),
        (.pantry, ["rice", "oat", "pasta", "flour", "bean", "lentil", "oil", "sauce", "spice", "salt", "sugar",
                   "honey", "nut", "seed", "quinoa", "cereal", "can", "stock", "broth", "vinegar"]),
    ]
    public static func classify(_ name: String) -> Aisle {
        let tokens = name.lowercased().split { !$0.isLetter }.map(String.init)
        return words.first { _, keys in
            tokens.contains { t in keys.contains { t == $0 || t == $0 + "s" || t == $0 + "es" } }
        }?.0 ?? .other
    }
    public static func < (lhs: Aisle, rhs: Aisle) -> Bool { allCases.firstIndex(of: lhs)! < allCases.firstIndex(of: rhs)! }
}
// MARK: - Exercise & Sleep
public enum WorkoutModality: String, Sendable, Codable, CaseIterable { case strength, endurance, hiit, recovery, other }
public struct WorkoutRecord: Sendable, Hashable, Codable, Identifiable {
    public var id, source: String
    public var modality: WorkoutModality
    public var start, end: Date
    public var activeKcal, distanceM: Double?
    public init(id: String, modality: WorkoutModality, start: Date, end: Date,
                activeKcal: Double?, distanceM: Double?, source: String) {
        (self.id, self.modality, self.start, self.end) = (id, modality, start, end)
        (self.activeKcal, self.distanceM, self.source) = (activeKcal, distanceM, source)
    }
    public var minutes: Double { max(0, end.timeIntervalSince(start) / 60) }
}
public struct SleepSummary: Sendable, Hashable, Codable {
    public var wakeDate: CalendarDay
    public var asleepMinutes, inBedMinutes, restingHeartRate, hrvSdnn, readiness: Double?
    public init(wakeDate: CalendarDay, asleepMinutes: Double?, inBedMinutes: Double?,
                restingHeartRate: Double?, hrvSdnn: Double?, readiness: Double?) {
        (self.wakeDate, self.asleepMinutes, self.inBedMinutes) = (wakeDate, asleepMinutes, inBedMinutes)
        (self.restingHeartRate, self.hrvSdnn, self.readiness) = (restingHeartRate, hrvSdnn, readiness)
    }
}
private enum ManualEntryDTO {
    static func cleanTz(_ tz: TimeZone) -> String { tz.identifier.trimmedNonEmpty(max: 64) ?? "UTC" }
    static func validWindow(requestId: String, start: String, end: String, tz: String) -> Bool {
        guard !requestId.isEmpty, requestId.count <= 100, !tz.isEmpty, tz.count <= 64,
              let s = ISOInstant.date(start), let e = ISOInstant.date(end) else { return false }
        let d = e.timeIntervalSince(s)
        return d > 0 && d <= Double(WorkoutValidation.maxMinutes) * 60
    }
}
public struct ManualWorkoutCreateDTO: Sendable, Hashable, Codable {
    public var requestId, start, end, tz: String
    public var modality: WorkoutModality
    public var title, notes: String?
    public var activeKcal: Double?
    public var rpe: Int?

    public init(requestId: String = UUID().uuidString.lowercased(), modality: WorkoutModality, title: String? = nil,
                start: Date, end: Date, timeZone: TimeZone = .current, activeKcal: Double? = nil,
                rpe: Int? = nil, notes: String? = nil) {
        self.requestId = requestId.trimmedNonEmpty(max: 100) ?? UUID().uuidString.lowercased()
        (self.modality, self.title) = (modality, title?.trimmedNonEmpty(max: 120))
        (self.start, self.end, self.tz) = (ISOInstant.string(start), ISOInstant.string(end), ManualEntryDTO.cleanTz(timeZone))
        self.activeKcal = WorkoutValidation.validActiveKcal(activeKcal)
        self.rpe = rpe.flatMap { (1...10).contains($0) ? $0 : nil }
        self.notes = notes?.trimmedNonEmpty(max: 500)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        let rawReq: String? = try c.opt("requestId")
        requestId = rawReq?.trimmedNonEmpty(max: 100) ?? UUID().uuidString.lowercased()
        (modality, title, start, end) = try (c.req("modality"), c.opt("title"), c.req("start"), c.req("end"))
        (tz, activeKcal, rpe, notes) = try (c.req("tz"), c.opt("activeKcal"), c.opt("rpe"), c.opt("notes"))
    }
    public var isValid: Bool {
        ManualEntryDTO.validWindow(requestId: requestId, start: start, end: end, tz: tz)
            && (activeKcal.map { WorkoutValidation.validActiveKcal($0) != nil } ?? true)
            && (rpe.map { (1...10).contains($0) } ?? true)
    }
}
public struct ManualSleepCreateDTO: Sendable, Hashable, Codable {
    public var requestId, start, end, tz: String
    public var quality: Int?
    public var notes: String?
    public init(requestId: String = UUID().uuidString.lowercased(), start: Date, end: Date,
                timeZone: TimeZone = .current, quality: Int? = nil, notes: String? = nil) {
        (self.requestId, self.start, self.end) = (String(requestId.prefix(100)), ISOInstant.string(start), ISOInstant.string(end))
        self.tz = ManualEntryDTO.cleanTz(timeZone)
        self.quality = quality.flatMap { (1...5).contains($0) ? $0 : nil }
        self.notes = notes?.trimmedNonEmpty(max: 500)
    }
    public var isValid: Bool {
        ManualEntryDTO.validWindow(requestId: requestId, start: start, end: end, tz: tz)
            && (quality.map { (1...5).contains($0) } ?? true)
    }
}
// MARK: - Liquid Dynamic Nutrition
public enum LiquidDynamicValidationError: Error, Sendable, Hashable, CustomStringConvertible {
    case proteinReducedOnCut, malformedMacros
    public var description: String {
        self == .proteinReducedOnCut ? "Rejected dynamic nutrition response: protein delta was negative."
            : "Rejected dynamic nutrition response: non-finite macro values."
    }
}

public struct ServerLiquidDynamicDTO: Sendable, Hashable, Codable {
    public enum Status: String, Sendable, Hashable, Codable {
        case off, needsProfile = "needs_profile", held, insufficient, active
    }
    public struct Band: Sendable, Hashable, Codable { public var low, high: Double }
    public struct Adjustment: Sendable, Hashable, Codable {
        public var dynamic: MacroTargets
        public var delta: LiquidDynamicState.Delta
        public var band: Band
    }
    public struct Exercise: Sendable, Hashable, Codable {
        public var sessions: Int
        public var minutes, addedKcal: Double
        public var loadKcal, expectedKcal: Double?
    }
    public struct WeekDay: Sendable, Hashable, Codable {
        public var date: CalendarDay
        public var targetKcal, intakeKcal: Double?
    }
    public struct Week: Sendable, Hashable, Codable {
        public var days: [WeekDay]
        public var rollKcal: Double
        public var loggedDays: Int
    }
    public struct Driver: Sendable, Hashable, Codable {
        public var kind, label, detail: String
        public var deltaKcal: Double
    }
    public struct Preferences: Sendable, Hashable, Codable {
        public var enabled, weeklyRebalance: Bool
        public var mode: String
    }

    public var version, mode, summary: String
    public var date: CalendarDay
    public var asOf, recoveryState, recovery: String?
    public var status: Status
    public var dayType: DayType?
    public var baseline, dynamic: MacroTargets?
    public var delta: LiquidDynamicState.Delta?
    public var band: Band?
    public var preview: Adjustment?
    public var dominantModality: WorkoutModality?
    public var exercise: Exercise?
    public var week, weekly: Week?
    public var drivers: [Driver]
    public var preferences: Preferences?
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        (version, date, asOf, status) = try (c.req("version"), c.req("date"), c.opt("asOf"), c.req("status"))
        (dayType, mode) = try (c.opt("dayType"), c.opt("mode") ?? "balanced")
        (baseline, dynamic, delta, band, preview) = try (
            c.opt("baseline"), c.opt("dynamic"), c.opt("delta"), c.opt("band"), c.opt("preview")
        )
        (recoveryState, recovery, dominantModality) = try (c.opt("recoveryState"), c.opt("recovery"), c.opt("dominantModality"))
        (exercise, week, weekly) = try (c.opt("exercise"), c.opt("week"), c.opt("weekly"))
        (drivers, summary, preferences) = try (c.opt("drivers") ?? [], c.opt("summary") ?? "", c.opt("preferences"))
    }
    private static func validateDelta(_ delta: LiquidDynamicState.Delta?) throws {
        guard let delta else { return }
        guard [delta.kcal, delta.protein, delta.carbs, delta.fat].allSatisfy(\.isFinite) else {
            throw LiquidDynamicValidationError.malformedMacros
        }
        if delta.protein < 0 { throw LiquidDynamicValidationError.proteinReducedOnCut }
    }
    public func toState(now: Date = Date()) throws -> LiquidDynamicState {
        if let baseline, !baseline.isWellFormed { throw LiquidDynamicValidationError.malformedMacros }
        if let dynamic, !dynamic.isWellFormed { throw LiquidDynamicValidationError.malformedMacros }
        try Self.validateDelta(delta)
        try Self.validateDelta(preview?.delta)
        let mapped = LiquidDynamicState.Status(rawValue: status.rawValue)!
        let weekInfo = week ?? weekly
        let rec = recoveryState ?? recovery
        let coverage = LiquidDynamicState.Coverage(activityDays: weekInfo?.loggedDays ?? 0,
                                                   sleepNights: (rec == nil || rec == "unknown") ? 0 : 1,
                                                   baselineDays: weekInfo?.days.count ?? 0)
        return LiquidDynamicState(version: version, date: date, baselineRevision: nil, status: mapped, baseline: baseline,
                                  suggested: mapped == .active ? dynamic : nil, delta: mapped == .active ? delta : nil,
                                  coverage: coverage, reasons: drivers.map { "\($0.label): \($0.detail)" },
                                  asOf: asOf ?? ISOInstant.string(now), isLocalPreview: false,
                                  summary: summary.nilIfEmpty, mode: mode)
    }
}
public struct LiquidDynamicState: Sendable, Hashable, Codable {
    public enum Status: String, Sendable, Hashable, Codable {
        case active, off, needsProfile = "needs_profile", held, insufficient, preview
    }
    public struct Delta: Sendable, Hashable, Codable {
        public var kcal, protein, carbs, fat: Double
        public init(kcal: Double, protein: Double = 0, carbs: Double, fat: Double) {
            (self.kcal, self.protein, self.carbs, self.fat) = (kcal, protein, carbs, fat)
        }
    }
    public struct Coverage: Sendable, Hashable, Codable {
        public var activityDays, sleepNights, baselineDays: Int
        public init(activityDays: Int, sleepNights: Int, baselineDays: Int) {
            (self.activityDays, self.sleepNights, self.baselineDays) = (activityDays, sleepNights, baselineDays)
        }
    }
    public var version, asOf: String
    public var date: CalendarDay
    public var baselineRevision: Int?
    public var status: Status
    public var baseline, suggested: MacroTargets?
    public var delta: Delta?
    public var coverage: Coverage
    public var reasons: [String]
    public var isLocalPreview: Bool
    public var summary, mode: String?
    public init(version: String, date: CalendarDay, baselineRevision: Int?, status: Status, baseline: MacroTargets?,
                suggested: MacroTargets?, delta: Delta?, coverage: Coverage, reasons: [String], asOf: String,
                isLocalPreview: Bool, summary: String? = nil, mode: String? = nil) {
        (self.version, self.date, self.baselineRevision, self.status) = (version, date, baselineRevision, status)
        (self.baseline, self.suggested, self.delta, self.coverage) = (baseline, suggested, delta, coverage)
        (self.reasons, self.asOf, self.isLocalPreview, self.summary, self.mode) = (reasons, asOf, isLocalPreview, summary, mode)
    }
    public init(from decoder: Decoder) throws {
        let c = try decoder.anyContainer()
        (version, date, baselineRevision, status) = try (c.req("version"), c.req("date"), c.opt("baselineRevision"), c.req("status"))
        (baseline, suggested, delta, coverage) = try (c.opt("baseline"), c.opt("suggested"), c.opt("delta"), c.req("coverage"))
        (reasons, asOf, isLocalPreview) = try (c.opt("reasons") ?? [], c.req("asOf"), c.opt("isLocalPreview") ?? false)
        (summary, mode) = try (c.opt("summary"), c.opt("mode"))
        // Fail closed: non-active/non-preview carries no targets; preview locks protein; active never lowers protein.
        let invalidProtein = (status == .preview && (delta?.protein ?? 0) != 0) || (status == .active && (delta?.protein ?? 0) < 0)
        if (status != .preview && status != .active) || invalidProtein { (suggested, delta) = (nil, nil) }
    }
}
