import SwiftUI
import MealCore

/// The coach over AG-UI 1.0 (streamed). Without the server route it says so and keeps the text.
public struct CoachView: SwiftUI.View {
    @Bindable var model: CompanionModel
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
                        if let id = model.coachLines.last?.id { proxy.scrollTo(id, anchor: .bottom) }
                    }
                }
                if let error = model.errorText { StatusBanner(error, tone: .error).padding(.horizontal, HarvestTheme.S.lg) }
                HStack(spacing: HarvestTheme.S.sm) {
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
                    .background(HarvestTheme.field, in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous)
                            .strokeBorder(HarvestTheme.hairline, lineWidth: 1)
                    )
                    .onSubmit(send)
                    Button("Send", action: send)
                        .buttonStyle(PillButtonStyle())
                        .disabled(model.coachRunning || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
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
            if model.isSignedIn {
                Button("New chat", systemImage: "square.and.pencil") {
                    draft = ""
                    model.newCoachThread()
                }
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
        return HStack {
            if mine { Spacer(minLength: 48) }
            SwiftUI.Text(line.text.isEmpty ? "…" : line.text)
                .typeStyle(HarvestTokens.Typography.bodyMd)
                .foregroundStyle(mine ? HarvestTheme.ground : HarvestTheme.ink)
                .padding(HarvestTheme.S.md)
                .background(mine ? HarvestTheme.ink : HarvestTheme.recess,
                            in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
                .textSelection(.enabled)
            if !mine { Spacer(minLength: 48) }
        }
    }

    private func send() {
        let text = draft
        draft = ""
        Task { await model.sendCoach(text) }
    }
}
