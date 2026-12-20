import SwiftUI
import MealCore
import MealAPI

public struct OnboardingBasicsDraft: Sendable, Hashable {
    private struct HeightSeed: Sendable, Hashable {
        var isMetric: Bool; var ft: String; var inch: String; var cm: String; var exactCm: Double
    }
    private struct WeightSeed: Sendable, Hashable {
        var isMetric: Bool; var lb: String; var kg: String; var exactKg: Double
    }
    private static let kgPerLb = 0.45359237
    public var birthDate: Date?; public var sex: ProfileSex?; public private(set) var useMetric: Bool
    public var heightFeet: String { didSet { clearHeight(oldValue, false, heightFeet) } }
    public var heightInches: String { didSet { clearHeight(oldValue, false, heightInches) } }
    public var heightCmText: String { didSet { clearHeight(oldValue, true, heightCmText) } }
    public var weightLbText: String { didSet { clearWeight(oldValue, false, weightLbText) } }
    public var weightKgText: String { didSet { clearWeight(oldValue, true, weightKgText) } }
    public var activityLevel: ProfileActivityLevel?; public var goal: ProfileGoal?; public var goalRateBpWeek: Int?
    public var trainingWeekdays: Set<Int>
    private var heightSeed: HeightSeed?; private var weightSeed: WeightSeed?; private var toggling = false
    public init(birthDate: Date? = nil, sex: ProfileSex? = nil, useMetric: Bool = false, heightFeet: String = "",
                heightInches: String = "", heightCmText: String = "", weightLbText: String = "", weightKgText: String = "",
                activityLevel: ProfileActivityLevel? = nil, goal: ProfileGoal? = nil, goalRateBpWeek: Int? = nil,
                trainingWeekdays: Set<Int> = []) {
        self.birthDate = birthDate; self.sex = sex; self.useMetric = useMetric
        self.heightFeet = heightFeet; self.heightInches = heightInches; self.heightCmText = heightCmText
        self.weightLbText = weightLbText; self.weightKgText = weightKgText; self.activityLevel = activityLevel
        self.goal = goal; self.goalRateBpWeek = goalRateBpWeek; self.trainingWeekdays = trainingWeekdays
    }
    private mutating func clearHeight(_ old: String, _ metric: Bool, _ cur: String) {
        if !toggling, cur != old, heightSeed?.isMetric == metric { heightSeed = nil }
    }
    private mutating func clearWeight(_ old: String, _ metric: Bool, _ cur: String) {
        if !toggling, cur != old, weightSeed?.isMetric == metric { weightSeed = nil }
    }
    public func isAdult(referenceDate: Date = Date()) -> Bool {
        birthDate.map { AgeGate.isAdult(birthDate: $0, on: referenceDate) } ?? false
    }
    public var resolvedGoalRateBpWeek: Int? {
        guard let goal else { return nil }
        let presets = goal.ratePresetsBpWeek
        return presets.count == 1 ? presets.first : goalRateBpWeek.flatMap { presets.contains($0) ? $0 : nil }
    }
    public func canContinue(referenceDate: Date = Date()) -> Bool {
        isAdult(referenceDate: referenceDate) && sex != nil && computedHeightCm != nil && computedWeightKg != nil
            && activityLevel != nil && goal != nil && resolvedGoalRateBpWeek != nil
    }
    public var computedHeightCm: Double? {
        if useMetric {
            if let s = heightSeed, s.isMetric, heightCmText == s.cm { return s.exactCm }
            return Self.parse(heightCmText, min: 50, max: 260)
        }
        if let s = heightSeed, !s.isMetric, heightFeet == s.ft, heightInches == s.inch { return s.exactCm }
        let f = heightFeet.trimmed, i = heightInches.trimmed
        guard !f.isEmpty || !i.isEmpty, let ft = f.isEmpty ? 0 : Self.parse(f, min: 0),
              let inch = i.isEmpty ? 0 : Self.parse(i, min: 0) else { return nil }
        let cm = ((ft * 12) + inch) * 2.54
        return (cm.isFinite && (50...260).contains(cm)) ? cm : nil
    }
    public var computedWeightKg: Double? {
        if useMetric {
            if let s = weightSeed, s.isMetric, weightKgText == s.kg { return s.exactKg }
            return Self.parse(weightKgText, min: 20, max: 400)
        }
        if let s = weightSeed, !s.isMetric, weightLbText == s.lb { return s.exactKg }
        guard let lb = Self.parse(weightLbText, min: 0), lb > 0 else { return nil }
        let kg = lb * Self.kgPerLb
        return (kg.isFinite && (20...400).contains(kg)) ? kg : nil
    }
    public mutating func setUseMetric(_ next: Bool) {
        guard next != useMetric else { return }
        toggling = true; defer { toggling = false }
        if let s = heightSeed, s.isMetric == !next, (next ? (heightFeet == s.ft && heightInches == s.inch) : heightCmText == s.cm) {
            if next { heightCmText = s.cm } else { heightFeet = s.ft; heightInches = s.inch }
            heightSeed = HeightSeed(isMetric: next, ft: s.ft, inch: s.inch, cm: s.cm, exactCm: s.exactCm)
        } else if let cm = computedHeightCm {
            if next {
                let s = Self.fmt(cm)
                heightSeed = HeightSeed(isMetric: true, ft: heightFeet, inch: heightInches, cm: s, exactCm: cm); heightCmText = s
            } else {
                let totIn = cm / 2.54; var ft = Int((totIn / 12).rounded(.down))
                var inch = ((totIn - Double(ft) * 12) * 10).rounded() / 10
                if inch >= 12 { ft += 1; inch = 0 }
                let f = String(ft), i = Self.fmt(inch)
                heightSeed = HeightSeed(isMetric: false, ft: f, inch: i, cm: heightCmText, exactCm: cm)
                heightFeet = f; heightInches = i
            }
        } else {
            heightSeed = nil
            if next, heightFeet.trimmed.isEmpty && heightInches.trimmed.isEmpty { heightCmText = "" }
            else if !next, heightCmText.trimmed.isEmpty { heightFeet = ""; heightInches = "" }
        }
        if let s = weightSeed, s.isMetric == !next, (next ? weightLbText == s.lb : weightKgText == s.kg) {
            if next { weightKgText = s.kg } else { weightLbText = s.lb }
            weightSeed = WeightSeed(isMetric: next, lb: s.lb, kg: s.kg, exactKg: s.exactKg)
        } else if let kg = computedWeightKg {
            let s = Self.fmt(next ? kg : kg / Self.kgPerLb)
            weightSeed = WeightSeed(isMetric: next, lb: next ? weightLbText : s, kg: next ? s : weightKgText, exactKg: kg)
            if next { weightKgText = s } else { weightLbText = s }
        } else {
            weightSeed = nil
            if next, weightLbText.trimmed.isEmpty { weightKgText = "" }
            else if !next, weightKgText.trimmed.isEmpty { weightLbText = "" }
        }
        useMetric = next
    }
    private static func parse(_ raw: String, min: Double, max: Double = .infinity) -> Double? {
        Double(raw.trimmed).flatMap { ($0.isFinite && $0 >= min && $0 <= max) ? $0 : nil }
    }
    private static func fmt(_ v: Double) -> String {
        let r = (v * 10).rounded() / 10
        return r.truncatingRemainder(dividingBy: 1) == 0 ? String(Int(r)) : String(format: "%.1f", r)
    }
}

