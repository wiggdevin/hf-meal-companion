import SwiftUI
import MealCore
import MealAPI

/// Native High Frequency sign-in screen supporting 6-digit email codes (OTP) and email + password.
public struct SignInView: SwiftUI.View {
    private enum Mode: String, CaseIterable, Identifiable {
        case emailCode = "Email code"
        case password = "Password"
        var id: String { rawValue }
    }

    @Bindable var model: CompanionModel
    private let dismissLabel: String?
    private let onDismiss: (() -> Void)?
    private let onSignedIn: (() -> Void)?

    @State private var mode: Mode = .emailCode
    @State private var email = ""
    @State private var code = ""
    @State private var password = ""
    @State private var serverURL = ""
    @State private var codeSent = false
    @State private var showServerAddress = false
    @State private var isBusy = false
    @State private var errorMessage: String?
    @State private var infoMessage: String?

    public init(
        model: CompanionModel,
        dismissLabel: String? = "Browse offline",
        onDismiss: (() -> Void)? = nil,
        onSignedIn: (() -> Void)? = nil
    ) {
        self.model = model
        self.dismissLabel = dismissLabel
        self.onDismiss = onDismiss
        self.onSignedIn = onSignedIn
    }

    public var body: some SwiftUI.View {
        ScrollView {
            VStack(alignment: .leading, spacing: HarvestTheme.S.xl) {
                header
                formCard
                serverDisclosure
                if let onDismiss, let dismissLabel {
                    HStack {
                        Spacer()
                        Button(dismissLabel) { onDismiss() }
                            .typeStyle(HarvestTokens.Typography.labelMd)
                            .foregroundStyle(HarvestTheme.textMuted)
                            .frame(minHeight: HarvestTheme.S.touchTarget)
                            .disabled(isBusy)
                        Spacer()
                    }
                }
            }
            .padding(HarvestTheme.S.xl)
            .frame(maxWidth: 480, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(HarvestTheme.ground.ignoresSafeArea())
        .preferredColorScheme(.light)
        .tint(HarvestTheme.ink)
        .onAppear {
            if serverURL.isEmpty {
                serverURL = model.effectiveServerURL
            }
        }
        .onChange(of: mode) { _, _ in
            errorMessage = nil
            infoMessage = nil
        }
    }

    private var header: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
            Eyebrow("High Frequency")
            SwiftUI.Text("Meal Companion")
                .typeStyle(HarvestTokens.Typography.displayMd)
                .foregroundStyle(HarvestTheme.ink)
            SwiftUI.Text("Sign in to sync your meals, shopping list, coach and Apple Health.")
                .typeStyle(HarvestTokens.Typography.bodyMd)
                .foregroundStyle(HarvestTheme.textSecondary)
        }
        .padding(.top, HarvestTheme.S.lg)
    }

