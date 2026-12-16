import SwiftUI
import MealCore
import MealAPI

/// Pure, testable form state for Step 1 of JADOS onboarding.
/// Starts empty / unselected with zero invented defaults and preserves exact entered
/// measurement values across US <-> Metric unit toggles without silent rounding jumps.
public struct OnboardingBasicsDraft: Sendable, Hashable {
    private struct HeightSeed: Sendable, Hashable {
        var isMetric: Bool
        var feetText: String
        var inchesText: String
        var cmText: String
        var exactCm: Double
    }

    private struct WeightSeed: Sendable, Hashable {
        var isMetric: Bool
        var lbText: String
        var kgText: String
        var exactKg: Double
    }

    private static let kgPerLb = 0.45359237

    public var birthDate: Date?
    public var sex: ProfileSex?
    public private(set) var useMetric: Bool
    public var heightFeet: String {
        didSet {
            if !isApplyingUnitToggle, heightFeet != oldValue, heightSeed?.isMetric == false {
                heightSeed = nil
            }
        }
    }
    public var heightInches: String {
        didSet {
            if !isApplyingUnitToggle, heightInches != oldValue, heightSeed?.isMetric == false {
                heightSeed = nil
            }
        }
    }
    public var heightCmText: String {
        didSet {
            if !isApplyingUnitToggle, heightCmText != oldValue, heightSeed?.isMetric == true {
                heightSeed = nil
            }
        }
    }
    public var weightLbText: String {
        didSet {
            if !isApplyingUnitToggle, weightLbText != oldValue, weightSeed?.isMetric == false {
                weightSeed = nil
            }
        }
    }
    public var weightKgText: String {
        didSet {
            if !isApplyingUnitToggle, weightKgText != oldValue, weightSeed?.isMetric == true {
                weightSeed = nil
            }
        }
    }
    public var activityLevel: ProfileActivityLevel?
    public var goal: ProfileGoal?
    public var goalRateBpWeek: Int?
    public var trainingWeekdays: Set<Int>

    private var heightSeed: HeightSeed?
    private var weightSeed: WeightSeed?
    private var isApplyingUnitToggle = false

    public init(
        birthDate: Date? = nil,
        sex: ProfileSex? = nil,
        useMetric: Bool = false,
        heightFeet: String = "",
        heightInches: String = "",
        heightCmText: String = "",
        weightLbText: String = "",
        weightKgText: String = "",
        activityLevel: ProfileActivityLevel? = nil,
        goal: ProfileGoal? = nil,
        goalRateBpWeek: Int? = nil,
        trainingWeekdays: Set<Int> = []
    ) {
        self.birthDate = birthDate
        self.sex = sex
        self.useMetric = useMetric
        self.heightFeet = heightFeet
        self.heightInches = heightInches
        self.heightCmText = heightCmText
        self.weightLbText = weightLbText
        self.weightKgText = weightKgText
        self.activityLevel = activityLevel
        self.goal = goal
        self.goalRateBpWeek = goalRateBpWeek
        self.trainingWeekdays = trainingWeekdays
    }

    public func isAdult(referenceDate: Date = Date()) -> Bool {
        guard let birthDate else { return false }
        return AgeGate.isAdult(birthDate: birthDate, on: referenceDate)
    }

    public var computedHeightCm: Double? {
        if useMetric {
            if let seed = heightSeed, seed.isMetric, heightCmText == seed.cmText {
                return seed.exactCm
            }
            guard let cm = Double(heightCmText.trimmingCharacters(in: .whitespacesAndNewlines)),
                  cm.isFinite, (50...260).contains(cm) else { return nil }
            return cm
        }
        if let seed = heightSeed, !seed.isMetric,
           heightFeet == seed.feetText, heightInches == seed.inchesText {
            return seed.exactCm
        }
        let ftRaw = heightFeet.trimmingCharacters(in: .whitespacesAndNewlines)
        let inRaw = heightInches.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !ftRaw.isEmpty || !inRaw.isEmpty else { return nil }
        let ft: Double
        if ftRaw.isEmpty {
            ft = 0
        } else {
            guard let parsed = Double(ftRaw), parsed.isFinite, parsed >= 0 else { return nil }
            ft = parsed
        }
        let inch: Double
        if inRaw.isEmpty {
            inch = 0
        } else {
            guard let parsed = Double(inRaw), parsed.isFinite, parsed >= 0 else { return nil }
            inch = parsed
        }
        let totalCm = ((ft * 12.0) + inch) * 2.54
        guard totalCm.isFinite, (50...260).contains(totalCm) else { return nil }
        return totalCm
    }

