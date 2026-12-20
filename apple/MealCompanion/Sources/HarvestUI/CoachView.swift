import SwiftUI
import MealCore
import MealAPI

public struct CoachView: View {
    @Bindable var model: CompanionModel
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var draft = ""
    @State private var showSignIn = false
    public init(model: CompanionModel) { self.model = model }
    public var body: some View {
        VStack(spacing: 0) {
            if !model.isSignedIn {
                SignedOutCard( eyebrow: "Coach", title: "Sign in to chat with your coach",
                    bodyText: "Ask about today's plan, meal swaps, macros or your shopping list.",
                    buttonTitle: "Sign in to chat with your coach", onSignIn: { showSignIn = true }
                ).padding(HarvestTheme.S.sectionPadding).frame(maxWidth: 520, maxHeight: .infinity, alignment: .topLeading)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                            if model.sessionNeedsReauth {
                                ReauthPromptBanner(pendingCount: model.pendingCount) { showSignIn = true }
                            }
                            if model.coachLines.isEmpty {
                                Text("Ask about today's plan, swaps or shopping.")
                                    .typeStyle(HarvestTheme.T.bodyMd).foregroundStyle(HarvestTheme.textMuted)
                            }
                            ForEach(model.coachLines) { bubble($0).id($0.id) }
                        }.padding(HarvestTheme.S.sectionPadding)
                    }.onChange(of: model.coachLines.last?.text) { scrollToLast(proxy) }
                    .onChange(of: model.coachLines.count) { scrollToLast(proxy) }
                }
                if let error = model.errorText { StatusBanner(error, tone: .error).padding(.horizontal, HarvestTheme.S.lg) }
                AdaptiveStack(horizontalAlignment: .trailing, verticalAlignment: .center, spacing: HarvestTheme.S.sm) {
                    TextField("", text: $draft,
                              prompt: Text("Message the coach").foregroundStyle(HarvestTheme.textMuted), axis: .vertical)
                        .lineLimit(1...4).harvestField().accessibilityLabel("Message the coach")
                        .accessibilityHint("Ask about today's plan, meal swaps, or shopping").onSubmit(send)
                    Button("Send", action: send).buttonStyle(PillButtonStyle())
                        .disabled(model.coachRunning || draft.trimmed.isEmpty)
                        .accessibilityHint("Sends your message to the JADOS coach")
                }.padding(HarvestTheme.S.lg)
            }
        }.background(HarvestTheme.ground).harvestNav("Coach").toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                if model.isSignedIn {
                    Button("New chat", systemImage: "square.and.pencil") { draft = ""; model.newCoachThread() }
                        .accessibilityHint("Starts a fresh coach conversation")
                }
                SettingsToolbarButton(model: model)
            }
        }.signInSheet($showSignIn, model: model)
    }
    private func scrollToLast(_ proxy: ScrollViewProxy) {
        guard let id = model.coachLines.last?.id else { return }
        withAnimation(HarvestAccessibility.animation(.easeOut(duration: 0.2), reduceMotion: reduceMotion)) {
            proxy.scrollTo(id, anchor: .bottom)
        }
    }
    private func bubble(_ line: CompanionModel.CoachLine) -> some View {
        let mine = line.role == "user"
        return VStack(alignment: mine ? .trailing : .leading, spacing: HarvestTheme.S.sm) {
            if !line.text.isEmpty || line.cards.isEmpty {
                HarvestMessageBubble(mine: mine) {
                    Text(line.text.isEmpty ? "…" : line.text).typeStyle(HarvestTheme.T.bodyMd)
                        .foregroundStyle(mine ? HarvestTheme.ground : HarvestTheme.ink).textSelection(.enabled)
                        .accessibilityLabel(mine ? "You" : "Coach").accessibilityValue(line.text.isEmpty ? "Thinking" : line.text)
                }
            }
            if !mine { ForEach(line.cards) { activityCardView($0) } }
        }
    }
    private func activityCardView(_ card: CoachActivityCard) -> some View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
            AdaptiveRow(verticalAlignment: .firstTextBaseline, spacing: HarvestTheme.S.sm) {
                Text(card.title).typeStyle(HarvestTheme.T.headingSm)
                    .foregroundStyle(HarvestTheme.ink).accessibilityAddTraits(.isHeader)
            } trailing: {
                if let b = card.badge {
                    let blocked = b.lowercased().contains("block")
                    HarvestPill(text: b, fg: blocked ? HarvestTheme.redInk : HarvestTheme.tealLink,
                                bg: blocked ? HarvestTheme.redWash : HarvestTheme.recess)
                }
            }
            if let sub = card.subtitle {
                Text(sub).typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textSecondary)
            }
            if let m = card.macros {
                let (k, p, c, f) = (Int(m.kcal.rounded()), Int(m.protein.rounded()), Int(m.carbs.rounded()), Int(m.fat.rounded()))
                Text("\(k) kcal · P \(p) g · C \(c) g · F \(f) g")
                    .typeStyle(HarvestTheme.T.bodySm).monospacedDigit().foregroundStyle(HarvestTheme.tealLink)
                    .accessibilityLabel(HarvestAccessibility.coachMacrosSummary(m))
            }
            ForEach(card.items) { item in
                AdaptiveRow(verticalAlignment: .firstTextBaseline, spacing: HarvestTheme.S.sm) {
                    HStack(alignment: .firstTextBaseline, spacing: HarvestTheme.S.sm) {
                        Circle().fill(verdictColor(item.verdict)).frame(width: 7, height: 7).accessibilityHidden(true)
                        Text(item.label).typeStyle(HarvestTheme.T.bodyMd).foregroundStyle(HarvestTheme.ink)
                    }
                } trailing: {
                    if let d = item.detail, !d.isEmpty {
                        Text(d).typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textMuted)
                    }
                }.accessibilityElement(children: .combine).accessibilityValue(item.verdict?.capitalized ?? "")
            }
            if !card.quickReplies.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: HarvestTheme.S.sm) {
                        ForEach(card.quickReplies, id: \.self) { opt in
                            Button(opt) { Task { await model.sendCoach(opt) } }.buttonStyle(PillButtonStyle(prominent: false))
                                .disabled(model.coachRunning).accessibilityHint("Sends this reply to the coach")
                        }
                    }
                }
            }
        }.harvestCard()
    }
    private func verdictColor(_ verdict: String?) -> Color {
        switch verdict?.lowercased() {
        case "blocked", "avoid": HarvestTheme.redInk
        case "unverified": HarvestTheme.yellowInk
        case "allowed", "eats": HarvestTheme.teal
        default: HarvestTheme.textMuted
        }
    }
    private func send() { let t = draft; draft = ""; Task { await model.sendCoach(t) } }
}