    private var formCard: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.lg) {
            Picker("Sign-in method", selection: $mode) {
                ForEach(Mode.allCases) { option in
                    SwiftUI.Text(option.rawValue).tag(option)
                }
            }
            .pickerStyle(.segmented)
            .disabled(isBusy)

            VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                Eyebrow("Email")
                TextField(
                    "",
                    text: $email,
                    prompt: SwiftUI.Text("you@example.com").foregroundStyle(HarvestTheme.textMuted)
                )
                .textContentType(.emailAddress)
                #if os(iOS)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                #endif
                .autocorrectionDisabled()
                .foregroundStyle(HarvestTheme.ink)
                .tint(HarvestTheme.ink)
                .padding(HarvestTheme.S.md)
                .background(HarvestTheme.field, in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous)
                        .strokeBorder(HarvestTheme.hairline, lineWidth: 1)
                )
                .disabled(isBusy)
                .onSubmit {
                    if mode == .emailCode && !codeSent {
                        Task { await sendCode() }
                    }
                }
            }

            if mode == .emailCode {
                emailCodeSection
            } else {
                passwordSection
            }

            if let infoMessage {
                StatusBanner(infoMessage, tone: .info)
            }
            if let errorMessage {
                StatusBanner(errorMessage, tone: .error)
            }
        }
        .harvestCard()
    }

    @ViewBuilder
    private var emailCodeSection: some SwiftUI.View {
        if codeSent {
            VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                Eyebrow("Sign-in code")
                TextField(
                    "",
                    text: $code,
                    prompt: SwiftUI.Text("6-digit code").foregroundStyle(HarvestTheme.textMuted)
                )
                .textContentType(.oneTimeCode)
                #if os(iOS)
                .keyboardType(.numberPad)
                .textInputAutocapitalization(.never)
                #endif
                .autocorrectionDisabled()
                .foregroundStyle(HarvestTheme.ink)
                .tint(HarvestTheme.ink)
                .typeStyle(HarvestTokens.Typography.numeralMd)
                .padding(HarvestTheme.S.md)
                .background(HarvestTheme.field, in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous)
                        .strokeBorder(HarvestTheme.hairline, lineWidth: 1)
                )
                .disabled(isBusy)
                .onSubmit {
                    Task { await verifyCode() }
                }
            }

            Button {
                Task { await verifyCode() }
            } label: {
                primaryButtonLabel("Verify & Sign in")
            }
            .buttonStyle(PillButtonStyle())
            .disabled(isBusy || !canVerifyCode)

            Button {
                Task { await sendCode() }
            } label: {
                SwiftUI.Text("Send a new code")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(PillButtonStyle(prominent: false))
            .disabled(isBusy || !hasEmail)
        } else {
            Button {
                Task { await sendCode() }
            } label: {
                primaryButtonLabel("Send 6-digit code")
            }
            .buttonStyle(PillButtonStyle())
            .disabled(isBusy || !hasEmail)
        }
    }

    @ViewBuilder
    private var passwordSection: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
            Eyebrow("Password")
            SecureField(
                "",
                text: $password,
                prompt: SwiftUI.Text("Password").foregroundStyle(HarvestTheme.textMuted)
            )
            .textContentType(.password)
            .foregroundStyle(HarvestTheme.ink)
            .tint(HarvestTheme.ink)
            .padding(HarvestTheme.S.md)
            .background(HarvestTheme.field, in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous)
                    .strokeBorder(HarvestTheme.hairline, lineWidth: 1)
            )
            .disabled(isBusy)
            .onSubmit {
                Task { await signInPassword() }
            }
        }

        Button {
            Task { await signInPassword() }
        } label: {
            primaryButtonLabel("Sign in")
        }
        .buttonStyle(PillButtonStyle())
        .disabled(isBusy || !hasEmail || password.isEmpty)
    }

    private var serverDisclosure: some SwiftUI.View {
        DisclosureGroup("Server address", isExpanded: $showServerAddress) {
            VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
                TextField(
                    "",
                    text: $serverURL,
                    prompt: SwiftUI.Text(MealServerDefaults.defaultServerURL).foregroundStyle(HarvestTheme.textMuted)
                )
                .textContentType(.URL)
                #if os(iOS)
                .keyboardType(.URL)
                .textInputAutocapitalization(.never)
                #endif
                .autocorrectionDisabled()
                .foregroundStyle(HarvestTheme.ink)
                .tint(HarvestTheme.ink)
                .padding(HarvestTheme.S.md)
                .background(HarvestTheme.field, in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous)
                        .strokeBorder(HarvestTheme.hairline, lineWidth: 1)
                )
                .disabled(isBusy)

                SwiftUI.Text("Pre-filled with your Meal Companion server. Change only if self-hosting.")
                    .typeStyle(HarvestTokens.Typography.bodySm)
                    .foregroundStyle(HarvestTheme.textMuted)
            }
            .padding(.top, HarvestTheme.S.sm)
        }
        .tint(HarvestTheme.ink)
        .foregroundStyle(HarvestTheme.textSecondary)
        .harvestCard()
    }

    @ViewBuilder
    private func primaryButtonLabel(_ title: String) -> some SwiftUI.View {
        HStack(spacing: HarvestTheme.S.sm) {
            if isBusy {
                ProgressView()
                    .tint(HarvestTheme.ground)
                    .controlSize(.small)
            }
            SwiftUI.Text(title)
        }
        .frame(maxWidth: .infinity)
    }

    private var hasEmail: Bool {
        !email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private var canVerifyCode: Bool {
        let trimmed = code.trimmingCharacters(in: .whitespacesAndNewlines)
        return hasEmail && (6...10).contains(trimmed.count) && trimmed.allSatisfy(\.isNumber)
    }

    private func sendCode() async {
        errorMessage = nil
        infoMessage = nil
        isBusy = true
        defer { isBusy = false }
        do {
            try await model.sendEmailCode(serverURL: serverURL, email: email)
            codeSent = true
            code = ""
            infoMessage = "Code sent. Check your email and enter the 6-digit code below."
        } catch {
            errorMessage = Self.friendlyError(error)
        }
    }

    private func verifyCode() async {
        errorMessage = nil
        infoMessage = nil
        isBusy = true
        defer { isBusy = false }
        do {
            try await model.verifyEmailCode(serverURL: serverURL, email: email, code: code)
            onSignedIn?()
        } catch {
            errorMessage = Self.friendlyError(error)
        }
    }

    private func signInPassword() async {
        errorMessage = nil
        infoMessage = nil
        isBusy = true
        defer { isBusy = false }
        do {
            try await model.signInWithPassword(serverURL: serverURL, email: email, password: password)
            password = ""
            onSignedIn?()
        } catch {
            errorMessage = Self.friendlyError(error)
        }
    }

    static func friendlyError(_ error: Error) -> String {
        if let apiError = error as? MealAPIError {
            switch apiError {
            case .http(_, _, let message) where !message.isEmpty:
                return message
            case .decoding(let detail) where !detail.isEmpty:
                return detail
            case .notConfigured(let detail):
                return detail
            default:
                return apiError.description
            }
        }
        return error.localizedDescription
    }
}
