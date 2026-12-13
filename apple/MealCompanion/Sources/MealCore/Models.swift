import Foundation
#if canImport(CryptoKit)
import CryptoKit
#endif

// Wire DTOs for the JADOS server. Names and keys follow the TypeScript contracts in the
// web repo (`lib/types.ts`, `lib/api-types.ts`, `lib/shopping/types.ts`, `lib/health/contract.ts`).
// The server revision is the only authority for calories and macros: nothing here holds a default
// target, and a missing revision is `needsProfile`, never a number.

// MARK: - Server origin namespacing

/// Default deployment URL pre-filled in Sign-In and Settings so new devices connect without typing.
public enum MealServerDefaults {
    public static let defaultServerURL = "https://hf-mc-3320b3f7.vercel.app"

    /// Addresses earlier builds saved on the phone that now have to open the default server. Each one
    /// used the same database, so its sign-in and tokens stay valid there (`RetiredServerMove`).
    public static let retiredServerURLs: Set<String> = [
        "https://hf-meal-companion-git-feat-meal-c-fe39c1-devin-wiggins-projects.vercel.app",
    ]
}

/// Normalizes a server base URL to its origin (`scheme://host[:port]`, lowercased, no trailing
/// slash, default ports omitted) so credentials and local caches never bleed across deployments.
public enum ServerOrigin {
    public static func normalize(_ url: URL) -> String {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: true),
              let scheme = components.scheme?.lowercased(), !scheme.isEmpty,
              let host = components.host?.lowercased(), !host.isEmpty else {
            return url.absoluteString
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .lowercased()
                .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        }
        let defaultPort = (scheme == "https" && components.port == 443)
            || (scheme == "http" && components.port == 80)
        if let port = components.port, !defaultPort {
            return "\(scheme)://\(host):\(port)"
        }
        return "\(scheme)://\(host)"
    }

    /// Namespaced Keychain account key: `<origin>|<accountId>`.
    public static func credentialAccount(baseURL: URL, accountId: String) -> String {
        "\(normalize(baseURL))|\(accountId)"
    }

    /// Folder-safe, collision-resistant directory key for `(serverURL, accountId)`.
    public static func storageFolderKey(baseURL: URL?, accountId: String) -> String {
        let allowed = Set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_")
        let safeAccountRaw = String(accountId.map { allowed.contains($0) ? $0 : "_" }.prefix(36))
        let safeAccount = safeAccountRaw.isEmpty || safeAccountRaw.allSatisfy({ $0 == "_" }) ? "default" : safeAccountRaw
        guard let baseURL else {
            return String(safeAccount.prefix(64))
        }
        let origin = normalize(baseURL)
        let hash = shortHash("\(origin)|\(accountId)")
        return "\(safeAccount)_\(hash)"
    }

    private static func shortHash(_ input: String) -> String {
        #if canImport(CryptoKit)
        let digest = SHA256.hash(data: Data(input.utf8))
        return digest.prefix(8).map { String(format: "%02x", $0) }.joined()
        #else
        // FNV-1a 64-bit fallback on non-CryptoKit toolchains.
        var hash: UInt64 = 14_695_981_039_346_656_037
        for byte in input.utf8 {
            hash ^= UInt64(byte)
            hash &*= 1_099_511_628_211
        }
        return String(format: "%016llx", hash)
        #endif
    }
}

// MARK: - Water units & workout validation

/// Water conversions matching `lib/today/water-gesture.ts` (`MAX_CUPS = 30`, 1 cup = 240 ml).
public enum WaterUnits {
    public static let mlPerCup: Double = 240
    public static let maxCups: Int = 30

    public static func clampedCups(_ cups: Int) -> Int {
        min(maxCups, max(0, cups))
    }

    public static func ml(fromCups cups: Int) -> Double {
        Double(clampedCups(cups)) * mlPerCup
    }

    public static func cups(fromMl ml: Double) -> Int {
        guard ml.isFinite, ml > 0 else { return 0 }
        return clampedCups(Int((ml / mlPerCup).rounded()))
    }
}

public enum WorkoutValidationError: Error, Sendable, Hashable, CustomStringConvertible {
    case invalidDuration
    case invalidActiveKcal

    public var description: String {
        switch self {
        case .invalidDuration: "Workout duration must be between 1 and 1,440 minutes."
        case .invalidActiveKcal: "Active kcal must be a number between 0 and 10,000."
        }
    }
}

