import SwiftUI
import MealCore
import MealAPI

/// Server, account and the three separate credentials. Saved tokens are never shown again.
public struct SettingsView: SwiftUI.View {
    @Bindable var model: CompanionModel
    @State private var server = ""
    @State private var account = ""
    @State private var secretDrafts: [SecretKind: String] = [:]

    public init(model: CompanionModel) { self.model = model }

    public var body: some SwiftUI.View {
        Form {
            Section {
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
                Button("Save") { model.saveServer(url: server, accountId: account) }
            } header: {
                SwiftUI.Text("Server")
            } footer: {
                SwiftUI.Text("Your own deployment. Targets and plans always come from it; this app never makes up numbers.")
            }
            Section {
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
            } header: {
                SwiftUI.Text("Credentials")
            } footer: {
                SwiftUI.Text("Kept in the Keychain on this device, each separate: the Health sync token can only send health data, the MCP token can only use the agent tools.")
            }
            Section("Apple Health") {
                Picker("Upload format", selection: Binding(get: { model.ingestMode }, set: { model.setIngestMode($0) })) {
                    SwiftUI.Text("Current server (v1)").tag(HealthIngestMode.v1Compatible)
                    SwiftUI.Text("Native HealthKit (v2)").tag(HealthIngestMode.v2)
                }
                if let last = model.settings.lastHealthSync {
                    LabeledContent("Last sync", value: last.formatted(date: .abbreviated, time: .shortened))
                }
            }
            Section("Offline") {
                LabeledContent("Waiting to sync", value: "\(model.pendingCount)")
                Button("Discard unsent changes", role: .destructive) { Task { await model.clearQueue() } }
                    .disabled(model.pendingCount == 0)
            }
            if let notice = model.notice { StatusBanner(notice, tone: .info) }
            if let error = model.errorText { StatusBanner(error, tone: .error) }
        }
        .formStyle(.grouped)
        .navigationTitle("Settings")
        .onAppear {
            server = model.settings.serverURL ?? ""
            account = model.settings.accountId ?? ""
        }
    }

    private func binding(_ kind: SecretKind) -> Binding<String> {
        Binding(get: { secretDrafts[kind, default: ""] }, set: { secretDrafts[kind] = $0 })
    }
}
