import SwiftUI
import MealCore
import MealAPI

/// Account sign-in, Apple Health sync, offline queue, and an Advanced drawer for manual overrides.
public struct SettingsView: SwiftUI.View {
    @Bindable var model: CompanionModel
    @State private var server = ""
    @State private var account = ""
    @State private var secretDrafts: [SecretKind: String] = [:]
    @State private var showSignIn = false
    @State private var showAdvanced = false

    public init(model: CompanionModel) { self.model = model }

    public var body: some SwiftUI.View {
        Form {
            accountSection
            healthSection
            offlineSection
            advancedSection
            if let notice = model.notice { StatusBanner(notice, tone: .info) }
            if let error = model.errorText { StatusBanner(error, tone: .error) }
        }
        .formStyle(.grouped)
        .navigationTitle("Settings")
        #if os(iOS)
        .toolbarTitleDisplayMode(.inline)
        #endif
        .onAppear {
            syncDraftFields()
        }
        .onChange(of: model.settings) { _, _ in
            syncDraftFields()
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

    private var accountSection: some SwiftUI.View {
        Section {
            if model.isSignedIn {
                HStack {
                    VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                        SwiftUI.Text("Signed in")
                            .typeStyle(HarvestTokens.Typography.labelMd)
                            .foregroundStyle(HarvestTheme.ink)
                        if let host = model.settings.validatedServerURL?.host {
                            SwiftUI.Text(host)
                                .typeStyle(HarvestTokens.Typography.bodySm)
                                .foregroundStyle(HarvestTheme.textMuted)
                        }
                    }
                    Spacer()
                    Image(systemName: "checkmark.circle.fill")
                        .foregroundStyle(HarvestTheme.teal)
                        .accessibilityLabel("Signed in")
                }
                if let accountId = model.accountId {
                    LabeledContent("Account", value: Self.shortAccountId(accountId))
                }
                Button("Sign out", role: .destructive) {
                    model.signOut()
                }
            } else {
                VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                    SwiftUI.Text("Sign in to sync your meals, shopping list, coach and Apple Health.")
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
                .padding(.vertical, HarvestTheme.S.xs)
            }
        } header: {
            SwiftUI.Text("Account")
        }
    }

    private var healthSection: some SwiftUI.View {
        Section("Apple Health") {
            if model.health.isAvailable {
                Button("Allow Apple Health") {
                    Task { await model.requestHealthAccess() }
                }
                Button("Sync Apple Health now") {
                    Task { await model.syncHealth() }
                }
                .disabled(!model.isSignedIn)
            }
            Picker("Upload format", selection: Binding(get: { model.ingestMode }, set: { model.setIngestMode($0) })) {
                SwiftUI.Text("Current server (v1)").tag(HealthIngestMode.v1Compatible)
                SwiftUI.Text("Native HealthKit (v2)").tag(HealthIngestMode.v2)
            }
            if let last = model.settings.lastHealthSync {
                LabeledContent("Last sync", value: last.formatted(date: .abbreviated, time: .shortened))
            }
            if let status = model.healthStatus {
                SwiftUI.Text(status)
                    .typeStyle(HarvestTokens.Typography.bodySm)
                    .foregroundStyle(HarvestTheme.textSecondary)
            }
        }
    }

    private var offlineSection: some SwiftUI.View {
        Section("Offline") {
            LabeledContent("Waiting to sync", value: "\(model.pendingCount)")
            Button("Discard unsent changes", role: .destructive) { Task { await model.clearQueue() } }
                .disabled(model.pendingCount == 0)
        }
    }

    private var advancedSection: some SwiftUI.View {
        Section {
            DisclosureGroup("Advanced", isExpanded: $showAdvanced) {
                VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                    VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                        Eyebrow("Server")
                        TextField("Server (https://…)", text: $server)
                            .textContentType(.URL)
                            #if os(iOS)
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            #endif
                            .autocorrectionDisabled()
                        TextField("Account id", text: $account)
                            .autocorrectionDisabled()
                            #if os(iOS)
                            .textInputAutocapitalization(.never)
                            #endif
                        Button("Save server & account") {
                            model.saveServer(url: server, accountId: account)
                        }
                    }

                    Divider()

                    VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                        Eyebrow("Credentials")
                        ForEach(SecretKind.allCases, id: \.self) { kind in
                            VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                                HStack {
                                    SwiftUI.Text(kind.title.capitalized).typeStyle(HarvestTokens.Typography.labelMd)
                                    Spacer()
                                    SwiftUI.Text(model.hasSecret(kind) ? "Saved" : "Not saved")
                                        .typeStyle(HarvestTokens.Typography.bodySm)
                                        .foregroundStyle(model.hasSecret(kind) ? HarvestTheme.tealLink : HarvestTheme.textMuted)
                                }
                                HStack {
                                    SecureField("Paste to replace", text: binding(kind))
                                    Button(secretDrafts[kind, default: ""].isEmpty ? "Remove" : "Save") {
                                        model.saveSecret(secretDrafts[kind, default: ""], kind: kind)
                                        secretDrafts[kind] = ""
                                    }
                                    .disabled(!model.hasSecret(kind) && secretDrafts[kind, default: ""].isEmpty)
                                }
                            }
                        }
                        SwiftUI.Text("Kept in the Keychain on this device, each separate: the Health sync token can only send health data, the MCP token can only use the agent tools.")
                            .typeStyle(HarvestTokens.Typography.bodySm)
                            .foregroundStyle(HarvestTheme.textMuted)
                    }
                }
                .padding(.vertical, HarvestTheme.S.xs)
            }
        }
    }

    private func syncDraftFields() {
        server = model.effectiveServerURL
        account = model.settings.accountId ?? ""
    }

    private func binding(_ kind: SecretKind) -> Binding<String> {
        Binding(get: { secretDrafts[kind, default: ""] }, set: { secretDrafts[kind] = $0 })
    }

    private static func shortAccountId(_ id: String) -> String {
        id.count > 12 ? "\(id.prefix(8))…" : id
    }
}