public enum WorkoutValidation {
    public static let maxMinutes = 24 * 60
    public static let maxKcal = HealthContract.maxWorkoutKcal

    /// Returns a validated finite kcal in `0...10_000`, or nil when invalid.
    public static func validActiveKcal(_ value: Double?) -> Double? {
        guard let value, value.isFinite, value >= 0, value <= maxKcal else { return nil }
        return value
    }

    /// Parses user-entered kcal text. Blank text succeeds with `nil`; non-finite, negative,
    /// non-numeric or `> 10_000` fails instead of reaching `Int(...)` or the server.
    public static func parseActiveKcal(_ text: String) -> Result<Double?, WorkoutValidationError> {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return .success(nil) }
        guard let value = Double(trimmed), value.isFinite, value >= 0, value <= maxKcal else {
            return .failure(.invalidActiveKcal)
        }
        return .success(value)
    }

    /// Safe integer conversion for UI display that never traps on NaN, Inf or out-of-range doubles.
    public static func safeDisplayInt(_ value: Double, min lower: Int = 0, max upper: Int = 100_000) -> Int? {
        guard value.isFinite else { return nil }
        let rounded = value.rounded()
        guard rounded >= Double(lower), rounded <= Double(upper) else { return nil }
        return Int(rounded)
    }
}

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

// MARK: - Onboarding & Target Derivation (`POST /api/targets` deriveSchema)

public enum ProfileSex: String, Sendable, Hashable, Codable, CaseIterable, Identifiable {
    case female
    case male
    case unspecified

    public var id: String { rawValue }
    public var title: String {
        switch self {
        case .female: "Female"
        case .male: "Male"
        case .unspecified: "Prefer not to say"
        }
    }
}

public enum ProfileActivityLevel: String, Sendable, Hashable, Codable, CaseIterable, Identifiable {
    case sedentary
    case light
    case moderate
    case active
    case veryActive = "very_active"

