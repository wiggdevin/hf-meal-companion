import SwiftUI
import MealCore

/// Today: the day's targets (server revision only), meals from the server plan, water and the
/// Liquid Dynamic status. With no revision it asks for a profile and shows no numbers.
public struct TodayView: SwiftUI.View {
    @Bindable var model: CompanionModel
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var showSignIn = false
    @State private var showOnboarding = false

    public init(model: CompanionModel) { self.model = model }

    public var body: some SwiftUI.View {
        ScrollView {
            VStack(alignment: .leading, spacing: HarvestTheme.S.gap) {
                header
                messages
                if !model.isSignedIn {
                    signInCard
                } else if model.snapshot.needsProfile || model.targetMacros == nil {
                    needsProfile
                } else if let targets = model.targetMacros {
                    hero(targets)
                }
                dynamicCard
                water
                meals
            }
            .padding(HarvestTheme.S.sectionPadding)
            .frame(maxWidth: 720, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(HarvestTheme.ground)
        .navigationTitle("Today")
        #if os(iOS)
        .toolbarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                SettingsToolbarButton(model: model)
            }
        }
        .refreshable {
            if model.isSignedIn {
                await model.refresh()
            }
        }
        .task { await model.load() }
        .sheet(isPresented: $showSignIn) {
            SignInView(
                model: model,
                dismissLabel: "Cancel",
                onDismiss: { showSignIn = false },
                onSignedIn: { showSignIn = false }
            )
        }
        .sheet(isPresented: $showOnboarding) {
            NavigationStack {
                OnboardingView(model: model, onFinished: { showOnboarding = false })
            }
        }
    }