public struct OnboardingView: View {
    private enum Step: Int, CaseIterable { case basics = 1, tribe = 2, health = 3 }
    private struct SocialDraft {
        var tribe: JadasTribe?; var handle = ""; var displayName = ""; var city = ""; var flexChips = SocialFlexChipsConfig()
    }
    private struct StepState {
        var step: Step = .basics; var draft = OnboardingBasicsDraft(); var social = SocialDraft()
        var targetRequestId = UUID().uuidString.lowercased(); var isSaving = false
        var errorMessage: String?; var infoMessage: String?
    }
    @Bindable var model: CompanionModel
    private let onFinished: (() -> Void)?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var st = StepState()
    public init(model: CompanionModel, onFinished: (() -> Void)? = nil) { self.model = model; self.onFinished = onFinished }
    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: HarvestTheme.S.xl) {
                progressHeader
                if let info = st.infoMessage { StatusBanner(info, tone: .info) }
                if let err = st.errorMessage { StatusBanner(err, tone: .error) }
                switch st.step { case .basics: basicsStep; case .tribe: tribeStep; case .health: healthStep }
            }.padding(HarvestTheme.S.xl).frame(maxWidth: 560, alignment: .leading).frame(maxWidth: .infinity)
        }.background(HarvestTheme.ground.ignoresSafeArea()).harvestNav("JADOS Setup").onAppear { model.beginOnboarding() }
        .onChange(of: st.draft.goal) { _, next in
            guard let next else { st.draft.goalRateBpWeek = nil; return }
            if next.ratePresetsBpWeek.count == 1 { st.draft.goalRateBpWeek = next.ratePresetsBpWeek.first }
            else if let cur = st.draft.goalRateBpWeek, !next.ratePresetsBpWeek.contains(cur) { st.draft.goalRateBpWeek = nil }
        }
    }
    private var progressHeader: some View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
            AdaptiveRow(spacing: HarvestTheme.S.sm) { Eyebrow("Just A Dash Of Sugar · Step \(st.step.rawValue) of 3") } trailing: {
                if st.step == .basics {
                    Button { model.dismissOnboarding(); onFinished?() } label: {
                        Text("Skip").typeStyle(HarvestTheme.T.labelMd)
                            .foregroundStyle(HarvestTheme.textMuted).accessibleTouchTarget()
                    }.buttonStyle(.plain).accessibilityHint("Skips setup for now and opens Today")
                }
            }
            HStack(spacing: HarvestTheme.S.xs) {
                ForEach(Step.allCases, id: \.rawValue) {
                    Capsule().fill($0.rawValue <= st.step.rawValue ? HarvestTheme.ink : HarvestTheme.recess).frame(height: 5)
                }
            }.accessibilityHidden(true)
        }
    }
    private func stepHeader(_ title: String, _ subtitle: String) -> some View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
            Text(title).typeStyle(HarvestTheme.T.displayMd).foregroundStyle(HarvestTheme.ink).accessibilityAddTraits(.isHeader)
            Text(subtitle).typeStyle(HarvestTheme.T.bodyMd).foregroundStyle(HarvestTheme.textSecondary)
        }
    }
    private var basicsStep: some View {
        let canContinue = st.draft.canContinue(), a11y = dynamicTypeSize.isAccessibilitySize
        let goalCols = Array(repeating: GridItem(.flexible()), count: a11y ? 1 : 2)
        let dayCols = a11y ? [GridItem(.adaptive(minimum: 72), spacing: HarvestTheme.S.xs)]
            : Array(repeating: GridItem(.flexible(), spacing: HarvestTheme.S.xs), count: 7)
        return VStack(alignment: .leading, spacing: HarvestTheme.S.lg) {
            stepHeader("Tell JADOS about you",
                       "Used once to compute your server-authoritative calorie and macro revision. Must be 18+.")
            VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                Eyebrow("Birth date (18+ required)")
                DatePicker("Birth date", selection: Binding(get: { st.draft.birthDate ?? Date() }, set: { st.draft.birthDate = $0 }),
                           in: ...Date(), displayedComponents: .date).labelsHidden().accessibilityLabel("Birth date")
                if st.draft.birthDate == nil {
                    Text("Select your birth date to verify 18+ eligibility.")
                        .typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textMuted)
                } else if !st.draft.isAdult() {
                    StatusBanner("JADOS targets and community features are strictly 18+.", tone: .warning)
                }
                Eyebrow("Sex for BMR equation")
                Picker("Sex", selection: $st.draft.sex) {
                    ForEach(ProfileSex.allCases) { Text($0.title).tag(Optional($0)) }
                }.pickerStyle(.segmented)
                AdaptiveRow(spacing: HarvestTheme.S.sm) { Eyebrow("Measurements") } trailing: {
                    Picker("Units", selection: Binding(get: { st.draft.useMetric }, set: { st.draft.setUseMetric($0) })) {
                        Text("US (ft / lb)").tag(false); Text("Metric (cm / kg)").tag(true)
                    }.pickerStyle(.segmented).frame(maxWidth: a11y ? .infinity : 220)
                }
                AdaptiveStack(spacing: HarvestTheme.S.md) {
                    if st.draft.useMetric {
                        labeledField("Height (cm)", "e.g. 173", $st.draft.heightCmText)
                        labeledField("Weight (kg)", "e.g. 75", $st.draft.weightKgText)
                    } else {
                        labeledField("Feet", "ft", $st.draft.heightFeet)
                        labeledField("Inches", "in", $st.draft.heightInches)
                        labeledField("Weight (lb)", "lb", $st.draft.weightLbText)
                    }
                }
                Eyebrow("Activity level")
                ForEach(ProfileActivityLevel.allCases) { level in
                    let sel = st.draft.activityLevel == level
                    Button { st.draft.activityLevel = level } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(level.title).typeStyle(HarvestTheme.T.labelMd).foregroundStyle(HarvestTheme.ink)
                                Text(level.detail).typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textMuted)
                            }
                            Spacer()
                            Image(systemName: sel ? "checkmark.circle.fill" : "circle")
                                .foregroundStyle(sel ? HarvestTheme.teal : HarvestTheme.textFaint).accessibilityHidden(true)
                        }.padding(HarvestTheme.S.md).frame(minHeight: HarvestTheme.S.touchTarget)
                        .background(sel ? HarvestTheme.recess : HarvestTheme.field,
                                    in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
                        .contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityElement(children: .combine).a11ySelected(sel)
                }
                Eyebrow("Goal")
                LazyVGrid(columns: goalCols, spacing: HarvestTheme.S.sm) {
                    ForEach(ProfileGoal.allCases) { item in
                        let sel = st.draft.goal == item
                        Button { st.draft.goal = item } label: {
                            Text(item.title).typeStyle(HarvestTheme.T.labelMd).padding(.horizontal, HarvestTheme.S.sm)
                                .frame(maxWidth: .infinity, minHeight: HarvestTheme.S.touchTarget)
                                .foregroundStyle(sel ? HarvestTheme.ground : HarvestTheme.ink)
                                .background(sel ? HarvestTheme.ink : HarvestTheme.recess,
                                            in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
                                .contentShape(Rectangle())
                        }.buttonStyle(.plain).a11ySelected(sel)
                    }
                }
                if let g = st.draft.goal, g.ratePresetsBpWeek.count > 1 {
                    Eyebrow("Weekly pace")
                    Picker("Pace", selection: $st.draft.goalRateBpWeek) {
                        ForEach(g.ratePresetsBpWeek, id: \.self) {
                            Text(String(format: $0 > 0 ? "+%.2g%%/wk" : "%.2g%%/wk", Double($0) / 100.0)).tag(Optional($0))
                        }
                    }.pickerStyle(.segmented)
                }
                Eyebrow("Training days (optional)")
                LazyVGrid(columns: dayCols, spacing: HarvestTheme.S.xs) {
                    ForEach(0..<7, id: \.self) { day in
                        let sel = st.draft.trainingWeekdays.contains(day)
                        HarvestChipButton(title: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day],
                                          selected: sel, style: HarvestTheme.T.bodySm) {
                            if sel { st.draft.trainingWeekdays.remove(day) } else { st.draft.trainingWeekdays.insert(day) }
                        }.accessibilityLabel(HarvestAccessibility.weekdayFullName(day))
                        .accessibilityValue(sel ? "Training day" : "Rest day")
                    }
                }
            }.harvestCard()
            actionStepBtn("Continue & Set Targets", busy: "Calculating Targets…", prominent: canContinue, enabled: canContinue) {
                await submitBasics()
            }
        }
    }
    private var tribeStep: some View {
        let canSubmit = st.social.tribe != nil && (3...24).contains(SocialProfileUpdateDTO.sanitizeHandle(st.social.handle).count)
        return VStack(alignment: .leading, spacing: HarvestTheme.S.lg) {
            stepHeader("Pick your JADOS Tribe",
                       "Sweet or Salty? Customize your community handle and choose what optional Flex Chips to share.")
            VStack(spacing: HarvestTheme.S.md) {
                ForEach(JadasTribe.allCases) { opt in
                    let sel = st.social.tribe == opt, shape = RoundedRectangle(cornerRadius: HarvestTheme.R.lg, style: .continuous)
                    Button { st.social.tribe = opt } label: {
                        HStack(spacing: HarvestTheme.S.md) {
                            Image(systemName: opt == .sweet ? "sparkles" : "flame.fill").font(.title2)
                                .foregroundStyle(opt == .sweet ? HarvestTheme.clay : HarvestTheme.tealLink).frame(width: 44, height: 44)
                                .background(opt == .sweet ? HarvestTheme.clayWash : HarvestTheme.recess, in: Circle())
                                .accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(opt.title).typeStyle(HarvestTheme.T.headingSm).foregroundStyle(HarvestTheme.ink)
                                Text(opt.subtitle).typeStyle(HarvestTheme.T.bodyMd).foregroundStyle(HarvestTheme.textSecondary)
                            }
                            Spacer()
                            Image(systemName: sel ? "checkmark.circle.fill" : "circle")
                                .foregroundStyle(sel ? HarvestTheme.ink : HarvestTheme.textFaint).accessibilityHidden(true)
                        }.padding(HarvestTheme.S.lg).frame(minHeight: HarvestTheme.S.touchTarget)
                        .background(sel ? HarvestTheme.recess : HarvestTheme.ground, in: shape)
                        .overlay(shape.strokeBorder(sel ? HarvestTheme.ink : HarvestTheme.hairline, lineWidth: sel ? 2 : 1))
                        .contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityElement(children: .combine).a11ySelected(sel)
                }
            }
            VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                Eyebrow("Your JADOS community profile")
                labeledField("Handle (3–24 a-z, 0-9, _)", "", $st.social.handle, numeric: false)
                labeledField("Display name (e.g. Alex Chen)", "", $st.social.displayName, numeric: false)
                labeledField("City (optional, e.g. LA)", "", $st.social.city, numeric: false)
                Divider().accessibilityHidden(true)
                Eyebrow("Opt-in Flex Chips (off by default)")
                FlexChipsToggles(config: $st.social.flexChips)
            }.harvestCard()
            actionStepBtn("Save Tribe & Continue", busy: "Saving Profile…", prominent: canSubmit, enabled: canSubmit) {
                await submitTribe()
            }
            Button {
                st.errorMessage = nil; st.infoMessage = nil
                withAnimation(HarvestAccessibility.animation(.easeInOut(duration: 0.2), reduceMotion: reduceMotion)) { st.step = .health }
            } label: { Text("Skip st.social setup for now").frame(maxWidth: .infinity) }
            .buttonStyle(PillButtonStyle(prominent: false)).disabled(st.isSaving)
        }
    }
    private var healthStep: some View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.lg) {
            stepHeader("Connect Apple Health", "Sync workouts, sleep, steps and water automatically so JADOS adjusts your day.")
            VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                if let t = model.snapshot.targets {
                    Eyebrow("Your targets are ready")
                    macroPreview("Training day", t.resolved.training, HarvestTheme.T.labelMd, HarvestTheme.ink)
                    macroPreview("Rest day", t.resolved.rest, HarvestTheme.T.bodySm, HarvestTheme.textSecondary)
                    Divider().accessibilityHidden(true)
                }
                if let status = model.healthStatus { StatusBanner(status, tone: .info) }
                if model.health.isAvailable {
                    actionStepBtn("Connect Apple Health & Sync", busy: "Connecting Apple Health…", icon: "heart.fill") {
                        await connectHealthAndFinish()
                    }
                } else {
                    Text("Apple Health is available on iPhone and Apple Watch. You can log workouts manually here anytime.")
                        .typeStyle(HarvestTheme.T.bodyMd).foregroundStyle(HarvestTheme.textSecondary)
                }
            }.harvestCard()
            Button { Task { await finishOnboarding() } } label: {
                Text(model.health.isAvailable ? "Skip & Go to Today" : "Go to Today").frame(maxWidth: .infinity)
            }.buttonStyle(PillButtonStyle(prominent: !model.health.isAvailable)).disabled(st.isSaving)
        }
    }
    private func macroPreview(_ label: String, _ m: MacroTargets, _ style: HarvestTokens.TypeStyle, _ color: Color) -> some View {
        let k = Int(m.kcal.rounded()), p = Int(m.protein.rounded())
        return Text("\(label): \(k) kcal · P \(p) g").typeStyle(style).foregroundStyle(color)
            .accessibilityLabel("\(label): \(k) calories, \(p) grams protein")
    }
    private func submitBasics() async {
        st.errorMessage = nil; st.infoMessage = nil
        guard let bd = st.draft.birthDate else { st.errorMessage = "Select your birth date."; return }
        guard st.draft.isAdult() else { st.errorMessage = "You must be 18 or older to use JADOS."; return }
        guard let sex = st.draft.sex else { st.errorMessage = "Select your sex for the BMR calculation."; return }
        guard let h = st.draft.computedHeightCm, let w = st.draft.computedWeightKg else {
            st.errorMessage = "Enter a valid height and weight."; return
        }
        guard let act = st.draft.activityLevel else { st.errorMessage = "Select your activity level."; return }
        guard let goal = st.draft.goal, let pace = st.draft.resolvedGoalRateBpWeek else {
            st.errorMessage = "Select your goal and weekly pace."; return
        }
        st.isSaving = true; defer { st.isSaving = false }; model.beginOnboarding()
        let dto = TargetDeriveRequestDTO( requestId: st.targetRequestId, effectiveFrom: CalendarDay(Date(), in: .current),
            latestWeighInKg: w, trainingWeekdays: Array(st.draft.trainingWeekdays),
            settings: .init(sex: sex, birthYear: AgeGate.birthYear(from: bd), heightCm: h,
                            weightKg: w, bodyFatPct: nil, activityLevel: act, goal: goal, goalRateBpWeek: pace))
        do { _ = try await model.submitOnboardingTargets(dto); st.step = .tribe }
        catch { st.errorMessage = model.formatAPIError(error, fallback: "Couldn't save your profile. Try again.") }
    }
    private func submitTribe() async {
        st.errorMessage = nil; st.infoMessage = nil
        guard let tribe = st.social.tribe else { st.errorMessage = "Pick Sweet or Salty (or tap Skip)."; return }
        let clean = SocialProfileUpdateDTO.sanitizeHandle(st.social.handle)
        guard (3...24).contains(clean.count) else {
            st.errorMessage = "Enter a handle with 3–24 lowercase letters, numbers, or underscores (or tap Skip)."; return
        }
        st.isSaving = true; defer { st.isSaving = false }
        let birthDay = st.draft.birthDate.map { CalendarDay($0, in: .current).description }
        let dto = SocialProfileUpdateDTO(
            handle: clean, displayName: st.social.displayName.isEmpty ? clean : st.social.displayName, bio: "", tribe: tribe,
            city: st.social.city.isEmpty ? nil : st.social.city, birthDate: birthDay, consents: st.social.flexChips)
        do { model.updateCachedSocialProfile(try await model.apiClient().upsertSocialProfile(dto)); st.step = .health }
        catch let err as MealAPIError {
            if case .http(let status, _, _) = err, status == 404 { st.step = .health; return }
            st.errorMessage = model.formatAPIError(err, fallback: "Couldn't save your profile. Try again.")
        } catch { st.errorMessage = model.formatAPIError(error, fallback: "Couldn't save your profile. Try again.") }
    }
    private func actionStepBtn(_ title: String, busy: String, prominent: Bool = true, enabled: Bool = true,
                               icon: String? = nil, _ work: @escaping () async -> Void) -> some View {
        Button { Task { await work() } } label: { BusyLabel(busy: st.isSaving, title: st.isSaving ? busy : title, icon: icon) }
            .buttonStyle(PillButtonStyle(prominent: prominent)).disabled(st.isSaving || !enabled)
    }
    private func connectHealthAndFinish() async {
        st.isSaving = true; await model.authorizeHealth(); _ = await model.syncHealth(); st.isSaving = false; await finishOnboarding()
    }
    private func finishOnboarding() async {
        st.isSaving = true; await model.finishOnboarding(); st.isSaving = false; onFinished?()
    }
    private func labeledField(_ title: String, _ ph: String, _ text: Binding<String>, numeric: Bool = true) -> some View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
            Eyebrow(title, isHeader: false)
            let field = TextField(ph, text: text).autocorrectionDisabled().harvestField().accessibilityLabel(title)
            #if os(iOS)
            field.keyboardType(numeric ? .decimalPad : .default).textInputAutocapitalization(numeric ? .never : .words)
            #else
            field
            #endif
        }
    }
}
