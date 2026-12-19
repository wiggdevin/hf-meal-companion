import SwiftUI
import MealCore
import MealAPI

public struct SettingsView: View {
    private struct FormState {
        var server = ""; var account = ""; var secretDrafts: [SecretKind: String] = [:]
        var showSignIn = false; var showAdvanced = false
    }
    @Bindable var model: CompanionModel
    @State private var s = FormState()
    public init(model: CompanionModel) { self.model = model }
    public var body: some View {
        Form {
            accountSection
            connectionsSection
            healthSection
            offlineSection
            advancedSection
            if let notice = model.notice { StatusBanner(notice, tone: .info) }
            if let error = model.errorText { StatusBanner(error, tone: .error) }
        }.formStyle(.grouped).harvestNav("Settings")
        .onAppear(perform: syncDraftFields).onChange(of: model.settings) { _, _ in syncDraftFields() }
        .signInSheet($s.showSignIn, model: model)
    }
    private var accountSection: some View {
        Section("Account") {
            if model.isSignedIn {
                AdaptiveRow(spacing: HarvestTheme.S.sm) {
                    VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                        Text("Signed in").typeStyle(HarvestTheme.T.labelMd).foregroundStyle(HarvestTheme.ink)
                        if let host = model.settings.validatedServerURL?.host {
                            Text(host).typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textMuted)
                        }
                    }
                } trailing: {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(HarvestTheme.teal).accessibilityHidden(true)
                }.accessibilityElement(children: .combine)
                if let id = model.accountId {
                    LabeledContent("Account", value: id.count > 12 ? "\(id.prefix(8))…" : id).accessibilityElement(children: .combine)
                }
                if model.sessionNeedsReauth {
                    StatusBanner("Session expired. Sign in again to resume sync.", tone: .warning)
                    Button("Sign in again") { s.showSignIn = true }.buttonStyle(PillButtonStyle())
                }
                Button(role: .destructive) { model.signOut() } label: { Text("Sign out").accessibleTouchTarget() }
                    .accessibilityHint("Signs out of JADOS on this device")
            } else {
                VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                    Text("Sign in to sync your meals, shopping list, coach and Apple Health.")
                        .typeStyle(HarvestTheme.T.bodyMd).foregroundStyle(HarvestTheme.textSecondary)
                    Button { s.showSignIn = true } label: { Text("Sign in").frame(maxWidth: .infinity) }
                        .buttonStyle(PillButtonStyle())
                }.padding(.vertical, HarvestTheme.S.xs)
            }
        }
    }
    private var connectionsSection: some View {
        Section("Token Connections") {
            tokenRow("Apple Health ingest token", model.healthTokenStatus, model.hasSecret(.healthIngest))
            tokenRow("Coach & MCP token", model.mcpStatus, model.hasSecret(.mcp))
            if model.hasSecret(.session) {
                let needs = !model.mcpStatus.isReady || !model.healthTokenStatus.isReady
                Button { Task { await model.reconnectTokens() } } label: {
                    BusyLabel(busy: model.isProvisioningTokens,
                              title: model.isProvisioningTokens ? "Reconnecting Tokens…" : "Reconnect Tokens",
                              tint: needs ? HarvestTheme.ground : HarvestTheme.ink)
                }.buttonStyle(PillButtonStyle(prominent: needs)).disabled(model.isProvisioningTokens)
            }
        }
    }
    private func tokenRow(_ title: String, _ status: TokenProvisionStatus, _ hasSecret: Bool) -> some View {
        let (label, color): (String, Color) = switch status {
        case .ready: ("Ready", HarvestTheme.tealLink)
        case .failed: ("Failed", HarvestTheme.redInk)
        case .unknown: (hasSecret ? "Saved" : "Not connected", hasSecret ? HarvestTheme.tealLink : HarvestTheme.textMuted)
        }
        return VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
            AdaptiveRow(spacing: HarvestTheme.S.xs) { Text(title).typeStyle(HarvestTheme.T.labelMd) } trailing: {
                Text(label).typeStyle(HarvestTheme.T.bodySm).foregroundStyle(color)
            }
            if case .failed(let r) = status {
                Text(r).typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.redInk)
            }
        }.accessibilityElement(children: .combine)
    }
    private var healthSection: some View {
        Section("Apple Health") {
            if model.health.isAvailable {
                Button("Allow Apple Health") { Task { await model.requestHealthAccess() } }
                Button("Sync Apple Health now") { Task { await model.syncHealth() } }.disabled(!model.isSignedIn)
            }
            Picker("Upload format", selection: Binding(get: { model.ingestMode }, set: { model.setIngestMode($0) })) {
                Text("Current server (v1)").tag(HealthIngestMode.v1Compatible)
                Text("Native HealthKit (v2)").tag(HealthIngestMode.v2)
            }
            if let last = model.settings.lastHealthSync {
                LabeledContent("Last sync", value: last.formatted(date: .abbreviated, time: .shortened))
            }
            if let s = model.healthStatus {
                Text(s).typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textSecondary)
            }
        }
    }
    private var offlineSection: some View {
        Section("Offline") {
            LabeledContent("Waiting to sync", value: "\(model.pendingCount)")
            if model.queuePausedForAuth {
                Text("Queue paused until you sign in again (no changes dropped).")
                    .typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.yellowInk)
            }
            if !model.conflictMutations.isEmpty {
                LabeledContent("Conflicts for review", value: "\(model.conflictMutations.count)")
                ForEach(model.conflictMutations) { c in
                    AdaptiveRow(spacing: HarvestTheme.S.sm) {
                        Text(c.conflictDetail ?? c.kind.rawValue)
                            .typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.yellowInk)
                    } trailing: {
                        ConflictDiscardButton(model: model, id: c.id, label: c.kind.rawValue.replacingOccurrences(of: "_", with: " "))
                    }
                }
            }
            if model.pendingCount > 0 && !model.sessionNeedsReauth {
                Button("Retry queued changes") { Task { await model.retryQueuedMutations() } }
            }
            Button("Discard unsent changes", role: .destructive) { Task { await model.clearQueue() } }
                .disabled(model.pendingCount == 0)
        }
    }
    private var advancedSection: some View {
        Section {
            DisclosureGroup("Advanced", isExpanded: $s.showAdvanced) {
                VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                    VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                        Eyebrow("Server")
                        TextField("Server (https://…)", text: $s.server).urlField()
                        TextField("Account id", text: $s.account).noAutocap()
                        Button("Save server & account") { model.saveServer(url: s.server, accountId: s.account) }
                    }
                    Divider().accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                        Eyebrow("Credentials")
                        ForEach(SecretKind.allCases, id: \.self) { kind in
                            let draft = s.secretDrafts[kind, default: ""], saved = model.hasSecret(kind)
                            VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                                AdaptiveRow(spacing: HarvestTheme.S.xs) {
                                    Text(kind.title.capitalized).typeStyle(HarvestTheme.T.labelMd)
                                } trailing: {
                                    Text(saved ? "Saved" : "Not saved").typeStyle(HarvestTheme.T.bodySm)
                                        .foregroundStyle(saved ? HarvestTheme.tealLink : HarvestTheme.textMuted)
                                }.accessibilityElement(children: .combine)
                                AdaptiveStack(spacing: HarvestTheme.S.sm) {
                                    SecureField("Paste to replace", text: Binding(
                                        get: { s.secretDrafts[kind, default: ""] }, set: { s.secretDrafts[kind] = $0 }
                                    )).accessibilityLabel("\(kind.title.capitalized) credential")
                                    Button { model.saveSecret(draft, kind: kind); s.secretDrafts[kind] = "" } label: {
                                        Text(draft.isEmpty ? "Remove" : "Save").accessibleTouchTarget()
                                    }.accessibilityLabel("\(draft.isEmpty ? "Remove" : "Save") \(kind.title) credential")
                                    .disabled(!saved && draft.isEmpty)
                                }
                            }
                        }
                        Text("Kept in the Keychain on this device, each separate: "
                            + "the Health sync token can only send health data, " + "the MCP token can only use the agent tools.")
                            .typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textMuted)
                    }
                }.padding(.vertical, HarvestTheme.S.xs)
            }
        }
    }
    private func syncDraftFields() { s.server = model.effectiveServerURL; s.account = model.settings.accountId ?? "" }
}