    public var id: String { rawValue }
    public var title: String {
        switch self {
        case .sedentary: "Sedentary"
        case .light: "Light"
        case .moderate: "Moderate"
        case .active: "Active"
        case .veryActive: "Very active"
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
    case loseFat = "lose_fat"
    case maintain
    case recomp
    case gainMuscle = "gain_muscle"

    public var id: String { rawValue }
    public var title: String {
        switch self {
        case .loseFat: "Lose fat"
        case .maintain: "Maintain"
        case .recomp: "Recomp"
        case .gainMuscle: "Gain muscle"
        }
    }

    /// Valid `RATE_PRESETS_BP` from `lib/profile/rate-goal.ts`.
    public var ratePresetsBpWeek: [Int] {
        switch self {
        case .loseFat: [-25, -50, -75]
        case .maintain, .recomp: [0]
        case .gainMuscle: [10, 20, 25]
        }
    }

    public var defaultRateBpWeek: Int {
        switch self {
        case .loseFat: -50
        case .maintain, .recomp: 0
        case .gainMuscle: 20
        }
    }
}

/// Consistent 18+ age verification across private target derivation and JADOS social features.
public enum AgeGate {
    public static func isAdult(birthDate: Date, on referenceDate: Date = Date(),
                               calendar: Calendar = Calendar(identifier: .gregorian)) -> Bool {
        guard let years = calendar.dateComponents([.year], from: birthDate, to: referenceDate).year else {
            return false
        }
        return years >= 18
    }

    public static func isAdult(birthDay: CalendarDay, on referenceDay: CalendarDay = CalendarDay(Date(), in: .current)) -> Bool {
        let cutoffYear = referenceDay.year - 18
        if birthDay.year < cutoffYear { return true }
        if birthDay.year > cutoffYear { return false }
        return (birthDay.month, birthDay.day) <= (referenceDay.month, referenceDay.day)
    }

    public static func birthYear(from birthDate: Date, timeZone: TimeZone = .current) -> Int {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = timeZone
        return cal.component(.year, from: birthDate)
    }
}

/// Exact wire DTO for `POST /api/targets` (`deriveSchema` in `app/api/targets/route.ts`).
/// Explicitly encodes `null` for required nullable fields so Zod `.nullable()` accepts them.
public struct TargetDeriveRequestDTO: Sendable, Hashable, Codable {
    public struct SettingsPayload: Sendable, Hashable, Codable {
        public var sex: ProfileSex
        public var birthYear: Int
        public var heightCm: Double
        public var weightKg: Double
        public var bodyFatPct: Double?
        public var activityLevel: ProfileActivityLevel
        public var goal: ProfileGoal
        public var goalRateBpWeek: Int?
        public var trainingKcal: Int?
        public var restKcal: Int?
        public var proteinG: Double?

        private enum CodingKeys: String, CodingKey {
            case sex, birthYear, heightCm, weightKg, bodyFatPct, activityLevel, goal
            case goalRateBpWeek, trainingKcal, restKcal, proteinG
        }

        public init(sex: ProfileSex, birthYear: Int, heightCm: Double, weightKg: Double,
                    bodyFatPct: Double? = nil, activityLevel: ProfileActivityLevel, goal: ProfileGoal,
                    goalRateBpWeek: Int? = nil, trainingKcal: Int? = nil, restKcal: Int? = nil,
                    proteinG: Double? = nil) {
            self.sex = sex
            self.birthYear = birthYear
            self.heightCm = heightCm
            self.weightKg = weightKg
            self.bodyFatPct = bodyFatPct
            self.activityLevel = activityLevel
            self.goal = goal
            self.goalRateBpWeek = goalRateBpWeek ?? goal.defaultRateBpWeek
            self.trainingKcal = trainingKcal
            self.restKcal = restKcal
            self.proteinG = proteinG
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(sex, forKey: .sex)
            try c.encode(birthYear, forKey: .birthYear)
            try c.encode(heightCm, forKey: .heightCm)
            try c.encode(weightKg, forKey: .weightKg)
            try c.encode(bodyFatPct, forKey: .bodyFatPct)
            try c.encode(activityLevel, forKey: .activityLevel)
            try c.encode(goal, forKey: .goal)
            try c.encode(goalRateBpWeek, forKey: .goalRateBpWeek)
            try c.encode(trainingKcal, forKey: .trainingKcal)
            try c.encode(restKcal, forKey: .restKcal)
            try c.encode(proteinG, forKey: .proteinG)
        }
    }

    public var operation: String
    public var requestId: String
    public var source: String
    public var effectiveFrom: CalendarDay
    public var latestWeighInKg: Double?
    public var trainingWeekdays: [Int]
    public var settings: SettingsPayload

    private enum CodingKeys: String, CodingKey {
        case operation, requestId, source, effectiveFrom, latestWeighInKg, trainingWeekdays, settings
    }

    public init(requestId: String = UUID().uuidString.lowercased(),
                source: String = "derived",
                effectiveFrom: CalendarDay = CalendarDay(Date(), in: .current),
                latestWeighInKg: Double? = nil,
                trainingWeekdays: [Int] = [1, 3, 5],
                settings: SettingsPayload) {
        self.operation = "derive"
        self.requestId = requestId
        self.source = source
        self.effectiveFrom = effectiveFrom
        self.latestWeighInKg = latestWeighInKg ?? settings.weightKg
        self.trainingWeekdays = Array(Set(trainingWeekdays.filter { (0...6).contains($0) })).sorted()
        self.settings = settings
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(operation, forKey: .operation)
        try c.encode(requestId, forKey: .requestId)
        try c.encode(source, forKey: .source)
        try c.encode(effectiveFrom, forKey: .effectiveFrom)
        try c.encode(latestWeighInKg, forKey: .latestWeighInKg)
        try c.encode(trainingWeekdays, forKey: .trainingWeekdays)
        try c.encode(settings, forKey: .settings)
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
    /// Measured daily totals returned by `get_today` (`totals.nutrients`), when present.
    public var measuredTotals: MacroTargets?

    public init(date: CalendarDay, dayType: DayType, targets: MacroTargets?, slots: [MealSlot],
                waterMl: Double = 0, waterGoalMl: Double? = nil, measuredTotals: MacroTargets? = nil) {
        self.date = date
        self.dayType = dayType
        self.targets = targets
        self.slots = slots
        self.waterMl = waterMl
        self.waterGoalMl = waterGoalMl
        self.measuredTotals = measuredTotals
    }

    public var needsProfile: Bool { targets == nil }

    /// What the ticked meals add up to (falling back to server measured totals if slots are empty).
    public var eaten: MacroTargets {
        let ticked = slots.filter(\.eaten)
        if ticked.isEmpty, let measuredTotals, measuredTotals.isWellFormed {
            return measuredTotals
        }
        return ticked.reduce(MacroTargets(kcal: 0, protein: 0, carbs: 0, fat: 0)) { sum, slot in
            MacroTargets(kcal: sum.kcal + slot.macros.kcal, protein: sum.protein + slot.macros.protein,
                         carbs: sum.carbs + slot.macros.carbs, fat: sum.fat + slot.macros.fat)
        }
    }
}

/// Exact wire DTO for MCP `get_today` (`lib/mcp/meals-tools.ts` + `lib/server/day-context.ts`).
public struct ServerTodayDTO: Sendable, Hashable, Codable {
    public struct Water: Sendable, Hashable, Codable {
        public var cups: Int
        public var rev: Int

        public init(cups: Int, rev: Int) {
            self.cups = cups
            self.rev = rev
        }
    }

    public struct NutrientTotal: Sendable, Hashable, Codable {
        public var code: String
        public var amount: Double
        public var unit: String?
        public var itemsWithValue: Int?
        public var itemsTotal: Int?
        public var coverage: Double?
    }

    public struct Totals: Sendable, Hashable, Codable {
        public var localDate: String?
        public var nutrients: [NutrientTotal]?
        public var microCoveragePct: Double?

        private enum CodingKeys: String, CodingKey {
            case nutrients
            case localDate = "local_date"
            case microCoveragePct = "micro_coverage_pct"
        }

        public var macros: MacroTargets? {
            guard let nutrients, !nutrients.isEmpty else { return nil }
            func amount(_ code: String) -> Double {
                nutrients.first(where: { $0.code == code })?.amount ?? 0
            }
            let result = MacroTargets(
                kcal: amount("energy_kcal"),
                protein: amount("protein"),
                carbs: amount("carbohydrate"),
                fat: amount("fat_total")
            )
            return result.isWellFormed ? result : nil
        }
    }

    public struct LoggedItem: Sendable, Hashable, Codable {
        public var id: String
        public var seq: Int?
        public var name: String
        public var qty: Double?
        public var unit: String?
        public var grams: Double?
        public var portionLabel: String?
        public var macros: MacroTargets?
    }

    public struct LoggedFood: Sendable, Hashable, Codable {
        public var id: String
        public var slot: String?
        public var foodId: String?
        public var name: String
        public var qty: Double?
        public var grams: Double?
        public var portionLabel: String?
        public var macros: MacroTargets
        public var note: String?
        public var at: String?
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

    /// Maps the backend's `get_today` payload into the UI `DayPlan` model.
    public func toDayPlan() -> DayPlan {
        let dayType = target?.dayType(on: date) ?? .rest
        let resolvedTargets: MacroTargets?
        if status == "ready", let target {
            let candidate = target.macros(for: dayType)
            resolvedTargets = candidate.isWellFormed ? candidate : nil
        } else {
            resolvedTargets = nil
        }

        let tz = zone.flatMap(TimeZone.init(identifier:)) ?? .current
        let slots: [MealSlot] = meals.map { logged in
            let e = logged.entry
            let items: [MealItem] = (e.items ?? []).map { item in
                let qty = item.qty ?? item.grams ?? 1
                let unit = item.unit ?? (item.grams != nil ? "g" : "each")
                return MealItem(id: item.id, name: item.name, quantity: qty.isFinite ? qty : 0, unit: unit)
            }
            let title = e.name.isEmpty ? logged.slot : e.name
            let time = e.at.flatMap { Self.clockTime($0, in: tz) }
            let safeMacros = e.macros.isWellFormed ? e.macros : MacroTargets(kcal: 0, protein: 0, carbs: 0, fat: 0)
            return MealSlot(id: e.id, title: title, time: time, macros: safeMacros, items: items, eaten: true)
        }

        return DayPlan(
            date: date,
            dayType: dayType,
            targets: resolvedTargets,
            slots: slots,
            waterMl: WaterUnits.ml(fromCups: water?.cups ?? 0),
            waterGoalMl: nil,
            measuredTotals: totals?.macros
        )
    }

    public init(date: CalendarDay, zone: String? = nil, status: String, target: TargetsResponse? = nil,
                totals: Totals? = nil, water: Water? = nil, meals: [LoggedEntry] = []) {
        self.date = date
        self.zone = zone
        self.status = status
        self.target = target
        self.totals = totals
        self.water = water
        self.meals = meals
    }

    private enum CodingKeys: String, CodingKey {
        case date, zone, status, target, totals, water, meals
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        date = try c.decode(CalendarDay.self, forKey: .date)
        zone = try c.decodeIfPresent(String.self, forKey: .zone)
        status = try c.decodeIfPresent(String.self, forKey: .status) ?? "needs_profile"
        target = try c.decodeIfPresent(TargetsResponse.self, forKey: .target)
        totals = try c.decodeIfPresent(Totals.self, forKey: .totals)
        water = try c.decodeIfPresent(Water.self, forKey: .water)
        meals = try c.decodeIfPresent([LoggedEntry].self, forKey: .meals) ?? []
    }

    private static func clockTime(_ iso: String, in timeZone: TimeZone) -> String? {
        guard let date = ISOInstant.date(iso) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        guard let h = parts.hour, let m = parts.minute else { return nil }
        return String(format: "%02d:%02d", h, m)
    }
}

// MARK: - Shopping

/// `ShoppingPurchaseWindow` in `lib/shopping/repository.ts`.
public struct ShoppingPurchaseWindow: Sendable, Hashable, Codable, Identifiable {
    public var id: String
    public var periodId: String
    public var lineId: String
    public var windowStartDate: CalendarDay
    public var windowEndDate: CalendarDay
    public var needGrams: Double?
    public var confirmedStockGrams: Double?
    public var buyGrams: Double?
    public var checked: Bool
    public var note: String?
    public var revision: Int

    public init(id: String, periodId: String, lineId: String, windowStartDate: CalendarDay,
                windowEndDate: CalendarDay, needGrams: Double? = nil, confirmedStockGrams: Double? = nil,
                buyGrams: Double? = nil, checked: Bool = false, note: String? = nil, revision: Int = 1) {
        self.id = id
        self.periodId = periodId
        self.lineId = lineId
        self.windowStartDate = windowStartDate
        self.windowEndDate = windowEndDate
        self.needGrams = needGrams
        self.confirmedStockGrams = confirmedStockGrams
        self.buyGrams = buyGrams
        self.checked = checked
        self.note = note
        self.revision = revision
    }
}

/// `GET /api/shopping/periods/[id]` exact wire response (`lib/shopping/repository.ts` `getPeriod`).
public struct ShoppingPeriodDetailDTO: Sendable, Hashable, Codable {
    public var period: ShoppingList
    public var lines: [ShoppingItem]
    public var purchaseWindows: [ShoppingPurchaseWindow]
    public var readComplete: Bool

    public init(period: ShoppingList, lines: [ShoppingItem],
                purchaseWindows: [ShoppingPurchaseWindow] = [], readComplete: Bool = true) {
        self.period = period
        self.lines = lines
        self.purchaseWindows = purchaseWindows
        self.readComplete = readComplete
    }

    public func toShoppingList() -> ShoppingList {
        var list = period
        list.items = lines
        list.purchaseWindows = purchaseWindows
        list.readComplete = readComplete
        return list
    }
}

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
    public var purchaseWindows: [ShoppingPurchaseWindow]
    /// False when `GET /api/shopping/periods/[id]?partial=1` returned a cut-off read.
    public var readComplete: Bool

    private enum CodingKeys: String, CodingKey {
        case id, title, startDate, endDate, timezone, revision, items, purchaseWindows, readComplete
    }

    public init(id: String, title: String?, startDate: CalendarDay, endDate: CalendarDay, timezone: String,
                revision: Int, items: [ShoppingItem] = [], purchaseWindows: [ShoppingPurchaseWindow] = [],
                readComplete: Bool = true) {
        self.id = id
        self.title = title
        self.startDate = startDate
        self.endDate = endDate
        self.timezone = timezone
        self.revision = revision
        self.items = items
        self.purchaseWindows = purchaseWindows
        self.readComplete = readComplete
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
        purchaseWindows = try c.decodeIfPresent([ShoppingPurchaseWindow].self, forKey: .purchaseWindows) ?? []
        readComplete = try c.decodeIfPresent(Bool.self, forKey: .readComplete) ?? true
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

/// Exact wire DTO for `POST /api/health/workouts` (`workoutCreateSchema` in `lib/health/workouts.ts`).
/// Carries a stable `requestId` so retries never duplicate workouts.
public struct ManualWorkoutCreateDTO: Sendable, Hashable, Codable {
    public var requestId: String
    public var modality: WorkoutModality
    public var title: String?
    public var start: String
    public var end: String
    public var tz: String
    public var activeKcal: Double?
    public var rpe: Int?
    public var notes: String?

    private enum CodingKeys: String, CodingKey {
        case requestId, modality, title, start, end, tz, activeKcal, rpe, notes
    }

    public init(requestId: String = UUID().uuidString.lowercased(), modality: WorkoutModality,
                title: String? = nil, start: Date, end: Date, timeZone: TimeZone = .current,
                activeKcal: Double? = nil, rpe: Int? = nil, notes: String? = nil) {
        let trimmedReq = requestId.trimmingCharacters(in: .whitespacesAndNewlines)
        self.requestId = trimmedReq.isEmpty ? UUID().uuidString.lowercased() : String(trimmedReq.prefix(100))
        self.modality = modality
        let trimmedTitle = title?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.title = trimmedTitle.flatMap { $0.isEmpty ? nil : String($0.prefix(120)) }
        self.start = ISOInstant.string(start)
        self.end = ISOInstant.string(end)
        let tzId = timeZone.identifier.trimmingCharacters(in: .whitespacesAndNewlines)
        self.tz = tzId.isEmpty ? "UTC" : String(tzId.prefix(64))
        self.activeKcal = WorkoutValidation.validActiveKcal(activeKcal)
        self.rpe = rpe.flatMap { (1...10).contains($0) ? $0 : nil }
        let trimmedNotes = notes?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.notes = trimmedNotes.flatMap { $0.isEmpty ? nil : String($0.prefix(500)) }
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let decodedReq = try c.decodeIfPresent(String.self, forKey: .requestId)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
        self.requestId = (decodedReq?.isEmpty == false) ? String(decodedReq!.prefix(100)) : UUID().uuidString.lowercased()
        self.modality = try c.decode(WorkoutModality.self, forKey: .modality)
        self.title = try c.decodeIfPresent(String.self, forKey: .title)
        self.start = try c.decode(String.self, forKey: .start)
        self.end = try c.decode(String.self, forKey: .end)
        self.tz = try c.decode(String.self, forKey: .tz)
        self.activeKcal = try c.decodeIfPresent(Double.self, forKey: .activeKcal)
        self.rpe = try c.decodeIfPresent(Int.self, forKey: .rpe)
        self.notes = try c.decodeIfPresent(String.self, forKey: .notes)
    }

    public var isValid: Bool {
        guard !requestId.isEmpty, requestId.count <= 100,
              let s = ISOInstant.date(start), let e = ISOInstant.date(end), !tz.isEmpty, tz.count <= 64 else {
            return false
        }
        let duration = e.timeIntervalSince(s)
        guard duration > 0, duration <= Double(WorkoutValidation.maxMinutes) * 60 else { return false }
        if let kcal = activeKcal, !(kcal.isFinite && kcal >= 0 && kcal <= WorkoutValidation.maxKcal) { return false }
        if let rpe, !(1...10).contains(rpe) { return false }
        return true
    }
}

/// Exact wire DTO for `POST /api/health/sleep` (`sleepCreateSchema` in `lib/health/workouts.ts`).
/// Carries a stable `requestId` so retries reuse the exact same idempotency key.
public struct ManualSleepCreateDTO: Sendable, Hashable, Codable {
    public var requestId: String
    public var start: String
    public var end: String
    public var tz: String
    public var quality: Int?
    public var notes: String?

    public init(requestId: String = UUID().uuidString.lowercased(), start: Date, end: Date,
                timeZone: TimeZone = .current, quality: Int? = nil, notes: String? = nil) {
        self.requestId = String(requestId.prefix(100))
        self.start = ISOInstant.string(start)
        self.end = ISOInstant.string(end)
        let tzId = timeZone.identifier.trimmingCharacters(in: .whitespacesAndNewlines)
        self.tz = tzId.isEmpty ? "UTC" : String(tzId.prefix(64))
        self.quality = quality.flatMap { (1...5).contains($0) ? $0 : nil }
        let trimmedNotes = notes?.trimmingCharacters(in: .whitespacesAndNewlines)
        self.notes = trimmedNotes.flatMap { $0.isEmpty ? nil : String($0.prefix(500)) }
    }

    public var isValid: Bool {
        guard !requestId.isEmpty, requestId.count <= 100,
              let s = ISOInstant.date(start), let e = ISOInstant.date(end),
              !tz.isEmpty, tz.count <= 64 else { return false }
        let duration = e.timeIntervalSince(s)
        guard duration > 0, duration <= Double(WorkoutValidation.maxMinutes) * 60 else { return false }
        if let quality, !(1...5).contains(quality) { return false }
        return true
    }
}

// MARK: - Liquid Dynamic Nutrition

public enum LiquidDynamicValidationError: Error, Sendable, Hashable, CustomStringConvertible {
    case proteinReducedOnCut
    case malformedMacros

    public var description: String {
        switch self {
        case .proteinReducedOnCut: "Rejected dynamic nutrition response: protein delta was negative."
        case .malformedMacros: "Rejected dynamic nutrition response: non-finite macro values."
        }
    }
}

/// Exact wire DTO for `GET /api/nutrition/dynamic` (`LiquidDynamicResult` in `lib/nutrition/liquid-dynamic-types.ts`).
public struct ServerLiquidDynamicDTO: Sendable, Hashable, Codable {
    public enum Status: String, Sendable, Hashable, Codable {
        case off
        case needsProfile = "needs_profile"
        case held
        case insufficient
        case active
    }

    public struct Band: Sendable, Hashable, Codable {
        public var low: Double
        public var high: Double
    }

    public struct Adjustment: Sendable, Hashable, Codable {
        public var dynamic: MacroTargets
        public var delta: LiquidDynamicState.Delta
        public var band: Band
    }

    public struct Exercise: Sendable, Hashable, Codable {
        public var sessions: Int
        public var minutes: Double
        public var addedKcal: Double
        public var loadKcal: Double?
        public var expectedKcal: Double?
    }

    public struct WeekDay: Sendable, Hashable, Codable {
        public var date: CalendarDay
        public var targetKcal: Double?
        public var intakeKcal: Double?
    }

    public struct Week: Sendable, Hashable, Codable {
        public var days: [WeekDay]
        public var rollKcal: Double
        public var loggedDays: Int
    }

    public struct Driver: Sendable, Hashable, Codable {
        public var kind: String
        public var label: String
        public var deltaKcal: Double
        public var detail: String
    }

    public struct Preferences: Sendable, Hashable, Codable {
        public var enabled: Bool
        public var mode: String
        public var weeklyRebalance: Bool
    }

    public var version: String
    public var date: CalendarDay
    public var asOf: String?
    public var status: Status
    public var dayType: DayType?
    public var mode: String
    public var baseline: MacroTargets?
    public var dynamic: MacroTargets?
    public var delta: LiquidDynamicState.Delta?
    public var band: Band?
    public var preview: Adjustment?
    public var recoveryState: String?
    public var recovery: String?
    public var dominantModality: WorkoutModality?
    public var exercise: Exercise?
    public var week: Week?
    public var weekly: Week?
    public var drivers: [Driver]
    public var summary: String
    public var preferences: Preferences?

    private enum CodingKeys: String, CodingKey {
        case version, date, asOf, status, dayType, mode, baseline, dynamic, delta, band, preview
        case recoveryState, recovery, dominantModality, exercise, week, weekly, drivers, summary, preferences
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        version = try c.decode(String.self, forKey: .version)
        date = try c.decode(CalendarDay.self, forKey: .date)
        asOf = try c.decodeIfPresent(String.self, forKey: .asOf)
        status = try c.decode(Status.self, forKey: .status)
        dayType = try c.decodeIfPresent(DayType.self, forKey: .dayType)
        mode = try c.decodeIfPresent(String.self, forKey: .mode) ?? "balanced"
        baseline = try c.decodeIfPresent(MacroTargets.self, forKey: .baseline)
        dynamic = try c.decodeIfPresent(MacroTargets.self, forKey: .dynamic)
        delta = try c.decodeIfPresent(LiquidDynamicState.Delta.self, forKey: .delta)
        band = try c.decodeIfPresent(Band.self, forKey: .band)
        preview = try c.decodeIfPresent(Adjustment.self, forKey: .preview)
        recoveryState = try c.decodeIfPresent(String.self, forKey: .recoveryState)
        recovery = try c.decodeIfPresent(String.self, forKey: .recovery)
        dominantModality = try c.decodeIfPresent(WorkoutModality.self, forKey: .dominantModality)
        exercise = try c.decodeIfPresent(Exercise.self, forKey: .exercise)
        week = try c.decodeIfPresent(Week.self, forKey: .week)
        weekly = try c.decodeIfPresent(Week.self, forKey: .weekly)
        drivers = try c.decodeIfPresent([Driver].self, forKey: .drivers) ?? []
        summary = try c.decodeIfPresent(String.self, forKey: .summary) ?? ""
        preferences = try c.decodeIfPresent(Preferences.self, forKey: .preferences)
    }

    /// Maps all 5 server statuses into `LiquidDynamicState`, enforcing the safety invariant that
    /// protein is never reduced (`delta.protein < 0`) and macro numbers are well-formed.
    public func toState(now: Date = Date()) throws -> LiquidDynamicState {
        if let baseline, !baseline.isWellFormed {
            throw LiquidDynamicValidationError.malformedMacros
        }
        if let dynamic, !dynamic.isWellFormed {
            throw LiquidDynamicValidationError.malformedMacros
        }
        if let delta {
            guard [delta.kcal, delta.protein, delta.carbs, delta.fat].allSatisfy(\.isFinite) else {
                throw LiquidDynamicValidationError.malformedMacros
            }
            // Invariant: protein may never drop (especially on a cut).
            if delta.protein < 0 {
                throw LiquidDynamicValidationError.proteinReducedOnCut
            }
        }
        if let previewDelta = preview?.delta {
            guard [previewDelta.kcal, previewDelta.protein, previewDelta.carbs, previewDelta.fat].allSatisfy(\.isFinite) else {
                throw LiquidDynamicValidationError.malformedMacros
            }
            if previewDelta.protein < 0 {
                throw LiquidDynamicValidationError.proteinReducedOnCut
            }
        }

        let mappedStatus: LiquidDynamicState.Status = switch status {
        case .active: .active
        case .off: .off
        case .held: .held
        case .needsProfile: .needsProfile
        case .insufficient: .insufficient
        }

        let weekInfo = week ?? weekly
        let coverage = LiquidDynamicState.Coverage(
            activityDays: weekInfo?.loggedDays ?? 0,
            sleepNights: (recoveryState ?? recovery) == "unknown" || (recoveryState ?? recovery) == nil ? 0 : 1,
            baselineDays: weekInfo?.days.count ?? 0
        )
        let reasons = drivers.map { "\($0.label): \($0.detail)" }
        let suggested = mappedStatus == .active ? dynamic : nil
        let appliedDelta = mappedStatus == .active ? delta : nil

        return LiquidDynamicState(
            version: version,
            date: date,
            baselineRevision: nil,
            status: mappedStatus,
            baseline: baseline,
            suggested: suggested,
            delta: appliedDelta,
            coverage: coverage,
            reasons: reasons,
            asOf: asOf ?? ISOInstant.string(now),
            isLocalPreview: false,
            summary: summary.isEmpty ? nil : summary,
            mode: mode
        )
    }
}

/// The server's `LiquidDynamicResult` (`GET /api/nutrition/dynamic?date=`), and the shape the
/// offline preview in `LiquidDynamicCalculator` returns. The server result is the authority; the
/// local one is labelled a preview.
public struct LiquidDynamicState: Sendable, Hashable, Codable {
    public enum Status: String, Sendable, Codable {
        case active
        case off
        case needsProfile = "needs_profile"
        case held
        case insufficient
        case preview
    }

    public struct Delta: Sendable, Hashable, Codable {
        public var kcal: Double
        /// Never negative: protein never drops on a cut.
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
    /// Server-provided human summary (`LiquidDynamicResult.summary`), when available.
    public var summary: String?
    /// Server-provided mode (`gentle` | `balanced` | `performance`), when available.
    public var mode: String?

    private enum CodingKeys: String, CodingKey {
        case version, date, baselineRevision, status, baseline, suggested, delta, coverage, reasons, asOf
        case isLocalPreview, summary, mode
    }

    public init(version: String, date: CalendarDay, baselineRevision: Int?, status: Status, baseline: MacroTargets?,
                suggested: MacroTargets?, delta: Delta?, coverage: Coverage, reasons: [String], asOf: String,
                isLocalPreview: Bool, summary: String? = nil, mode: String? = nil) {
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
        self.summary = summary
        self.mode = mode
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
        summary = try c.decodeIfPresent(String.self, forKey: .summary)
        mode = try c.decodeIfPresent(String.self, forKey: .mode)
        // Fail closed: non-active/non-preview carries no suggested numbers; preview never moves
        // protein at all; active never lowers protein.
        let invalidProtein = (status == .preview && (delta?.protein ?? 0) != 0)
            || (status == .active && (delta?.protein ?? 0) < 0)
        if (status != .preview && status != .active) || invalidProtein {
            suggested = nil
            delta = nil
        }
    }
}
