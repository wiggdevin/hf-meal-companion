import SwiftUI
import MealCore
import MealAPI

/// JADOS Direct Messages inbox & thread detail with 422 quality-gate handling.
public struct SocialMessagesView: SwiftUI.View {
    @Bindable var model: CompanionModel

    @State private var threads: [SocialMessageThread] = []
    @State private var isLoading = false
    @State private var errorMessage: String?
    @State private var showNewDM = false

    public init(model: CompanionModel) { self.model = model }

    public var body: some SwiftUI.View {
        List {
            if let errorMessage {
                Section { StatusBanner(errorMessage, tone: .error) }
            }
            if isLoading && threads.isEmpty {
                ProgressView()
            } else if threads.isEmpty {
                VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
                    SwiftUI.Text("No direct messages yet")
                        .typeStyle(HarvestTokens.Typography.labelMd)
                        .foregroundStyle(HarvestTheme.ink)
                    SwiftUI.Text("Share a meal post or message another member by @handle.")
                        .typeStyle(HarvestTokens.Typography.bodySm)
                        .foregroundStyle(HarvestTheme.textMuted)
                }
                .padding(.vertical, HarvestTheme.S.xs)
            } else {
                ForEach(threads) { thread in
                    NavigationLink {
                        SocialThreadDetailView(model: model, thread: thread)
                    } label: {
                        HStack(spacing: HarvestTheme.S.md) {
                            VStack(alignment: .leading, spacing: 2) {
                                AdaptiveStack(spacing: HarvestTheme.S.xs) {
                                    SwiftUI.Text("@\(thread.peerHandle)")
                                        .typeStyle(HarvestTokens.Typography.labelMd)
                                        .foregroundStyle(HarvestTheme.ink)
                                    if let tribe = thread.peerTribe {
                                        JadasTribeBadge(tribe)
                                    }
                                }
                                if let last = thread.lastMessage, !last.isEmpty {
                                    SwiftUI.Text(last)
                                        .typeStyle(HarvestTokens.Typography.bodySm)
                                        .foregroundStyle(HarvestTheme.textSecondary)
                                        .lineLimit(2)
                                }
                            }
                            Spacer()
                        }
                        .frame(minHeight: HarvestTheme.S.touchTarget)
                        .contentShape(Rectangle())
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityHint("Opens conversation with @\(thread.peerHandle)")
                }
            }
        }
        .navigationTitle("Messages")
        #if os(iOS)
        .toolbarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                Button("New DM", systemImage: "square.and.pencil") {
                    showNewDM = true
                }
                SettingsToolbarButton(model: model)
            }
        }
        .task { await loadThreads() }
        .refreshable { await loadThreads() }
        .sheet(isPresented: $showNewDM) {
            NavigationStack {
                NewDMComposerSheet(model: model) {
                    showNewDM = false
                    Task { await loadThreads() }
                }
            }
        }
    }

    private func loadThreads() async {
        guard model.isSignedIn else { return }
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }
        do {
            let api = try model.apiClient()
            let response = try await api.fetchSocialMessages()
            threads = response.conversations
        } catch let apiError as MealAPIError {
            if apiError.isAuthFailure { model.noteAPIError(apiError) }
            errorMessage = apiError.description
        } catch {
            errorMessage = UserErrorFormatter.format(error, subject: "Messages", fallback: "Couldn't finish that message request. Try again.")
        }
    }
}

private struct SocialThreadDetailView: SwiftUI.View {
    @Bindable var model: CompanionModel
    let thread: SocialMessageThread

    @State private var messages: [SocialMessage] = []
    @State private var draft = ""
    @State private var isLoading = false
    @State private var isSending = false
    @State private var errorMessage: String?