    private var header: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
            AdaptiveRow(verticalAlignment: .firstTextBaseline, spacing: HarvestTheme.S.sm) {
                VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                    Eyebrow(model.dayType.map { $0 == .training ? "Training day" : "Rest day" } ?? "Today", isHeader: false)
                    SwiftUI.Text(model.selectedDay.description)
                        .typeStyle(HarvestTokens.Typography.displayMd)
                        .foregroundStyle(HarvestTheme.ink)
                }
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isHeader)
            } trailing: {
                Button {
                    Task { await model.refresh() }
                } label: {
                    SwiftUI.Label("Refresh", systemImage: "arrow.clockwise")
                }
                .buttonStyle(PillButtonStyle(prominent: false))
                .disabled(model.isRefreshing || !model.isSignedIn)
                .accessibilityHint("Reloads today's nutrition targets, meals, and water")
            }

            HStack(spacing: HarvestTheme.S.sm) {
                Button {
                    shiftDay(-1)
                } label: {
                    Image(systemName: "chevron.left")
                        .accessibleTouchTarget()
                }
                .buttonStyle(.bordered)
                .accessibilityLabel("Previous day")
                .accessibilityHint("Shows nutrition and meals for the previous day")

                let today = CalendarDay(Date(), in: .current)
                if model.selectedDay != today {
                    Button {
                        withAnimation(HarvestAccessibility.animation(.snappy(duration: 0.2), reduceMotion: reduceMotion)) {
                            model.selectedDay = today
                        }
                        if model.isSignedIn { Task { await model.refresh() } }
                    } label: {
                        SwiftUI.Text("Today")
                            .accessibleTouchTarget()
                    }
                    .buttonStyle(.bordered)
                    .accessibilityHint("Returns to today's date")
                }

                Button {
                    shiftDay(1)
                } label: {
                    Image(systemName: "chevron.right")
                        .accessibleTouchTarget()
                }
                .buttonStyle(.bordered)
                .accessibilityLabel("Next day")
                .accessibilityHint("Shows nutrition and meals for the next day")
            }
        }
    }

    private func shiftDay(_ delta: Int) {
        withAnimation(HarvestAccessibility.animation(.snappy(duration: 0.2), reduceMotion: reduceMotion)) {
            model.selectedDay = model.selectedDay.adding(days: delta)
        }
        if model.isSignedIn {
            Task { await model.refresh() }
        }
    }

    @ViewBuilder private var messages: some SwiftUI.View {
        if model.sessionNeedsReauth {
            ReauthPromptBanner(pendingCount: model.pendingCount) {
                showSignIn = true
            }
        }
        ConflictPromptBanner(model: model)
        if model.isSignedIn, let error = model.errorText { StatusBanner(error, tone: .error) }
        if let notice = model.notice { StatusBanner(notice, tone: .info) }
        if model.pendingCount > 0 && !model.sessionNeedsReauth {
            StatusBanner("\(model.pendingCount) change\(model.pendingCount == 1 ? "" : "s") waiting to sync.", tone: .warning)
        }
    }

    private var signInCard: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
            Eyebrow("Not signed in")
            SwiftUI.Text("Sign in to load today's targets, meals and dynamic adjustments.")
                .typeStyle(HarvestTokens.Typography.bodyMd)
                .foregroundStyle(HarvestTheme.textSecondary)
            Button {
                showSignIn = true
            } label: {
                SwiftUI.Text("Sign in")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(PillButtonStyle())
        }
        .harvestCard()
    }

    private var needsProfile: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
            Eyebrow("No targets yet")
            SwiftUI.Text("Finish your JADOS profile to get your own calorie and macro targets.")
                .typeStyle(HarvestTokens.Typography.bodyMd)
                .foregroundStyle(HarvestTheme.textSecondary)
            Button {
                model.beginOnboarding()
                showOnboarding = true
            } label: {
                SwiftUI.Text("Finish JADOS Onboarding")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(PillButtonStyle())
        }
        .harvestCard()
    }

    private func hero(_ targets: MacroTargets) -> some SwiftUI.View {
        let eaten = model.eaten
        let left = max(0, targets.kcal - eaten.kcal)
        return VStack(alignment: .leading, spacing: HarvestTheme.S.lg) {
            VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                SwiftUI.Text("Calories left").typeStyle(HarvestTokens.Typography.eyebrow).foregroundStyle(HarvestTheme.ash)
                AdaptiveStack(horizontalAlignment: .leading, verticalAlignment: .firstTextBaseline, spacing: HarvestTheme.S.sm) {
                    SwiftUI.Text("\(Int(left.rounded()))")
                        .typeStyle(HarvestTokens.Typography.numeralXl)
                        .foregroundStyle(HarvestTheme.kcalOnBlack)
                    SwiftUI.Text("of \(Int(targets.kcal.rounded())) kcal")
                        .typeStyle(HarvestTokens.Typography.bodyMd)
                        .foregroundStyle(HarvestTheme.ash)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Calories left")
            .accessibilityValue(HarvestAccessibility.caloriesValue(left: left, target: targets.kcal))
            MacroBar(.protein, eaten: eaten.protein, target: targets.protein, onBlack: true)
            MacroBar(.carbs, eaten: eaten.carbs, target: targets.carbs, onBlack: true)
            MacroBar(.fat, eaten: eaten.fat, target: targets.fat, onBlack: true)
        }
        .heroCard()
    }

    @ViewBuilder private var dynamicCard: some SwiftUI.View {
        if let dynamic = model.snapshot.dynamic {
            VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
                Eyebrow(dynamic.isLocalPreview ? "Liquid Dynamic · on-device preview" : "Liquid Dynamic")
                SwiftUI.Text(Self.dynamicSummary(dynamic))
                    .typeStyle(HarvestTokens.Typography.bodyMd)
                    .foregroundStyle(HarvestTheme.textSecondary)
                if let delta = dynamic.delta, (dynamic.status == .active || dynamic.status == .preview), delta.kcal != 0 {
                    SwiftUI.Text(Self.deltaLine(delta))
                        .typeStyle(HarvestTokens.Typography.labelMd)
                        .foregroundStyle(HarvestTheme.ink)
                }
            }
            .harvestCard()
            .accessibilityElement(children: .combine)
        }
    }

    static func deltaLine(_ delta: LiquidDynamicState.Delta) -> String {
        func signed(_ value: Double) -> String {
            let n = Int(value.rounded())
            return n >= 0 ? "+\(n)" : "\(n)"
        }
        let proteinPart = delta.protein > 0 ? "protein \(signed(delta.protein)) g" : "protein unchanged"
        return "\(signed(delta.kcal)) kcal · carbs \(signed(delta.carbs)) g · fat \(signed(delta.fat)) g · \(proteinPart)"
    }

    static func dynamicSummary(_ state: LiquidDynamicState) -> String {
        if let summary = state.summary, !summary.isEmpty { return summary }
        switch state.status {
        case .active:
            return state.delta.map { $0.kcal == 0 } ?? true ? "Today matches your plan." : "Adjusted for today:"
        case .off:
            return "Daily adjustments are off. Your plan stays on its set targets."
        case .needsProfile:
            return "Needs your target profile first."
        case .held:
            return state.reasons.isEmpty
                ? "Held: your targets stay as set."
                : "Held: your targets stay as set (\(state.reasons.joined(separator: ", ")))."
        case .insufficient:
            return "Not enough activity data yet; targets stay as set."
        case .preview:
            return state.delta.map { $0.kcal == 0 } ?? true ? "No change today." : "Suggested change for today:"
        }
    }

    private var water: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
            AdaptiveRow(spacing: HarvestTheme.S.xs) {
                Eyebrow("Water")
            } trailing: {
                SwiftUI.Text("\(Int(model.waterMl)) ml" + (model.snapshot.day?.waterGoalMl.map { " / \(Int($0)) ml" } ?? ""))
                    .typeStyle(HarvestTokens.Typography.numeralMd)
                    .foregroundStyle(HarvestTokens.Macro.water.ink.swiftUI)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Water")
            .accessibilityValue(HarvestAccessibility.waterValue(waterMl: model.waterMl, goalMl: model.snapshot.day?.waterGoalMl))
            .accessibilityAddTraits(.isHeader)

            AdaptiveStack(spacing: HarvestTheme.S.sm) {
                ForEach([250, 500], id: \.self) { ml in
                    Button("+\(ml) ml") { Task { await model.logWater(Double(ml)) } }
                        .buttonStyle(PillButtonStyle(prominent: ml == 250))
                        .accessibilityLabel("Log \(ml) milliliters of water")
                        .accessibilityHint("Adds \(ml) milliliters to today's water total")
                }
            }
        }
        .harvestCard()
    }

    @ViewBuilder private var meals: some SwiftUI.View {
        Eyebrow("Meals")
        if let day = model.snapshot.day, day.date == model.selectedDay, !day.slots.isEmpty {
            ForEach(day.slots) { slot in
                VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
                    AdaptiveRow(spacing: HarvestTheme.S.xs) {
                        SwiftUI.Text(slot.title).typeStyle(HarvestTokens.Typography.headingSm).foregroundStyle(HarvestTheme.ink)
                    } trailing: {
                        if slot.eaten {
                            Image(systemName: "checkmark.circle.fill")
                                .foregroundStyle(HarvestTheme.teal)
                                .accessibilityHidden(true)
                        }
                    }
                    if let time = slot.time {
                        SwiftUI.Text(time).typeStyle(HarvestTokens.Typography.bodySm).foregroundStyle(HarvestTheme.textMuted)
                    }
                    ForEach(slot.items) { item in
                        SwiftUI.Text("\(item.name) · \(Self.amount(item.quantity)) \(item.unit)")
                            .typeStyle(HarvestTokens.Typography.bodyMd).foregroundStyle(HarvestTheme.textSecondary)
                    }
                    SwiftUI.Text("\(Int(slot.macros.kcal)) kcal · P \(Int(slot.macros.protein)) · C \(Int(slot.macros.carbs)) · F \(Int(slot.macros.fat))")
                        .typeStyle(HarvestTokens.Typography.bodySm).monospacedDigit()
                        .foregroundStyle(HarvestTheme.textMuted)
                }
                .harvestCard()
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(
                    HarvestAccessibility.mealCardSummary(
                        title: slot.title,
                        time: slot.time,
                        eaten: slot.eaten,
                        macros: slot.macros,
                        itemNames: slot.items.map { "\($0.name), \(Self.amount($0.quantity)) \(HarvestAccessibility.spokenUnitName($0.unit))" }
                    )
                )
            }
        } else {
            SwiftUI.Text("Your meals appear here once the server sends today's plan.")
                .typeStyle(HarvestTokens.Typography.bodyMd)
                .foregroundStyle(HarvestTheme.textMuted)
                .harvestCard()
        }
    }

    static func amount(_ value: Double) -> String {
        value.rounded() == value ? String(Int(value)) : String(format: "%.1f", value)
    }
}