    public var computedWeightKg: Double? {
        if useMetric {
            if let seed = weightSeed, seed.isMetric, weightKgText == seed.kgText {
                return seed.exactKg
            }
            guard let kg = Double(weightKgText.trimmingCharacters(in: .whitespacesAndNewlines)),
                  kg.isFinite, (20...400).contains(kg) else { return nil }
            return kg
        }
        if let seed = weightSeed, !seed.isMetric, weightLbText == seed.lbText {
            return seed.exactKg
        }
        guard let lb = Double(weightLbText.trimmingCharacters(in: .whitespacesAndNewlines)),
              lb.isFinite, lb > 0 else { return nil }
        let kg = lb * Self.kgPerLb
        guard kg.isFinite, (20...400).contains(kg) else { return nil }
        return kg
    }

    public var resolvedGoalRateBpWeek: Int? {
        guard let goal else { return nil }
        if goal.ratePresetsBpWeek.count == 1 {
            return goal.ratePresetsBpWeek.first
        }
        guard let goalRateBpWeek, goal.ratePresetsBpWeek.contains(goalRateBpWeek) else {
            return nil
        }
        return goalRateBpWeek
    }

    public func canContinue(referenceDate: Date = Date()) -> Bool {
        isAdult(referenceDate: referenceDate)
            && sex != nil
            && computedHeightCm != nil
            && computedWeightKg != nil
            && activityLevel != nil
            && goal != nil
            && resolvedGoalRateBpWeek != nil
    }

    public mutating func setUseMetric(_ nextMetric: Bool) {
        guard nextMetric != useMetric else { return }
        isApplyingUnitToggle = true
        defer { isApplyingUnitToggle = false }

        // Height conversion / exact restoration
        if nextMetric {
            if let seed = heightSeed, !seed.isMetric,
               heightFeet == seed.feetText, heightInches == seed.inchesText {
                heightCmText = seed.cmText
                heightSeed = HeightSeed(
                    isMetric: true,
                    feetText: seed.feetText,
                    inchesText: seed.inchesText,
                    cmText: seed.cmText,
                    exactCm: seed.exactCm
                )
            } else if let exactCm = computedHeightCm {
                let cmStr = Self.formatCleanDecimal(exactCm, maxDecimals: 1)
                let origFt = heightFeet
                let origIn = heightInches
                heightCmText = cmStr
                heightSeed = HeightSeed(
                    isMetric: true,
                    feetText: origFt,
                    inchesText: origIn,
                    cmText: cmStr,
                    exactCm: exactCm
                )
            } else {
                heightSeed = nil
                if heightFeet.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    && heightInches.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    heightCmText = ""
                }
            }
        } else {
            if let seed = heightSeed, seed.isMetric, heightCmText == seed.cmText {
                heightFeet = seed.feetText
                heightInches = seed.inchesText
                heightSeed = HeightSeed(
                    isMetric: false,
                    feetText: seed.feetText,
                    inchesText: seed.inchesText,
                    cmText: seed.cmText,
                    exactCm: seed.exactCm
                )
            } else if let exactCm = computedHeightCm {
                let totalInches = exactCm / 2.54
                var feet = Int((totalInches / 12.0).rounded(.down))
                var inches = ((totalInches - Double(feet) * 12.0) * 10.0).rounded() / 10.0
                if inches >= 12.0 {
                    feet += 1
                    inches = 0
                }
                let ftStr = String(feet)
                let inStr = Self.formatCleanDecimal(inches, maxDecimals: 1)
                let origCm = heightCmText
                heightFeet = ftStr
                heightInches = inStr
                heightSeed = HeightSeed(
                    isMetric: false,
                    feetText: ftStr,
                    inchesText: inStr,
                    cmText: origCm,
                    exactCm: exactCm
                )
            } else {
                heightSeed = nil
                if heightCmText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    heightFeet = ""
                    heightInches = ""
                }
            }
        }

        // Weight conversion / exact restoration
        if nextMetric {
            if let seed = weightSeed, !seed.isMetric, weightLbText == seed.lbText {
                weightKgText = seed.kgText
                weightSeed = WeightSeed(
                    isMetric: true,
                    lbText: seed.lbText,
                    kgText: seed.kgText,
                    exactKg: seed.exactKg
                )
            } else if let exactKg = computedWeightKg {
                let kgStr = Self.formatCleanDecimal(exactKg, maxDecimals: 1)
                let origLb = weightLbText
                weightKgText = kgStr
                weightSeed = WeightSeed(
                    isMetric: true,
                    lbText: origLb,
                    kgText: kgStr,
                    exactKg: exactKg
                )
            } else {
                weightSeed = nil
                if weightLbText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    weightKgText = ""
                }
            }
        } else {
            if let seed = weightSeed, seed.isMetric, weightKgText == seed.kgText {
                weightLbText = seed.lbText
                weightSeed = WeightSeed(
                    isMetric: false,
                    lbText: seed.lbText,
                    kgText: seed.kgText,
                    exactKg: seed.exactKg
                )
            } else if let exactKg = computedWeightKg {
                let lbVal = exactKg / Self.kgPerLb
                let lbStr = Self.formatCleanDecimal(lbVal, maxDecimals: 1)
                let origKg = weightKgText
                weightLbText = lbStr
                weightSeed = WeightSeed(
                    isMetric: false,
                    lbText: lbStr,
                    kgText: origKg,
                    exactKg: exactKg
                )
            } else {
                weightSeed = nil
                if weightKgText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    weightLbText = ""
                }
            }
        }

        useMetric = nextMetric
    }

    private static func formatCleanDecimal(_ value: Double, maxDecimals: Int) -> String {
        let factor = pow(10.0, Double(maxDecimals))
        let rounded = (value * factor).rounded() / factor
        if rounded.truncatingRemainder(dividingBy: 1) == 0 {
            return String(Int(rounded))
        }
        var text = String(format: "%.\(maxDecimals)f", rounded)
        while text.contains(".") && (text.hasSuffix("0") || text.hasSuffix(".")) {
            text.removeLast()
        }
        return text
    }
}

