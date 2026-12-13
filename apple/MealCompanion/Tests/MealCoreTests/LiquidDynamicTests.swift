import Foundation
import Testing
@testable import MealCore

/// Synthetic fixtures only: these numbers belong to no account.
@Suite("Liquid Dynamic calculator")
struct LiquidDynamicTests {
    let day = CalendarDay("2026-12-12")!
    let baseline = MacroTargets(kcal: 2000, protein: 150, carbs: 200, fat: 67)
    let floors = MacroFloors(kcalMin: 1500, proteinGMin: 120, fatGMin: 40, carbGMin: 100)

    func workout(_ modality: WorkoutModality, kcal: Double?, minutes: Double = 60) -> WorkoutRecord {
        let start = day.start(in: .gmt).addingTimeInterval(8 * 3600)
        return WorkoutRecord(id: UUID().uuidString, modality: modality, start: start,
                             end: start.addingTimeInterval(minutes * 60), activeKcal: kcal, distanceM: nil, source: "test")
    }

    func input(eligibility: DynamicEligibility = .eligible, baseline: MacroTargets?? = nil, floors: MacroFloors?? = nil,
               active: Double? = 900, expected: Double? = 400, workouts: [WorkoutRecord]? = nil,
               priorWeek: Double = 0, activityDays: Int = 7, sleep: SleepSummary? = nil) -> LiquidDynamicInput {
        LiquidDynamicInput(date: day, baseline: baseline ?? self.baseline, baselineRevision: 3, floors: floors ?? self.floors,
                           eligibility: eligibility, activeEnergyKcal: active, expectedActiveKcal: expected, dayFraction: 1,
                           workouts: workouts ?? [workout(.endurance, kcal: 600)], priorWeekAddedKcal: priorWeek,
                           coverage: .init(activityDays: activityDays, sleepNights: 7, baselineDays: 14), sleep: sleep)
    }

    // MARK: Authority

    @Test("No revision means needs_profile and no numbers")
    func needsProfile() {
        let state = LiquidDynamicCalculator.evaluate(input(baseline: .some(nil)), policy: .preview)
        #expect(state.status == .needsProfile)
        #expect(state.suggested == nil && state.delta == nil)
    }

    @Test("A malformed revision is rejected, never read as 0")
    func malformedBaseline() {
        let bad = MacroTargets(kcal: .nan, protein: 150, carbs: 200, fat: 67)
        #expect(LiquidDynamicCalculator.evaluate(input(baseline: .some(bad)), policy: .preview).status == .needsProfile)
    }

    // MARK: Protein lock

    @Test("Protein never moves", arguments: WorkoutModality.allCases)
    func proteinLock(modality: WorkoutModality) {
        let state = LiquidDynamicCalculator.evaluate(input(workouts: [workout(modality, kcal: 700)]), policy: .preview)
        #expect(state.status == .preview)
        #expect(state.delta?.protein == 0)
        #expect(state.suggested?.protein == baseline.protein)
    }

    @Test("A decoded server state that moves protein is cleared")
    func decodeRejectsProteinMove() throws {
        let json = """
        {"version":"x","date":"2026-12-12","status":"preview","baseline":{"kcal":2000,"protein":150,"carbs":200,"fat":67},
         "suggested":{"kcal":2100,"protein":160,"carbs":200,"fat":67},"delta":{"kcal":100,"protein":10,"carbs":0,"fat":0},
         "coverage":{"activityDays":7,"sleepNights":7,"baselineDays":14},"reasons":[],"asOf":"2026-12-12T12:00:00Z"}
        """
        let state = try JSONDecoder().decode(LiquidDynamicState.self, from: Data(json.utf8))
        #expect(state.delta == nil && state.suggested == nil)
    }

    // MARK: Floors

    @Test("Fat and carbs never end below their floors")
    func fatFloor() {
        let low = MacroTargets(kcal: 1600, protein: 150, carbs: 90, fat: 30)
        let state = LiquidDynamicCalculator.evaluate(input(baseline: .some(low)), policy: .preview)
        #expect(state.status == .preview)
        #expect((state.suggested?.fat ?? 0) >= floors.fatGMin)
        #expect((state.suggested?.carbs ?? 0) >= floors.carbGMin)
        #expect(state.delta?.kcal == 4 * (state.delta?.carbs ?? 0) + 9 * (state.delta?.fat ?? 0))
    }

    @Test("Missing floors hold")
    func floorsMissing() {
        #expect(LiquidDynamicCalculator.evaluate(input(floors: .some(nil)), policy: .preview).status == .held)
    }

