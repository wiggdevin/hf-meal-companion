import SwiftUI
import MealCore

/// Workouts and sleep from Apple Health (iPhone and Watch), plus manual workout entry anywhere.
public struct ExerciseSleepView: SwiftUI.View {
    @Bindable var model: CompanionModel
    @State private var modality: WorkoutModality = .strength
    @State private var minutes = 45
    @State private var kcal = ""

    public init(model: CompanionModel) { self.model = model }

    public var body: some SwiftUI.View {
        List {
            Section("Apple Health") {
                if model.health.isAvailable {
                    Button("Allow Apple Health access") { Task { await model.requestHealthAccess() } }
                    Button("Sync now") { Task { await model.syncHealth() } }
                } else {
                    SwiftUI.Text("Apple Health is on iPhone and Apple Watch. On this Mac, log workouts by hand.")
                        .foregroundStyle(HarvestTheme.textMuted)
                }
                if let status = model.healthStatus {
                    SwiftUI.Text(status).typeStyle(HarvestTokens.Typography.bodySm).foregroundStyle(HarvestTheme.textSecondary)
                }
            }
            Section("Last night") {
                if let sleep = model.snapshot.sleep, let asleep = sleep.asleepMinutes {
                    LabeledContent("Asleep", value: Self.hours(asleep))
                    if let inBed = sleep.inBedMinutes { LabeledContent("In bed", value: Self.hours(inBed)) }
                    if let rhr = sleep.restingHeartRate { LabeledContent("Resting heart rate", value: "\(Int(rhr)) bpm") }
                    if let hrv = sleep.hrvSdnn { LabeledContent("HRV (SDNN)", value: "\(Int(hrv)) ms") }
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
                TextField("Active kcal (optional)", text: $kcal)
                Button("Log workout") {
                    Task { await model.logWorkout(modality: modality, minutes: minutes, kcal: Double(kcal)) }
                    kcal = ""
                }
                .buttonStyle(PillButtonStyle())
            }
            Section("Recent workouts") {
                if model.snapshot.workouts.isEmpty {
                    SwiftUI.Text("None in the last week.").foregroundStyle(HarvestTheme.textMuted)
                }
                ForEach(model.snapshot.workouts) { workout in
                    HStack {
                        VStack(alignment: .leading) {
                            SwiftUI.Text(Self.title(workout.modality)).typeStyle(HarvestTokens.Typography.labelMd)
                            SwiftUI.Text(workout.start.formatted(date: .abbreviated, time: .shortened))
                                .typeStyle(HarvestTokens.Typography.bodySm).foregroundStyle(HarvestTheme.textMuted)
                        }
                        Spacer()
                        SwiftUI.Text("\(Int(workout.minutes)) min" + (workout.activeKcal.map { " · \(Int($0)) kcal" } ?? ""))
                            .typeStyle(HarvestTokens.Typography.bodySm).monospacedDigit()
                    }
                }
            }
        }
        .navigationTitle("Exercise & Sleep")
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

    static func hours(_ minutes: Double) -> String {
        let m = Int(minutes.rounded())
        return "\(m / 60) h \(m % 60) min"
    }
}