/// Smooth 3-step native JADOS Onboarding:
/// 1. Basics & 18+ Check -> POST /api/targets (derive)
/// 2. Pick Your JADOS Tribe (Sweet vs Salty + handle/city + opt-in Flex Chips) -> PUT /api/social/profile
/// 3. Apple Health Connect (authorizeHealth + syncHealth) or Skip -> Live Today
public struct OnboardingView: SwiftUI.View {
    private enum Step: Int, CaseIterable {
        case basics = 1
        case tribe = 2
        case health = 3
    }

    @Bindable var model: CompanionModel
    private let onFinished: (() -> Void)?

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var step: Step = .basics
    @State private var draft = OnboardingBasicsDraft()
    @State private var targetRequestId = UUID().uuidString.lowercased()

    // Step 2: Tribe & Social
    @State private var tribe: JadasTribe?
    @State private var handle = ""
    @State private var displayName = ""
    @State private var city = ""
    @State private var flexChips = SocialFlexChipsConfig()

    @State private var isSaving = false
    @State private var errorMessage: String?
    @State private var infoMessage: String?

    public init(model: CompanionModel, onFinished: (() -> Void)? = nil) {
        self.model = model
        self.onFinished = onFinished
    }

    private var isAdult: Bool {
        draft.isAdult()
    }

    private var canContinueBasics: Bool {
        draft.canContinue()
    }

