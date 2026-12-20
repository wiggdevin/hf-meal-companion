import SwiftUI
import MealCore

public struct TodayView: View {
    @Bindable var model: CompanionModel
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var showSignIn = false
    @State private var showOnboarding = false
    public init(model: CompanionModel) { self.model = model }
    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: HarvestTheme.S.gap) {
                header
                messages
                if !model.isSignedIn {
                    SignedOutCard(eyebrow: "Not signed in",
                                  bodyText: "Sign in to load today's targets, meals and dynamic adjustments.",
                                  buttonTitle: "Sign in", onSignIn: { showSignIn = true })
                } else if model.snapshot.needsProfile || model.targetMacros == nil {
                    SignedOutCard(eyebrow: "No targets yet",
                                  bodyText: "Finish your JADOS profile to get your own calorie and macro targets.",
                                  buttonTitle: "Finish JADOS Onboarding",
                                  onSignIn: { model.beginOnboarding(); showOnboarding = true })
                } else if let targets = model.targetMacros { hero(targets) }
                dynamicCard
                water
                meals
            }.padding(HarvestTheme.S.sectionPadding).frame(maxWidth: 720, alignment: .leading).frame(maxWidth: .infinity)
        }.background(HarvestTheme.ground).harvestNav("Today", settings: model)
        .refreshable { if model.isSignedIn { await model.refresh() } }.task { await model.load() }
        .signInSheet($showSignIn, model: model).sheet(isPresented: $showOnboarding) {
            NavigationStack { OnboardingView(model: model, onFinished: { showOnboarding = false }) }
        }
    }
    private var header: some View {
        let today = CalendarDay(Date(), in: .current)
        return VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
            AdaptiveRow(verticalAlignment: .firstTextBaseline, spacing: HarvestTheme.S.sm) {
                VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                    Eyebrow(model.dayType.map { $0 == .training ? "Training day" : "Rest day" } ?? "Today", isHeader: false)
                    Text(model.selectedDay.description).typeStyle(HarvestTheme.T.displayMd).foregroundStyle(HarvestTheme.ink)
                }.accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
            } trailing: {
                Button { Task { await model.refresh() } } label: { Label("Refresh", systemImage: "arrow.clockwise") }
                    .buttonStyle(PillButtonStyle(prominent: false)).disabled(model.isRefreshing || !model.isSignedIn)
                    .accessibilityHint("Reloads today's nutrition targets, meals, and water")
            }
            HStack(spacing: HarvestTheme.S.sm) {
                shiftBtn("chevron.left", -1, "Previous day", "Shows nutrition and meals for the previous day")
                if model.selectedDay != today {
                    Button { setDay(today) } label: { Text("Today").accessibleTouchTarget() }
                        .buttonStyle(.bordered).accessibilityHint("Returns to today's date")
                }
                shiftBtn("chevron.right", 1, "Next day", "Shows nutrition and meals for the next day")
            }
        }
    }
    private func shiftBtn(_ icon: String, _ delta: Int, _ label: String, _ hint: String) -> some View {
        Button { setDay(model.selectedDay.adding(days: delta)) } label: { Image(systemName: icon).accessibleTouchTarget() }
            .buttonStyle(.bordered).accessibilityLabel(label).accessibilityHint(hint)
    }
    private func setDay(_ day: CalendarDay) {
        withAnimation(HarvestAccessibility.animation(.snappy(duration: 0.2), reduceMotion: reduceMotion)) { model.selectedDay = day }
        if model.isSignedIn { Task { await model.refresh() } }
    }
    @ViewBuilder private var messages: some View {
        if model.sessionNeedsReauth { ReauthPromptBanner(pendingCount: model.pendingCount) { showSignIn = true } }
        ConflictPromptBanner(model: model)
        if model.isSignedIn, let error = model.errorText { StatusBanner(error, tone: .error) }
        if let notice = model.notice { StatusBanner(notice, tone: .info) }
        if model.pendingCount > 0 && !model.sessionNeedsReauth {
            StatusBanner("\(model.pendingCount) change\(model.pendingCount == 1 ? "" : "s") waiting to sync.", tone: .warning)
        }
    }
    private func hero(_ targets: MacroTargets) -> some View {
        let eaten = model.eaten, left = max(0, targets.kcal - eaten.kcal)
        return VStack(alignment: .leading, spacing: HarvestTheme.S.lg) {
            VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                Text("Calories left").typeStyle(HarvestTheme.T.eyebrow).foregroundStyle(HarvestTheme.ash)
                AdaptiveStack(horizontalAlignment: .leading, verticalAlignment: .firstTextBaseline, spacing: HarvestTheme.S.sm) {
                    Text("\(Int(left.rounded()))").typeStyle(HarvestTheme.T.numeralXl).foregroundStyle(HarvestTheme.kcalOnBlack)
                    Text("of \(Int(targets.kcal.rounded())) kcal").typeStyle(HarvestTheme.T.bodyMd)
                        .foregroundStyle(HarvestTheme.ash)
                }
            }.accessibilityElement(children: .ignore).accessibilityLabel("Calories left")
            .accessibilityValue(HarvestAccessibility.caloriesValue(left: left, target: targets.kcal))
            MacroBar(.protein, eaten: eaten.protein, target: targets.protein, onBlack: true)
            MacroBar(.carbs, eaten: eaten.carbs, target: targets.carbs, onBlack: true)
            MacroBar(.fat, eaten: eaten.fat, target: targets.fat, onBlack: true)
        }.heroCard()
    }
    @ViewBuilder private var dynamicCard: some View {
        if let d = model.snapshot.dynamic {
            VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
                Eyebrow(d.isLocalPreview ? "Liquid Dynamic · on-device preview" : "Liquid Dynamic")
                Text(Self.dynamicSummary(d)).typeStyle(HarvestTheme.T.bodyMd).foregroundStyle(HarvestTheme.textSecondary)
                if let delta = d.delta, (d.status == .active || d.status == .preview), delta.kcal != 0 {
                    Text(Self.deltaLine(delta)).typeStyle(HarvestTheme.T.labelMd).foregroundStyle(HarvestTheme.ink)
                }
            }.harvestCard().accessibilityElement(children: .combine)
        }
    }
    static func deltaLine(_ d: LiquidDynamicState.Delta) -> String {
        let s: (Double) -> String = { let n = Int($0.rounded()); return n >= 0 ? "+\(n)" : "\(n)" }
        let p = d.protein > 0 ? "protein \(s(d.protein)) g" : "protein unchanged"
        return "\(s(d.kcal)) kcal · carbs \(s(d.carbs)) g · fat \(s(d.fat)) g · \(p)"
    }
    static func dynamicSummary(_ state: LiquidDynamicState) -> String {
        if let summary = state.summary, !summary.isEmpty { return summary }
        switch state.status {
        case .active: return state.delta.map { $0.kcal == 0 } ?? true ? "Today matches your plan." : "Adjusted for today:"
        case .off: return "Daily adjustments are off. Your plan stays on its set targets."
        case .needsProfile: return "Needs your target profile first."
        case .held:
            return state.reasons.isEmpty ? "Held: your targets stay as set."
                : "Held: your targets stay as set (\(state.reasons.joined(separator: ", ")))."
        case .insufficient: return "Not enough activity data yet; targets stay as set."
        case .preview: return state.delta.map { $0.kcal == 0 } ?? true ? "No change today." : "Suggested change for today:"
        }
    }
    private var water: some View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
            AdaptiveRow(spacing: HarvestTheme.S.xs) { Eyebrow("Water") } trailing: {
                Text("\(Int(model.waterMl)) ml" + (model.snapshot.day?.waterGoalMl.map { " / \(Int($0)) ml" } ?? ""))
                    .typeStyle(HarvestTheme.T.numeralMd).foregroundStyle(HarvestTokens.Macro.water.ink.swiftUI)
            }.accessibilityElement(children: .ignore).accessibilityLabel("Water")
            .accessibilityValue(HarvestAccessibility.waterValue(waterMl: model.waterMl, goalMl: model.snapshot.day?.waterGoalMl))
            .accessibilityAddTraits(.isHeader)
            AdaptiveStack(spacing: HarvestTheme.S.sm) {
                ForEach([250, 500], id: \.self) { ml in
                    Button("+\(ml) ml") { Task { await model.logWater(Double(ml)) } }
                        .buttonStyle(PillButtonStyle(prominent: ml == 250)).accessibilityLabel("Log \(ml) milliliters of water")
                        .accessibilityHint("Adds \(ml) milliliters to today's water total")
                }
            }
        }.harvestCard()
    }
    @ViewBuilder private var meals: some View {
        Eyebrow("Meals")
        if let day = model.snapshot.day, day.date == model.selectedDay, !day.slots.isEmpty {
            ForEach(day.slots) { slot in
                let m = slot.macros
                VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
                    AdaptiveRow(spacing: HarvestTheme.S.xs) {
                        Text(slot.title).typeStyle(HarvestTheme.T.headingSm).foregroundStyle(HarvestTheme.ink)
                    } trailing: {
                        if slot.eaten {
                            Image(systemName: "checkmark.circle.fill").foregroundStyle(HarvestTheme.teal).accessibilityHidden(true)
                        }
                    }
                    if let time = slot.time {
                        Text(time).typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textMuted)
                    }
                    ForEach(slot.items) { item in
                        Text("\(item.name) · \(Self.amount(item.quantity)) \(item.unit)")
                            .typeStyle(HarvestTheme.T.bodyMd).foregroundStyle(HarvestTheme.textSecondary)
                    }
                    Text("\(Int(m.kcal)) kcal · P \(Int(m.protein)) · C \(Int(m.carbs)) · F \(Int(m.fat))")
                        .typeStyle(HarvestTheme.T.bodySm).monospacedDigit().foregroundStyle(HarvestTheme.textMuted)
                }.harvestCard().accessibilityElement(children: .ignore).accessibilityLabel(HarvestAccessibility.mealCardSummary(
                    title: slot.title, time: slot.time, eaten: slot.eaten, macros: m,
                    itemNames: slot.items.map { "\($0.name), \(Self.amount($0.quantity)) \(HarvestAccessibility.spokenUnitName($0.unit))" }
                ))
            }
        } else {
            Text("Your meals appear here once the server sends today's plan.")
                .typeStyle(HarvestTheme.T.bodyMd).foregroundStyle(HarvestTheme.textMuted).harvestCard()
        }
    }
    static func amount(_ v: Double) -> String { v.rounded() == v ? String(Int(v)) : String(format: "%.1f", v) }
}