    @Test("A baseline below the kcal floor holds")
    func belowKcalFloor() {
        let tooLow = MacroTargets(kcal: 1000, protein: 120, carbs: 100, fat: 40)
        let state = LiquidDynamicCalculator.evaluate(input(baseline: .some(tooLow)), policy: .preview)
        #expect(state.status == .held)
        #expect(state.reasons == ["below_kcal_floor"])
    }

    // MARK: Holds fail closed

    @Test("Medical hold, minors and unknown eligibility hold", arguments: [DynamicEligibility.medicalHold, .minor, .unknown])
    func holds(eligibility: DynamicEligibility) {
        let state = LiquidDynamicCalculator.evaluate(input(eligibility: eligibility), policy: .preview)
        #expect(state.status == .held)
        #expect(state.suggested == nil && state.delta == nil)
    }

    @Test("No activity data is insufficient, never a cut")
    func insufficient() {
        let state = LiquidDynamicCalculator.evaluate(input(active: nil, workouts: [], activityDays: 0), policy: .preview)
        #expect(state.status == .insufficient)
    }

    @Test("Less activity than expected never cuts food")
    func noCut() {
        let state = LiquidDynamicCalculator.evaluate(input(active: 100, workouts: []), policy: .preview)
        #expect(state.delta?.kcal == 0)
        #expect(state.suggested == baseline)
    }

    @Test("Short sleep is noted and never reduces food")
    func shortSleep() {
        let sleep = SleepSummary(wakeDate: day, asleepMinutes: 300, inBedMinutes: 360, restingHeartRate: nil, hrvSdnn: nil, readiness: nil)
        let state = LiquidDynamicCalculator.evaluate(input(sleep: sleep), policy: .preview)
        #expect(state.reasons.contains("short_sleep_no_reduction"))
        #expect((state.delta?.kcal ?? -1) >= 0)
    }

    @Test("The default policy is disabled and changes nothing")
    func disabledByDefault() {
        let state = LiquidDynamicCalculator.evaluate(input())
        #expect(state.status == .preview)
        #expect(state.delta?.kcal == 0)
        #expect(state.reasons.contains("policy_disabled"))
    }

    @Test("Active energy and workout kcal are not double counted")
    func noDoubleCount() {
        // 900 active already includes the 600 kcal workout: surplus is 900 - 400 = 500.
        let state = LiquidDynamicCalculator.evaluate(input(), policy: .preview)
        let expected = min(500 * LiquidDynamicPolicy.preview.coefficient, LiquidDynamicPolicy.preview.dailyCapKcal)
        #expect(abs((state.delta?.kcal ?? 0) - expected) <= 9)
    }

    // MARK: Modality carb allocation

    @Test("Endurance adds carbs only; strength splits carbs and fat")
    func modalityAllocation() {
        let endurance = LiquidDynamicCalculator.evaluate(input(workouts: [workout(.endurance, kcal: 600)]), policy: .preview)
        #expect(endurance.delta?.fat == 0)
        #expect((endurance.delta?.carbs ?? 0) > 0)
        let strength = LiquidDynamicCalculator.evaluate(input(workouts: [workout(.strength, kcal: 600)]), policy: .preview)
        #expect((strength.delta?.fat ?? 0) > 0)
        #expect((strength.delta?.carbs ?? 0) > (strength.delta?.fat ?? 0))
    }

    @Test("Carb share is weighted by workout kcal")
    func carbShareWeighted() {
        let share = LiquidDynamicCalculator.carbShare([workout(.endurance, kcal: 300), workout(.recovery, kcal: 100)])
        #expect(abs(share - (1.0 * 300 + 0.5 * 100) / 400) < 1e-9)
        #expect(LiquidDynamicCalculator.carbShare([]) == WorkoutModality.other.carbShare)
    }

    // MARK: Weekly roll

    @Test("The weekly cap limits what is left of the week")
    func weeklyRoll() {
        let policy = LiquidDynamicPolicy.preview
        let state = LiquidDynamicCalculator.evaluate(input(priorWeek: policy.weeklyCapKcal - 100), policy: policy)
        #expect((state.delta?.kcal ?? .infinity) <= 100 + 9)
        #expect(state.reasons.contains("weekly_cap"))
        let spent = LiquidDynamicCalculator.evaluate(input(priorWeek: policy.weeklyCapKcal), policy: policy)
        #expect(spent.delta?.kcal == 0)
    }

    @Test("The daily cap applies before the weekly roll")
    func dailyCap() {
        let policy = LiquidDynamicPolicy.preview
        let state = LiquidDynamicCalculator.evaluate(input(active: 3000, workouts: []), policy: policy)
        #expect((state.delta?.kcal ?? .infinity) <= policy.dailyCapKcal + 9)
        #expect(state.reasons.contains("daily_cap"))
    }
}
