import SwiftUI
import MealCore
import MealAPI

public struct SocialMessagesView: View {
    private struct StateData { var threads: [SocialMessageThread] = []; var isLoading = false; var showNewDM = false; var error: String? }
    @Bindable var model: CompanionModel
    @State private var st = StateData()
    public init(model: CompanionModel) { self.model = model }
    public var body: some View {
        List {
            if let err = st.error { Section { StatusBanner(err, tone: .error) } }
            if st.isLoading && st.threads.isEmpty { ProgressView() }
            else if st.threads.isEmpty {
                VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
                    Text("No direct messages yet").typeStyle(HarvestTheme.T.labelMd).foregroundStyle(HarvestTheme.ink)
                    Text("Share a meal post or message another member by @handle.")
                        .typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textMuted)
                }.padding(.vertical, HarvestTheme.S.xs)
            } else {
                ForEach(st.threads) { thread in
                    NavigationLink { SocialThreadDetailView(model: model, thread: thread) } label: {
                        HStack(spacing: HarvestTheme.S.md) {
                            VStack(alignment: .leading, spacing: 2) {
                                AdaptiveStack(spacing: HarvestTheme.S.xs) {
                                    Text("@\(thread.peerHandle)").typeStyle(HarvestTheme.T.labelMd).foregroundStyle(HarvestTheme.ink)
                                    if let tribe = thread.peerTribe { JadasTribeBadge(tribe) }
                                }
                                if let last = thread.lastMessage, !last.isEmpty {
                                    Text(last).typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textSecondary).lineLimit(2)
                                }
                            }
                            Spacer()
                        }.frame(minHeight: HarvestTheme.S.touchTarget).contentShape(Rectangle())
                    }.accessibilityElement(children: .combine).accessibilityHint("Opens conversation with @\(thread.peerHandle)")
                }
            }
        }.harvestNav("Messages").toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                Button("New DM", systemImage: "square.and.pencil") { st.showNewDM = true }
                SettingsToolbarButton(model: model)
            }
        }.task { await loadThreads() }.refreshable { await loadThreads() }.sheet(isPresented: $st.showNewDM) {
            NavigationStack { DMComposerSheet(model: model) { st.showNewDM = false; Task { await loadThreads() } } }
        }
    }
    private func loadThreads() async {
        guard model.isSignedIn else { return }
        st.isLoading = true; st.error = nil; defer { st.isLoading = false }
        do { st.threads = try await model.apiClient().fetchSocialMessages().conversations }
        catch { st.error = model.formatAPIError(error, subject: "Messages", fallback: "Couldn't finish that message request. Try again.") }
    }
}

private struct SocialThreadDetailView: View {
    private struct StateData {
        var messages: [SocialMessage] = []; var draft = ""
        var isLoading = false; var isSending = false; var error: String?
    }
    @Bindable var model: CompanionModel; let thread: SocialMessageThread
    @State private var st = StateData()
    var body: some View {
        VStack(spacing: 0) {
            if let err = st.error { StatusBanner(err, tone: .error).padding(HarvestTheme.S.md) }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
                    if st.isLoading && st.messages.isEmpty { ProgressView() }
                    ForEach(st.messages) { msg in
                        let myId = model.socialProfile?.id ?? "", myHandle = model.socialProfile?.handle ?? ""
                        let mine = (!myId.isEmpty && msg.senderProfileId == myId) || (!myHandle.isEmpty && msg.senderHandle == myHandle)
                        HarvestMessageBubble(mine: mine) {
                            VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                                if let s = msg.sharedPostId, !s.isEmpty {
                                    Label("Shared JADOS post", systemImage: "play.rectangle.fill")
                                        .typeStyle(HarvestTheme.T.eyebrowSm)
                                        .foregroundStyle(mine ? HarvestTheme.bone : HarvestTheme.textSecondary)
                                }
                                Text(msg.body).typeStyle(HarvestTheme.T.bodyMd)
                                    .foregroundStyle(mine ? HarvestTheme.ground : HarvestTheme.ink)
                            }
                        }.accessibilityElement(children: .combine).accessibilityLabel(mine ? "You" : "@\(thread.peerHandle)")
                        .accessibilityValue(msg.sharedPostId?.isEmpty == false ? "Shared JADOS post. \(msg.body)" : msg.body)
                    }
                }.padding(HarvestTheme.S.md)
            }
            AdaptiveStack(horizontalAlignment: .trailing, verticalAlignment: .center, spacing: HarvestTheme.S.sm) {
                TextField("Message @\(thread.peerHandle)…", text: $st.draft, axis: .vertical)
                    .lineLimit(1...4).harvestField().accessibilityLabel("Message @\(thread.peerHandle)")
                Button("Send") { Task { await send() } }.buttonStyle(PillButtonStyle())
                    .disabled(st.isSending || st.draft.trimmed.isEmpty)
            }.padding(HarvestTheme.S.md).background(HarvestTheme.ground)
        }.background(HarvestTheme.ground).harvestNav("@\(thread.peerHandle)").task { await loadMessages() }
    }
    private func dmError(_ error: Error) -> String {
        model.formatAPIError(error, subject: "Messages", fallback: "Couldn't finish that message request. Try again.")
    }
    private func loadMessages() async {
        st.isLoading = true; st.error = nil; defer { st.isLoading = false }
        do { st.messages = try await model.apiClient().fetchSocialMessages(conversationId: thread.conversationId).messages }
        catch { st.error = dmError(error) }
    }
    private func send() async {
        let t = st.draft.trimmed; guard !t.isEmpty else { return }
        st.isSending = true; st.error = nil; defer { st.isSending = false }
        do {
            st.messages.append(try await model.apiClient().sendSocialMessage(SocialMessageSendDTO(
                conversationId: thread.conversationId, recipientProfileId: thread.peerId.isEmpty ? nil : thread.peerId, body: t
            ))); st.draft = ""
        } catch { st.error = dmError(error) }
    }
}