    public var body: some SwiftUI.View {
        ScrollView {
            VStack(alignment: .leading, spacing: HarvestTheme.S.xl) {
                progressHeader
                if let infoMessage { StatusBanner(infoMessage, tone: .info) }
                if let errorMessage { StatusBanner(errorMessage, tone: .error) }

                switch step {
                case .basics:
                    basicsStep
                case .tribe:
                    tribeStep
                case .health:
                    healthStep
                }
            }
            .padding(HarvestTheme.S.xl)
            .frame(maxWidth: 560, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(HarvestTheme.ground.ignoresSafeArea())
        .navigationTitle("JADOS Setup")
        #if os(iOS)
        .toolbarTitleDisplayMode(.inline)
        #endif
        .onAppear {
            model.beginOnboarding()
        }
        .onChange(of: draft.goal) { _, nextGoal in
            guard let nextGoal else {
                draft.goalRateBpWeek = nil
                return
            }
            if nextGoal.ratePresetsBpWeek.count == 1 {
                draft.goalRateBpWeek = nextGoal.ratePresetsBpWeek.first
            } else if let current = draft.goalRateBpWeek, !nextGoal.ratePresetsBpWeek.contains(current) {
                draft.goalRateBpWeek = nil
            }
        }
    }

    private var progressHeader: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
            AdaptiveRow(spacing: HarvestTheme.S.sm) {
                Eyebrow("Just A Dash Of Sugar · Step \(step.rawValue) of 3")
            } trailing: {
                if step == .basics {
                    Button {
                        model.dismissOnboarding()
                        onFinished?()
                    } label: {
                        SwiftUI.Text("Skip")
                            .typeStyle(HarvestTokens.Typography.labelMd)
                            .foregroundStyle(HarvestTheme.textMuted)
                            .accessibleTouchTarget()
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Skips setup for now and opens Today")
                }
            }
            HStack(spacing: HarvestTheme.S.xs) {
                ForEach(Step.allCases, id: \.rawValue) { item in
                    Capsule()
                        .fill(item.rawValue <= step.rawValue ? HarvestTheme.ink : HarvestTheme.recess)
                        .frame(height: 5)
                }
            }
            .accessibilityHidden(true)
        }
    }

    // MARK: - Step 1: Basics & 18+ Check

    private var basicsStep: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.lg) {
            VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                SwiftUI.Text("Tell JADOS about you")
                    .typeStyle(HarvestTokens.Typography.displayMd)
                    .foregroundStyle(HarvestTheme.ink)
                    .accessibilityAddTraits(.isHeader)
                SwiftUI.Text("Used once to compute your server-authoritative calorie and macro revision. Must be 18+.")
                    .typeStyle(HarvestTokens.Typography.bodyMd)
                    .foregroundStyle(HarvestTheme.textSecondary)
            }

            VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                Eyebrow("Birth date (18+ required)")
                DatePicker(
                    "Birth date",
                    selection: Binding(
                        get: { draft.birthDate ?? Date() },
                        set: { draft.birthDate = $0 }
                    ),
                    in: ...Date(),
                    displayedComponents: .date
                )
                .labelsHidden()
                .accessibilityLabel("Birth date")
                if draft.birthDate == nil {
                    SwiftUI.Text("Select your birth date to verify 18+ eligibility.")
                        .typeStyle(HarvestTokens.Typography.bodySm)
                        .foregroundStyle(HarvestTheme.textMuted)
                } else if !isAdult {
                    StatusBanner("JADOS targets and community features are strictly 18+.", tone: .warning)
                }

                Eyebrow("Sex for BMR equation")
                Picker("Sex", selection: $draft.sex) {
                    ForEach(ProfileSex.allCases) { item in
                        SwiftUI.Text(item.title).tag(Optional(item))
                    }
                }
                .pickerStyle(.segmented)

                AdaptiveRow(spacing: HarvestTheme.S.sm) {
                    Eyebrow("Measurements")
                } trailing: {
                    Picker(
                        "Units",
                        selection: Binding(
                            get: { draft.useMetric },
                            set: { draft.setUseMetric($0) }
                        )
                    ) {
                        SwiftUI.Text("US (ft / lb)").tag(false)
                        SwiftUI.Text("Metric (cm / kg)").tag(true)
                    }
                    .pickerStyle(.segmented)
                    .frame(maxWidth: dynamicTypeSize.isAccessibilitySize ? .infinity : 220)
                }

                if draft.useMetric {
                    AdaptiveStack(spacing: HarvestTheme.S.md) {
                        labeledField("Height (cm)", placeholder: "e.g. 173", text: $draft.heightCmText)
                        labeledField("Weight (kg)", placeholder: "e.g. 75", text: $draft.weightKgText)
                    }
                } else {
                    AdaptiveStack(spacing: HarvestTheme.S.md) {
                        labeledField("Feet", placeholder: "ft", text: $draft.heightFeet)
                        labeledField("Inches", placeholder: "in", text: $draft.heightInches)
                        labeledField("Weight (lb)", placeholder: "lb", text: $draft.weightLbText)
                    }
                }

