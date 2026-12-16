import SwiftUI
import MealCore
import MealAPI

/// The coach over AG-UI 1.0 (streamed). Decodes ACTIVITY_SNAPSHOT cards and surfaces real server errors.
public struct CoachView: SwiftUI.View {
    @Bindable var model: CompanionModel
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var draft = ""
    @State private var showSignIn = false

    public init(model: CompanionModel) { self.model = model }

    public var body: some SwiftUI.View {
        VStack(spacing: 0) {
            if !model.isSignedIn {
                signedOutState
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                            if model.sessionNeedsReauth {
                                ReauthPromptBanner(pendingCount: model.pendingCount) {
                                    showSignIn = true
                                }
                            }
                            if model.coachLines.isEmpty {
                                SwiftUI.Text("Ask about today's plan, swaps or shopping.")
                                    .typeStyle(HarvestTokens.Typography.bodyMd)
                                    .foregroundStyle(HarvestTheme.textMuted)
                            }
                            ForEach(model.coachLines) { line in bubble(line).id(line.id) }
                        }
                        .padding(HarvestTheme.S.sectionPadding)
                    }
                    .onChange(of: model.coachLines.last?.text) {
                        if let id = model.coachLines.last?.id {
                            withAnimation(HarvestAccessibility.animation(.easeOut(duration: 0.2), reduceMotion: reduceMotion)) {
                                proxy.scrollTo(id, anchor: .bottom)
                            }
                        }
                    }
                    .onChange(of: model.coachLines.count) {
                        if let id = model.coachLines.last?.id {
                            withAnimation(HarvestAccessibility.animation(.easeOut(duration: 0.2), reduceMotion: reduceMotion)) {
                                proxy.scrollTo(id, anchor: .bottom)
                            }
                        }
                    }
                }
                if let error = model.errorText { StatusBanner(error, tone: .error).padding(.horizontal, HarvestTheme.S.lg) }
                AdaptiveStack(horizontalAlignment: .trailing, verticalAlignment: .center, spacing: HarvestTheme.S.sm) {
                    TextField(
                        "",
                        text: $draft,
                        prompt: SwiftUI.Text("Message the coach").foregroundStyle(HarvestTheme.textMuted),
                        axis: .vertical
                    )
                    .foregroundStyle(HarvestTheme.ink)
                    .tint(HarvestTheme.ink)
                    .lineLimit(1...4)
                    .padding(HarvestTheme.S.md)
                    .frame(minHeight: HarvestTheme.S.touchTarget)
                    .background(HarvestTheme.field, in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous)
                            .strokeBorder(HarvestTheme.hairline, lineWidth: 1)
                    )
                    .accessibilityLabel("Message the coach")
                    .accessibilityHint("Ask about today's plan, meal swaps, or shopping")
                    .onSubmit(send)
                    Button("Send", action: send)
                        .buttonStyle(PillButtonStyle())
                        .disabled(model.coachRunning || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        .accessibilityHint("Sends your message to the JADOS coach")
                }
                .padding(HarvestTheme.S.lg)
            }
        }
        .background(HarvestTheme.ground)
        .navigationTitle("Coach")
        #if os(iOS)
        .toolbarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                if model.isSignedIn {
                    Button("New chat", systemImage: "square.and.pencil") {
                        draft = ""
                        model.newCoachThread()
                    }
                    .accessibilityHint("Starts a fresh coach conversation")
                }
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

    private var signedOutState: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
            Eyebrow("Coach")
            SwiftUI.Text("Sign in to chat with your coach")
                .typeStyle(HarvestTokens.Typography.headingSm)
                .foregroundStyle(HarvestTheme.ink)
            SwiftUI.Text("Ask about today's plan, meal swaps, macros or your shopping list.")
                .typeStyle(HarvestTokens.Typography.bodyMd)
                .foregroundStyle(HarvestTheme.textSecondary)
            Button {
                showSignIn = true
            } label: {
                SwiftUI.Text("Sign in to chat with your coach")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(PillButtonStyle())
        }
        .harvestCard()
        .padding(HarvestTheme.S.sectionPadding)
        .frame(maxWidth: 520, maxHeight: .infinity, alignment: .topLeading)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    private func bubble(_ line: CompanionModel.CoachLine) -> some SwiftUI.View {
        let mine = line.role == "user"
        return VStack(alignment: mine ? .trailing : .leading, spacing: HarvestTheme.S.sm) {
            if !line.text.isEmpty || line.cards.isEmpty {
                HStack {
                    if mine { Spacer(minLength: 48) }
                    SwiftUI.Text(line.text.isEmpty ? "…" : line.text)
                        .typeStyle(HarvestTokens.Typography.bodyMd)
                        .foregroundStyle(mine ? HarvestTheme.ground : HarvestTheme.ink)
                        .padding(HarvestTheme.S.md)
                        .background(mine ? HarvestTheme.ink : HarvestTheme.recess,
                                    in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
                        .textSelection(.enabled)
                        .accessibilityLabel(mine ? "You" : "Coach")
                        .accessibilityValue(line.text.isEmpty ? "Thinking" : line.text)
                    if !mine { Spacer(minLength: 48) }
                }
            }
            if !mine && !line.cards.isEmpty {
                ForEach(line.cards) { card in
                    activityCardView(card)
                }
            }
        }
    }

    private func activityCardView(_ card: CoachActivityCard) -> some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
            AdaptiveRow(verticalAlignment: .firstTextBaseline, spacing: HarvestTheme.S.sm) {
                SwiftUI.Text(card.title)
                    .typeStyle(HarvestTokens.Typography.headingSm)
                    .foregroundStyle(HarvestTheme.ink)
                    .accessibilityAddTraits(.isHeader)
            } trailing: {
                if let badge = card.badge {
                    SwiftUI.Text(badge)
                        .typeStyle(HarvestTokens.Typography.eyebrowSm)
                        .foregroundStyle(badge.lowercased().contains("block") ? HarvestTheme.redInk : HarvestTheme.tealLink)
                        .padding(.horizontal, HarvestTheme.S.sm)
                        .padding(.vertical, HarvestTheme.S.xs)
                        .background(
                            badge.lowercased().contains("block") ? HarvestTheme.redWash : HarvestTheme.recess,
                            in: Capsule()
                        )
                }
            }
            if let subtitle = card.subtitle {
                SwiftUI.Text(subtitle)
                    .typeStyle(HarvestTokens.Typography.bodySm)
                    .foregroundStyle(HarvestTheme.textSecondary)
            }
            if let macros = card.macros {
                SwiftUI.Text("\(Int(macros.kcal.rounded())) kcal · P \(Int(macros.protein.rounded())) g · C \(Int(macros.carbs.rounded())) g · F \(Int(macros.fat.rounded())) g")
                    .typeStyle(HarvestTokens.Typography.bodySm)
                    .monospacedDigit()
                    .foregroundStyle(HarvestTheme.tealLink)
                    .accessibilityLabel(HarvestAccessibility.coachMacrosSummary(macros))
            }
            ForEach(card.items) { item in
                AdaptiveRow(verticalAlignment: .firstTextBaseline, spacing: HarvestTheme.S.sm) {
                    HStack(alignment: .firstTextBaseline, spacing: HarvestTheme.S.sm) {
                        Circle()
                            .fill(verdictColor(item.verdict))
                            .frame(width: 7, height: 7)
                            .accessibilityHidden(true)
                        SwiftUI.Text(item.label)
                            .typeStyle(HarvestTokens.Typography.bodyMd)
                            .foregroundStyle(HarvestTheme.ink)
                    }
                } trailing: {
                    if let detail = item.detail, !detail.isEmpty {
                        SwiftUI.Text(detail)
                            .typeStyle(HarvestTokens.Typography.bodySm)
                            .foregroundStyle(HarvestTheme.textMuted)
                    }
                }
                .accessibilityElement(children: .combine)
                .accessibilityValue(item.verdict.map { $0.capitalized } ?? "")
            }
            if !card.quickReplies.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: HarvestTheme.S.sm) {
                        ForEach(card.quickReplies, id: \.self) { option in
                            Button(option) {
                                Task { await model.sendCoach(option) }
                            }
                            .buttonStyle(PillButtonStyle(prominent: false))
                            .disabled(model.coachRunning)
                            .accessibilityHint("Sends this reply to the coach")
                        }
                    }
                }
            }
        }
        .harvestCard()
    }

    private func verdictColor(_ verdict: String?) -> Color {
        switch verdict?.lowercased() {
        case "blocked", "avoid": HarvestTheme.redInk
        case "unverified": HarvestTheme.yellowInk
        case "allowed", "eats": HarvestTheme.teal
        default: HarvestTheme.textMuted
        }
    }

    private func send() {
        let text = draft
        draft = ""
        Task { await model.sendCoach(text) }
    }
}
