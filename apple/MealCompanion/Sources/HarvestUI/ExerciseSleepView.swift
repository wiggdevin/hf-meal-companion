import SwiftUI
import MealCore

/// Workouts and sleep from Apple Health (iPhone and Watch), plus manual workout entry anywhere.
public struct ExerciseSleepView: SwiftUI.View {
    @Bindable var model: CompanionModel
    @State private var modality: WorkoutModality = .strength
    @State private var minutes = 45
    @State private var kcal = ""
    @State private var kcalError: String?
    @State private var showSignIn = false

    public init(model: CompanionModel) { self.model = model }

    public var body: some SwiftUI.View {
        List {
            if model.sessionNeedsReauth {
                Section {
                    ReauthPromptBanner(pendingCount: model.pendingCount) {
                        showSignIn = true
                    }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                }
            }
            if !model.conflictMutations.isEmpty {
                Section {
                    ConflictPromptBanner(model: model)
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                }
            }
            Section("Apple Health") {
                if model.health.isAvailable {
                    Button {
                        Task { await model.requestHealthAccess() }
                    } label: {
                        SwiftUI.Text("Allow Apple Health access")
                            .accessibleTouchTarget()
                    }
                    .accessibilityHint("Requests permission to read workouts and sleep from Apple Health")
                    Button {
                        Task { await model.syncHealth() }
                    } label: {
                        SwiftUI.Text("Sync now")
                            .accessibleTouchTarget()
                    }
                    .accessibilityHint("Syncs recent Apple Health workouts and sleep to JADOS")
                } else {
                    SwiftUI.Text("Apple Health is on iPhone and Apple Watch. On this Mac, log workouts by hand.")
                        .foregroundStyle(HarvestTheme.textMuted)
                }
                if let status = model.healthStatus {
                    SwiftUI.Text(status).typeStyle(HarvestTokens.Typography.bodySm).foregroundStyle(HarvestTheme.textSecondary)
                }
            }
            Section("Last night") {
                if let sleep = model.snapshot.sleep, let asleep = sleep.asleepMinutes,
                   let asleepText = Self.hours(asleep) {
                    LabeledContent("Asleep", value: asleepText)
                        .accessibilityElement(children: .combine)
                    if let inBed = sleep.inBedMinutes, let inBedText = Self.hours(inBed) {
                        LabeledContent("In bed", value: inBedText)
                            .accessibilityElement(children: .combine)
                    }
                    if let rhr = sleep.restingHeartRate, let rhrInt = WorkoutValidation.safeDisplayInt(rhr, min: 0, max: 300) {
                        LabeledContent("Resting heart rate", value: "\(rhrInt) bpm")
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel("Resting heart rate")
                            .accessibilityValue("\(rhrInt) beats per minute")
                    }
                    if let hrv = sleep.hrvSdnn, let hrvInt = WorkoutValidation.safeDisplayInt(hrv, min: 0, max: 1000) {
                        LabeledContent("HRV (SDNN)", value: "\(hrvInt) ms")
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel("Heart rate variability")
                            .accessibilityValue("\(hrvInt) milliseconds")
                    }
                    SwiftUI.Text("Short sleep never lowers your food.")
                        .typeStyle(HarvestTokens.Typography.bodySm).foregroundStyle(HarvestTheme.textMuted)
                } else {
                    SwiftUI.Text("No sleep recorded.").foregroundStyle(HarvestTheme.textMuted)
                }
            }
            Section("Log a workout") {
                Picker("Type", selection: $modality) {
                    ForEach(WorkoutModality.allCases, id: \.self) { SwiftUI.Text(Self.title($0)).tag($0) }
                }
                Stepper("\(minutes) min", value: $minutes, in: 5...300, step: 5)
                    .accessibilityLabel("Workout duration")
                    .accessibilityValue("\(minutes) minutes")
                TextField("Active kcal (optional)", text: $kcal)
                    .accessibilityLabel("Active calories, optional")
                if let kcalError {
                    SwiftUI.Text(kcalError)
                        .typeStyle(HarvestTokens.Typography.bodySm)
                        .foregroundStyle(HarvestTheme.redInk)
                        .accessibilityLabel("Error: \(kcalError)")
                }
                Button("Log workout") {
                    switch WorkoutValidation.parseActiveKcal(kcal) {
                    case .success(let validKcal):
                        kcalError = nil
                        Task { await model.logWorkout(modality: modality, minutes: minutes, kcal: validKcal) }
                        kcal = ""
                    case .failure(let error):
                        kcalError = error.description
                    }
                }
                .buttonStyle(PillButtonStyle())
                .accessibilityHint("Saves this workout to your JADOS log")
            }
            Section("Recent workouts") {
                if model.snapshot.workouts.isEmpty {
                    SwiftUI.Text("None in the last week.").foregroundStyle(HarvestTheme.textMuted)
                }
                ForEach(model.snapshot.workouts) { workout in
                    let dateText = workout.start.formatted(date: .abbreviated, time: .shortened)
                    let mins = WorkoutValidation.safeDisplayInt(workout.minutes, min: 0, max: WorkoutValidation.maxMinutes) ?? 0
                    let activeKcal = workout.activeKcal.flatMap {
                        WorkoutValidation.safeDisplayInt($0, min: 0, max: Int(WorkoutValidation.maxKcal))
                    }
                    AdaptiveRow(spacing: HarvestTheme.S.xs) {
                        VStack(alignment: .leading) {
                            SwiftUI.Text(Self.title(workout.modality)).typeStyle(HarvestTokens.Typography.labelMd)
                            SwiftUI.Text(dateText)
                                .typeStyle(HarvestTokens.Typography.bodySm).foregroundStyle(HarvestTheme.textMuted)
                        }
                    } trailing: {
                        SwiftUI.Text(Self.workoutDetail(workout))
                            .typeStyle(HarvestTokens.Typography.bodySm).monospacedDigit()
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(
                        HarvestAccessibility.workoutRowSummary(
                            modalityTitle: Self.title(workout.modality),
                            dateText: dateText,
                            minutes: mins,
                            activeKcal: activeKcal
                        )
                    )
                }
            }
        }
        #if os(iOS)
        .navigationTitle("Activity")
        .toolbarTitleDisplayMode(.inline)
        #else
        .navigationTitle("Exercise & Sleep")
        #endif
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                SettingsToolbarButton(model: model)
            }
        }
        .sheet(isPresented: $showSignIn) {
            SignInView(
                model: model,
                dismissLabel: "Cancel",
                onDismiss: { showSignIn = false },
                onSignedIn: { showSignIn = false }
            )
        }
    }

    static func workoutDetail(_ workout: WorkoutRecord) -> String {
        let mins = WorkoutValidation.safeDisplayInt(workout.minutes, min: 0, max: WorkoutValidation.maxMinutes) ?? 0
        if let kcal = workout.activeKcal,
           let kcalInt = WorkoutValidation.safeDisplayInt(kcal, min: 0, max: Int(WorkoutValidation.maxKcal)) {
            return "\(mins) min · \(kcalInt) kcal"
        }
        return "\(mins) min"
    }

    static func title(_ modality: WorkoutModality) -> String {
        switch modality {
        case .strength: "Strength"
        case .endurance: "Endurance"
        case .hiit: "HIIT"
        case .recovery: "Recovery"
        case .other: "Other"
        }
    }

    static func hours(_ minutes: Double) -> String? {
        guard let m = WorkoutValidation.safeDisplayInt(minutes, min: 0, max: 24 * 60) else { return nil }
        return "\(m / 60) h \(m % 60) min"
    }
}
