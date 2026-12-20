import SwiftUI
import MealCore

public struct ExerciseSleepView: View {
    private struct FormState {
        var modality: WorkoutModality = .strength; var minutes = 45; var kcal = ""
        var kcalError: String?; var showSignIn = false
    }
    @Bindable var model: CompanionModel
    @State private var s = FormState()
    public init(model: CompanionModel) { self.model = model }
    public var body: some View {
        #if os(iOS)
        let navTitle = "Activity"
        #else
        let navTitle = "Exercise & Sleep"
        #endif
        return List {
            SyncPromptSections(model: model, onSignIn: { s.showSignIn = true })
            Section("Apple Health") {
                if model.health.isAvailable {
                    Button { Task { await model.requestHealthAccess() } } label: {
                        Text("Allow Apple Health access").accessibleTouchTarget()
                    }.accessibilityHint("Requests permission to read workouts and sleep from Apple Health")
                    Button { Task { await model.syncHealth() } } label: {
                        Text("Sync now").accessibleTouchTarget()
                    }.accessibilityHint("Syncs recent Apple Health workouts and sleep to JADOS")
                } else {
                    Text("Apple Health is on iPhone and Apple Watch. On this Mac, log workouts by hand.")
                        .foregroundStyle(HarvestTheme.textMuted)
                }
                if let s = model.healthStatus {
                    Text(s).typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textSecondary)
                }
            }
            Section("Last night") {
                if let sleep = model.snapshot.sleep, let asleep = sleep.asleepMinutes, let asleepText = Self.hours(asleep) {
                    LabeledContent("Asleep", value: asleepText).accessibilityElement(children: .combine)
                    if let inBed = sleep.inBedMinutes, let t = Self.hours(inBed) {
                        LabeledContent("In bed", value: t).accessibilityElement(children: .combine)
                    }
                    if let rhr = sleep.restingHeartRate, let v = WorkoutValidation.safeDisplayInt(rhr, min: 0, max: 300) {
                        metricRow("Resting heart rate", "\(v) bpm", "Resting heart rate", "\(v) beats per minute")
                    }
                    if let hrv = sleep.hrvSdnn, let v = WorkoutValidation.safeDisplayInt(hrv, min: 0, max: 1000) {
                        metricRow("HRV (SDNN)", "\(v) ms", "Heart rate variability", "\(v) milliseconds")
                    }
                    Text("Short sleep never lowers your food.")
                        .typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textMuted)
                } else { Text("No sleep recorded.").foregroundStyle(HarvestTheme.textMuted) }
            }
            Section("Log a workout") {
                Picker("Type", selection: $s.modality) {
                    ForEach(WorkoutModality.allCases, id: \.self) { Text(Self.title($0)).tag($0) }
                }
                Stepper("\(s.minutes) min", value: $s.minutes, in: 5...300, step: 5)
                    .accessibilityLabel("Workout duration").accessibilityValue("\(s.minutes) minutes")
                TextField("Active kcal (optional)", text: $s.kcal).accessibilityLabel("Active calories, optional")
                if let err = s.kcalError {
                    Text(err).typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.redInk)
                        .accessibilityLabel("Error: \(err)")
                }
                Button("Log workout") {
                    switch WorkoutValidation.parseActiveKcal(s.kcal) {
                    case .success(let v):
                        s.kcalError = nil; s.kcal = ""
                        Task { await model.logWorkout(modality: s.modality, minutes: s.minutes, kcal: v) }
                    case .failure(let err): s.kcalError = err.description
                    }
                }.buttonStyle(PillButtonStyle()).accessibilityHint("Saves this workout to your JADOS log")
            }
            Section("Recent workouts") {
                if model.snapshot.workouts.isEmpty {
                    Text("None in the last week.").foregroundStyle(HarvestTheme.textMuted)
                }
                ForEach(model.snapshot.workouts) { w in
                    let dateText = w.start.formatted(date: .abbreviated, time: .shortened)
                    let mins = WorkoutValidation.safeDisplayInt(w.minutes, min: 0, max: WorkoutValidation.maxMinutes) ?? 0
                    let active = w.activeKcal.flatMap { WorkoutValidation.safeDisplayInt($0, min: 0, max: Int(WorkoutValidation.maxKcal)) }
                    AdaptiveRow(spacing: HarvestTheme.S.xs) {
                        VStack(alignment: .leading) {
                            Text(Self.title(w.modality)).typeStyle(HarvestTheme.T.labelMd)
                            Text(dateText).typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textMuted)
                        }
                    } trailing: {
                        Text(Self.workoutDetail(w)).typeStyle(HarvestTheme.T.bodySm).monospacedDigit()
                    }.accessibilityElement(children: .ignore).accessibilityLabel(HarvestAccessibility.workoutRowSummary(
                        modalityTitle: Self.title(w.modality), dateText: dateText, minutes: mins, activeKcal: active))
                }
            }
        }.harvestNav(navTitle, settings: model).signInSheet($s.showSignIn, model: model)
    }
    private func metricRow(_ label: String, _ value: String, _ a11yLabel: String, _ a11yValue: String) -> some View {
        LabeledContent(label, value: value).accessibilityElement(children: .ignore)
            .accessibilityLabel(a11yLabel).accessibilityValue(a11yValue)
    }
    static func workoutDetail(_ w: WorkoutRecord) -> String {
        let mins = WorkoutValidation.safeDisplayInt(w.minutes, min: 0, max: WorkoutValidation.maxMinutes) ?? 0
        if let kcal = w.activeKcal, let v = WorkoutValidation.safeDisplayInt(kcal, min: 0, max: Int(WorkoutValidation.maxKcal)) {
            return "\(mins) min · \(v) kcal"
        }
        return "\(mins) min"
    }
    static func title(_ m: WorkoutModality) -> String {
        switch m {
        case .strength: "Strength"; case .endurance: "Endurance"; case .hiit: "HIIT"; case .recovery: "Recovery"; case .other: "Other"
        }
    }
    static func hours(_ minutes: Double) -> String? {
        guard let m = WorkoutValidation.safeDisplayInt(minutes, min: 0, max: 24 * 60) else { return nil }
        return "\(m / 60) h \(m % 60) min"
    }
}