    var body: some SwiftUI.View {
        VStack(spacing: 0) {
            if let errorMessage {
                StatusBanner(errorMessage, tone: .error)
                    .padding(HarvestTheme.S.md)
            }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
                    if isLoading && messages.isEmpty {
                        ProgressView()
                    }
                    ForEach(messages) { msg in
                        let myProfileId = model.socialProfile?.id ?? ""
                        let myHandle = model.socialProfile?.handle ?? ""
                        let mine = (!myProfileId.isEmpty && msg.senderProfileId == myProfileId)
                            || (!myHandle.isEmpty && msg.senderHandle == myHandle)
                        HStack {
                            if mine { Spacer(minLength: 48) }
                            VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                                if let sharedId = msg.sharedPostId, !sharedId.isEmpty {
                                    SwiftUI.Label("Shared JADOS post", systemImage: "play.rectangle.fill")
                                        .typeStyle(HarvestTokens.Typography.eyebrowSm)
                                        .foregroundStyle(mine ? HarvestTheme.bone : HarvestTheme.textSecondary)
                                }
                                SwiftUI.Text(msg.body)
                                    .typeStyle(HarvestTokens.Typography.bodyMd)
                                    .foregroundStyle(mine ? HarvestTheme.ground : HarvestTheme.ink)
                            }
                            .padding(HarvestTheme.S.md)
                            .background(
                                mine ? HarvestTheme.ink : HarvestTheme.recess,
                                in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous)
                            )
                            .accessibilityElement(children: .combine)
                            .accessibilityLabel(mine ? "You" : "@\(thread.peerHandle)")
                            .accessibilityValue(msg.sharedPostId?.isEmpty == false ? "Shared JADOS post. \(msg.body)" : msg.body)
                            if !mine { Spacer(minLength: 48) }
                        }
                    }
                }
                .padding(HarvestTheme.S.md)
            }

            AdaptiveStack(horizontalAlignment: .trailing, verticalAlignment: .center, spacing: HarvestTheme.S.sm) {
                TextField("Message @\(thread.peerHandle)…", text: $draft, axis: .vertical)
                    .lineLimit(1...4)
                    .padding(HarvestTheme.S.md)
                    .frame(minHeight: HarvestTheme.S.touchTarget)
                    .background(HarvestTheme.field, in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
                    .accessibilityLabel("Message @\(thread.peerHandle)")
                Button("Send") {
                    Task { await send() }
                }
                .buttonStyle(PillButtonStyle())
                .disabled(isSending || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(HarvestTheme.S.md)
            .background(HarvestTheme.ground)
        }
        .background(HarvestTheme.ground)
        .navigationTitle("@\(thread.peerHandle)")
        #if os(iOS)
        .toolbarTitleDisplayMode(.inline)
        #endif
        .task { await loadMessages() }
    }

    private func loadMessages() async {
        isLoading = true
        errorMessage = nil
        defer { isLoading = false }
        do {
            let api = try model.apiClient()
            let response = try await api.fetchSocialMessages(conversationId: thread.conversationId)
            messages = response.messages
        } catch let apiError as MealAPIError {
            errorMessage = apiError.description
        } catch {
            errorMessage = UserErrorFormatter.format(error, subject: "Messages", fallback: "Couldn't finish that message request. Try again.")
        }
    }

    private func send() async {
        let trimmed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        isSending = true
        errorMessage = nil
        defer { isSending = false }
        do {
            let api = try model.apiClient()
            let sent = try await api.sendSocialMessage(
                SocialMessageSendDTO(
                    conversationId: thread.conversationId,
                    recipientProfileId: thread.peerId.isEmpty ? nil : thread.peerId,
                    body: trimmed
                )
            )
            messages.append(sent)
            draft = ""
        } catch let apiError as MealAPIError {
            errorMessage = apiError.description
        } catch {
            errorMessage = UserErrorFormatter.format(error, subject: "Messages", fallback: "Couldn't finish that message request. Try again.")
        }
    }
}

private struct NewDMComposerSheet: SwiftUI.View {
    @Bindable var model: CompanionModel
    let onSent: () -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var recipientHandle = ""
    @State private var messageBody = ""
    @State private var isSending = false
    @State private var errorMessage: String?

    var body: some SwiftUI.View {
        Form {
            Section("New Message") {
                TextField("Recipient @handle", text: $recipientHandle)
                    .autocorrectionDisabled()
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    #endif
                TextField("Message", text: $messageBody, axis: .vertical)
                    .lineLimit(2...5)
            }
            if let errorMessage {
                Section { StatusBanner(errorMessage, tone: .error) }
            }
            Section {
                Button {
                    Task { await send() }
                } label: {
                    SwiftUI.Text(isSending ? "Sending…" : "Send Message")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(PillButtonStyle())
                .disabled(
                    isSending
                        || recipientHandle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        || messageBody.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                )
            }
        }
        .navigationTitle("New Direct Message")
        #if os(iOS)
        .toolbarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Cancel") { dismiss() }
            }
        }
    }

    private func send() async {
        isSending = true
        errorMessage = nil
        defer { isSending = false }
        let handle = recipientHandle.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "@", with: "")
        let text = messageBody.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            let api = try model.apiClient()
            _ = try await api.sendSocialMessage(
                SocialMessageSendDTO(recipientHandle: handle, body: text)
            )
            onSent()
        } catch let apiError as MealAPIError {
            errorMessage = apiError.description
        } catch {
            errorMessage = UserErrorFormatter.format(error, subject: "Messages", fallback: "Couldn't finish that message request. Try again.")
        }
    }
}