                Eyebrow("Activity level")
                ForEach(ProfileActivityLevel.allCases) { level in
                    let isSelected = draft.activityLevel == level
                    Button {
                        draft.activityLevel = level
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                SwiftUI.Text(level.title)
                                    .typeStyle(HarvestTokens.Typography.labelMd)
                                    .foregroundStyle(HarvestTheme.ink)
                                SwiftUI.Text(level.detail)
                                    .typeStyle(HarvestTokens.Typography.bodySm)
                                    .foregroundStyle(HarvestTheme.textMuted)
                            }
                            Spacer()
                            Image(systemName: isSelected ? "checkmark.circle.fill" : "circle")
                                .foregroundStyle(isSelected ? HarvestTheme.teal : HarvestTheme.textFaint)
                                .accessibilityHidden(true)
                        }
                        .padding(HarvestTheme.S.md)
                        .frame(minHeight: HarvestTheme.S.touchTarget)
                        .background(
                            isSelected ? HarvestTheme.recess : HarvestTheme.field,
                            in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous)
                        )
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .combine)
                    .accessibilityValue(isSelected ? "Selected" : "Not selected")
                    .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : [.isButton])
                }

                Eyebrow("Goal")
                let goalColumns = dynamicTypeSize.isAccessibilitySize
                    ? [GridItem(.flexible())]
                    : [GridItem(.flexible()), GridItem(.flexible())]
                LazyVGrid(columns: goalColumns, spacing: HarvestTheme.S.sm) {
                    ForEach(ProfileGoal.allCases) { item in
                        let isSelected = draft.goal == item
                        Button {
                            draft.goal = item
                        } label: {
                            SwiftUI.Text(item.title)
                                .typeStyle(HarvestTokens.Typography.labelMd)
                                .padding(.horizontal, HarvestTheme.S.sm)
                                .frame(maxWidth: .infinity, minHeight: HarvestTheme.S.touchTarget)
                                .foregroundStyle(isSelected ? HarvestTheme.ground : HarvestTheme.ink)
                                .background(
                                    isSelected ? HarvestTheme.ink : HarvestTheme.recess,
                                    in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous)
                                )
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityValue(isSelected ? "Selected" : "Not selected")
                        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : [.isButton])
                    }
                }

                if let selectedGoal = draft.goal, selectedGoal.ratePresetsBpWeek.count > 1 {
                    Eyebrow("Weekly pace")
                    Picker("Pace", selection: $draft.goalRateBpWeek) {
                        ForEach(selectedGoal.ratePresetsBpWeek, id: \.self) { bp in
                            SwiftUI.Text(Self.paceLabel(bp)).tag(Optional(bp))
                        }
                    }
                    .pickerStyle(.segmented)
                }

                Eyebrow("Training days (optional)")
                let dayColumns = dynamicTypeSize.isAccessibilitySize
                    ? [GridItem(.adaptive(minimum: 72), spacing: HarvestTheme.S.xs)]
                    : Array(repeating: GridItem(.flexible(), spacing: HarvestTheme.S.xs), count: 7)
                LazyVGrid(columns: dayColumns, spacing: HarvestTheme.S.xs) {
                    ForEach(0..<7, id: \.self) { day in
                        let selected = draft.trainingWeekdays.contains(day)
                        Button {
                            if selected { draft.trainingWeekdays.remove(day) }
                            else { draft.trainingWeekdays.insert(day) }
                        } label: {
                            SwiftUI.Text(Self.weekdayShort(day))
                                .typeStyle(HarvestTokens.Typography.bodySm)
                                .frame(maxWidth: .infinity, minHeight: HarvestTheme.S.touchTarget)
                                .foregroundStyle(selected ? HarvestTheme.ground : HarvestTheme.ink)
                                .background(selected ? HarvestTheme.ink : HarvestTheme.recess, in: Capsule())
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(HarvestAccessibility.weekdayFullName(day))
                        .accessibilityValue(selected ? "Training day" : "Rest day")
                        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : [.isButton])
                    }
                }
            }
            .harvestCard()

            Button {
                Task { await submitBasics() }
            } label: {
                HStack(spacing: HarvestTheme.S.sm) {
                    if isSaving { ProgressView().tint(HarvestTheme.ground).controlSize(.small).accessibilityHidden(true) }
                    SwiftUI.Text(isSaving ? "Calculating Targets…" : "Continue & Set Targets")
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(PillButtonStyle(prominent: canContinueBasics))
            .disabled(isSaving || !canContinueBasics)
        }
    }

    // MARK: - Step 2: Pick Your JADOS Tribe

    private var tribeStep: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.lg) {
            VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                SwiftUI.Text("Pick your JADOS Tribe")
                    .typeStyle(HarvestTokens.Typography.displayMd)
                    .foregroundStyle(HarvestTheme.ink)
                    .accessibilityAddTraits(.isHeader)
                SwiftUI.Text("Sweet or Salty? Customize your community handle and choose what optional Flex Chips to share.")
                    .typeStyle(HarvestTokens.Typography.bodyMd)
                    .foregroundStyle(HarvestTheme.textSecondary)
            }

            VStack(spacing: HarvestTheme.S.md) {
                ForEach(JadasTribe.allCases) { option in
                    let selected = tribe == option
                    Button {
                        tribe = option
                    } label: {
                        HStack(spacing: HarvestTheme.S.md) {
                            Image(systemName: option == .sweet ? "sparkles" : "flame.fill")
                                .font(.title2)
                                .foregroundStyle(option == .sweet ? HarvestTheme.clay : HarvestTheme.tealLink)
                                .frame(width: 44, height: 44)
                                .background(option == .sweet ? HarvestTheme.clayWash : HarvestTheme.recess, in: Circle())
                                .accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 2) {
                                SwiftUI.Text(option.title)
                                    .typeStyle(HarvestTokens.Typography.headingSm)
                                    .foregroundStyle(HarvestTheme.ink)
                                SwiftUI.Text(option.subtitle)
                                    .typeStyle(HarvestTokens.Typography.bodyMd)
                                    .foregroundStyle(HarvestTheme.textSecondary)
                            }
                            Spacer()
                            Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                                .foregroundStyle(selected ? HarvestTheme.ink : HarvestTheme.textFaint)
                                .accessibilityHidden(true)
                        }
                        .padding(HarvestTheme.S.lg)
                        .frame(minHeight: HarvestTheme.S.touchTarget)
                        .background(
                            selected ? HarvestTheme.recess : HarvestTheme.ground,
                            in: RoundedRectangle(cornerRadius: HarvestTheme.R.lg, style: .continuous)
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: HarvestTheme.R.lg, style: .continuous)
                                .strokeBorder(selected ? HarvestTheme.ink : HarvestTheme.hairline, lineWidth: selected ? 2 : 1)
                        )
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .combine)
                    .accessibilityValue(selected ? "Selected" : "Not selected")
                    .accessibilityAddTraits(selected ? [.isButton, .isSelected] : [.isButton])
                }
            }

            VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                Eyebrow("Your JADOS community profile")
                labeledField("Handle (3–24 a-z, 0-9, _)", text: $handle, numeric: false)
                labeledField("Display name (e.g. Alex Chen)", text: $displayName, numeric: false)
                labeledField("City (optional, e.g. LA)", text: $city, numeric: false)

                Divider()
                    .accessibilityHidden(true)
                Eyebrow("Opt-in Flex Chips (off by default)")
                Toggle("Weight milestone", isOn: $flexChips.showWeightMilestone)
                Toggle("Est. avg meal cost", isOn: $flexChips.showMealCost)
                Toggle("Active streak", isOn: $flexChips.showStreak)
            }
            .harvestCard()

            let canSubmitTribe = tribe != nil && (3...24).contains(SocialProfileUpdateDTO.sanitizeHandle(handle).count)
            Button {
                Task { await submitTribe() }
            } label: {
                HStack(spacing: HarvestTheme.S.sm) {
                    if isSaving { ProgressView().tint(HarvestTheme.ground).controlSize(.small).accessibilityHidden(true) }
                    SwiftUI.Text(isSaving ? "Saving Profile…" : "Save Tribe & Continue")
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(PillButtonStyle(prominent: canSubmitTribe))
            .disabled(isSaving || !canSubmitTribe)

            Button {
                errorMessage = nil
                infoMessage = nil
                withAnimation(HarvestAccessibility.animation(.easeInOut(duration: 0.2), reduceMotion: reduceMotion)) {
                    step = .health
                }
            } label: {
                SwiftUI.Text("Skip social setup for now")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(PillButtonStyle(prominent: false))
            .disabled(isSaving)
        }
    }

    // MARK: - Step 3: Apple Health Connect

    private var healthStep: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.lg) {
            VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                SwiftUI.Text("Connect Apple Health")
                    .typeStyle(HarvestTokens.Typography.displayMd)
                    .foregroundStyle(HarvestTheme.ink)
                    .accessibilityAddTraits(.isHeader)
                SwiftUI.Text("Sync workouts, sleep, steps and water automatically so JADOS adjusts your day.")
                    .typeStyle(HarvestTokens.Typography.bodyMd)
                    .foregroundStyle(HarvestTheme.textSecondary)
            }

            VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                if let targets = model.snapshot.targets {
                    Eyebrow("Your targets are ready")
                    let train = targets.resolved.training
                    let rest = targets.resolved.rest
                    SwiftUI.Text("Training day: \(Int(train.kcal.rounded())) kcal · P \(Int(train.protein.rounded())) g")
                        .typeStyle(HarvestTokens.Typography.labelMd)
                        .foregroundStyle(HarvestTheme.ink)
                        .accessibilityLabel("Training day: \(Int(train.kcal.rounded())) calories, \(Int(train.protein.rounded())) grams protein")
                    SwiftUI.Text("Rest day: \(Int(rest.kcal.rounded())) kcal · P \(Int(rest.protein.rounded())) g")
                        .typeStyle(HarvestTokens.Typography.bodySm)
                        .foregroundStyle(HarvestTheme.textSecondary)
                        .accessibilityLabel("Rest day: \(Int(rest.kcal.rounded())) calories, \(Int(rest.protein.rounded())) grams protein")
                    Divider()
                        .accessibilityHidden(true)
                }
                if let status = model.healthStatus {
                    StatusBanner(status, tone: .info)
                }
                if model.health.isAvailable {
                    Button {
                        Task { await connectHealthAndFinish() }
                    } label: {
                        HStack(spacing: HarvestTheme.S.sm) {
                            if isSaving { ProgressView().tint(HarvestTheme.ground).controlSize(.small).accessibilityHidden(true) }
                            Image(systemName: "heart.fill")
                                .accessibilityHidden(true)
                            SwiftUI.Text(isSaving ? "Connecting Apple Health…" : "Connect Apple Health & Sync")
                        }
                        .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(PillButtonStyle())
                    .disabled(isSaving)
                } else {
                    SwiftUI.Text("Apple Health is available on iPhone and Apple Watch. You can log workouts manually here anytime.")
                        .typeStyle(HarvestTokens.Typography.bodyMd)
                        .foregroundStyle(HarvestTheme.textSecondary)
                }
            }
            .harvestCard()

            Button {
                Task { await finishOnboarding() }
            } label: {
                SwiftUI.Text(model.health.isAvailable ? "Skip & Go to Today" : "Go to Today")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(PillButtonStyle(prominent: !model.health.isAvailable))
            .disabled(isSaving)
        }
    }

    // MARK: - Actions

    private func submitBasics() async {
        errorMessage = nil
        infoMessage = nil
        guard let birthDate = draft.birthDate else {
            errorMessage = "Select your birth date."
            return
        }
        guard isAdult else {
            errorMessage = "You must be 18 or older to use JADOS."
            return
        }
        guard let sex = draft.sex else {
            errorMessage = "Select your sex for the BMR calculation."
            return
        }
        guard let heightCm = draft.computedHeightCm, let weightKg = draft.computedWeightKg else {
            errorMessage = "Enter a valid height and weight."
            return
        }
        guard let activityLevel = draft.activityLevel else {
            errorMessage = "Select your activity level."
            return
        }
        guard let goal = draft.goal, let goalRateBpWeek = draft.resolvedGoalRateBpWeek else {
            errorMessage = "Select your goal and weekly pace."
            return
        }

        isSaving = true
        defer { isSaving = false }
        model.beginOnboarding()

        let birthYear = AgeGate.birthYear(from: birthDate)
        let dto = TargetDeriveRequestDTO(
            requestId: targetRequestId,
            effectiveFrom: CalendarDay(Date(), in: .current),
            latestWeighInKg: weightKg,
            trainingWeekdays: Array(draft.trainingWeekdays),
            settings: .init(
                sex: sex,
                birthYear: birthYear,
                heightCm: heightCm,
                weightKg: weightKg,
                bodyFatPct: nil,
                activityLevel: activityLevel,
                goal: goal,
                goalRateBpWeek: goalRateBpWeek
            )
        )

        do {
            _ = try await model.submitOnboardingTargets(dto)
            step = .tribe
        } catch let apiError as MealAPIError {
            if apiError.isAuthFailure {
                model.noteAPIError(apiError)
            }
            errorMessage = friendlyAPIError(apiError)
        } catch {
            errorMessage = UserErrorFormatter.format(error, fallback: "Couldn't save your profile. Try again.")
        }
    }

    private func submitTribe() async {
        errorMessage = nil
        infoMessage = nil
        guard let tribe else {
            errorMessage = "Pick Sweet or Salty (or tap Skip)."
            return
        }
        let cleanHandle = SocialProfileUpdateDTO.sanitizeHandle(handle)
        guard (3...24).contains(cleanHandle.count) else {
            errorMessage = "Enter a handle with 3–24 lowercase letters, numbers, or underscores (or tap Skip)."
            return
        }
        isSaving = true
        defer { isSaving = false }

        let birthDay = draft.birthDate.map { CalendarDay($0, in: .current).description }
        let update = SocialProfileUpdateDTO(
            handle: cleanHandle,
            displayName: displayName.isEmpty ? cleanHandle : displayName,
            bio: "",
            tribe: tribe,
            city: city.isEmpty ? nil : city,
            birthDate: birthDay,
            consents: flexChips
        )

        do {
            let api = try model.apiClient()
            let saved = try await api.upsertSocialProfile(update)
            model.updateCachedSocialProfile(saved)
            step = .health
        } catch let apiError as MealAPIError {
            if case .http(let status, _, _) = apiError, status == 404 {
                step = .health
                return
            }
            if apiError.isAuthFailure {
                model.noteAPIError(apiError)
            }
            errorMessage = friendlyAPIError(apiError)
        } catch {
            errorMessage = UserErrorFormatter.format(error, fallback: "Couldn't save your profile. Try again.")
        }
    }

    private func connectHealthAndFinish() async {
        isSaving = true
        await model.authorizeHealth()
        _ = await model.syncHealth()
        isSaving = false
        await finishOnboarding()
    }

    private func finishOnboarding() async {
        isSaving = true
        await model.finishOnboarding()
        isSaving = false
        onFinished?()
    }

    private func labeledField(_ title: String, placeholder: String = "", text: Binding<String>, numeric: Bool = true) -> some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
            Eyebrow(title, isHeader: false)
            TextField(placeholder, text: text)
                #if os(iOS)
                .keyboardType(numeric ? .decimalPad : .default)
                .textInputAutocapitalization(numeric ? .never : .words)
                #endif
                .autocorrectionDisabled()
                .foregroundStyle(HarvestTheme.ink)
                .padding(HarvestTheme.S.md)
                .frame(minHeight: HarvestTheme.S.touchTarget)
                .background(HarvestTheme.field, in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous)
                        .strokeBorder(HarvestTheme.hairline, lineWidth: 1)
                )
                .accessibilityLabel(title)
        }
    }

    private func friendlyAPIError(_ error: MealAPIError) -> String {
        error.userMessage(fallback: "Couldn't save your profile. Try again.")
    }

    private static func paceLabel(_ bp: Int) -> String {
        let pct = Double(bp) / 100.0
        return bp > 0 ? String(format: "+%.2g%%/wk", pct) : String(format: "%.2g%%/wk", pct)
    }

    private static func weekdayShort(_ day: Int) -> String {
        ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][max(0, min(6, day))]
    }
}
