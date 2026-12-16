import SwiftUI
import MealCore
import MealAPI

/// Native JADOS sign-in screen supporting 1-tap Google sign-in, 6-digit email codes (OTP), and email + password.
public struct SignInView: SwiftUI.View {
    private enum Mode: String, CaseIterable, Identifiable {
        case emailCode = "Email code"
        case password = "Password"
        var id: String { rawValue }
    }

    private enum BusyAction: Equatable {
        case google
        case email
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
    @State private var busyAction: BusyAction?
    @State private var errorMessage: String?
    @State private var infoMessage: String?

    private var isBusy: Bool { busyAction != nil }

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
                        Button {
                            onDismiss()
                        } label: {
                            SwiftUI.Text(dismissLabel)
                                .typeStyle(HarvestTokens.Typography.labelMd)
                                .foregroundStyle(HarvestTheme.textMuted)
                                .accessibleTouchTarget()
                        }
                        .buttonStyle(.plain)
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
            Eyebrow("Just A Dash Of Sugar", isHeader: false)
            SwiftUI.Text("JADOS")
                .typeStyle(HarvestTokens.Typography.displayMd)
                .foregroundStyle(HarvestTheme.ink)
                .accessibilityAddTraits(.isHeader)
            SwiftUI.Text("Sign in to sync your meals, shopping list, coach, Apple Health and the JADOS community.")
                .typeStyle(HarvestTokens.Typography.bodyMd)
                .foregroundStyle(HarvestTheme.textSecondary)
        }
        .padding(.top, HarvestTheme.S.lg)
    }

    private var formCard: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.lg) {
            googleSignInButton
            emailDivider

            Picker("Sign-in method", selection: $mode) {
                ForEach(Mode.allCases) { option in
                    SwiftUI.Text(option.rawValue).tag(option)
                }
            }
            .pickerStyle(.segmented)
            .disabled(isBusy)

            VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                Eyebrow("Email", isHeader: false)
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
                .frame(minHeight: HarvestTheme.S.touchTarget)
                .background(HarvestTheme.field, in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous)
                        .strokeBorder(HarvestTheme.hairline, lineWidth: 1)
                )
                .accessibilityLabel("Email address")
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

    private var googleSignInButton: some SwiftUI.View {
        Button {
            Task { await signInWithGoogle() }
        } label: {
            HStack(spacing: HarvestTheme.S.sm) {
                if busyAction == .google {
                    ProgressView()
                        .tint(HarvestTheme.ground)
                        .controlSize(.small)
                        .accessibilityHidden(true)
                } else {
                    SwiftUI.Text("G")
                        .font(.system(size: 13, weight: .bold, design: .rounded))
                        .foregroundStyle(HarvestTheme.ink)
                        .frame(width: 22, height: 22)
                        .background(HarvestTheme.ground, in: Circle())
                        .accessibilityHidden(true)
                }
                SwiftUI.Text(busyAction == .google ? "Continuing with Google…" : "Continue with Google")
            }
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(PillButtonStyle())
        .disabled(isBusy)
    }

    private var emailDivider: some SwiftUI.View {
        HStack(spacing: HarvestTheme.S.md) {
            Rectangle()
                .fill(HarvestTheme.hairline)
                .frame(height: 1)
            SwiftUI.Text("or use email")
                .typeStyle(HarvestTokens.Typography.eyebrowSm)
                .foregroundStyle(HarvestTheme.textMuted)
                .fixedSize()
            Rectangle()
                .fill(HarvestTheme.hairline)
                .frame(height: 1)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Or use email")
    }

    @ViewBuilder
    private var emailCodeSection: some SwiftUI.View {
        if codeSent {
            VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                Eyebrow("Sign-in code", isHeader: false)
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
                .frame(minHeight: HarvestTheme.S.touchTarget)
                .background(HarvestTheme.field, in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous)
                        .strokeBorder(HarvestTheme.hairline, lineWidth: 1)
                )
                .accessibilityLabel("6-digit sign-in code")
                .disabled(isBusy)
                .onSubmit {
                    Task { await verifyCode() }
                }
            }

            Button {
                Task { await verifyCode() }
            } label: {
                emailButtonLabel("Verify & Sign in", prominent: canVerifyCode)
            }
            .buttonStyle(PillButtonStyle(prominent: canVerifyCode))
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
                emailButtonLabel("Send 6-digit code", prominent: hasEmail)
            }
            .buttonStyle(PillButtonStyle(prominent: hasEmail))
            .disabled(isBusy || !hasEmail)
        }
    }

    @ViewBuilder
    private var passwordSection: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
            Eyebrow("Password", isHeader: false)
            SecureField(
                "",
                text: $password,
                prompt: SwiftUI.Text("Password").foregroundStyle(HarvestTheme.textMuted)
            )
            .textContentType(.password)
            .foregroundStyle(HarvestTheme.ink)
            .tint(HarvestTheme.ink)
            .padding(HarvestTheme.S.md)
            .frame(minHeight: HarvestTheme.S.touchTarget)
            .background(HarvestTheme.field, in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous)
                    .strokeBorder(HarvestTheme.hairline, lineWidth: 1)
            )
            .accessibilityLabel("Password")
            .disabled(isBusy)
            .onSubmit {
                Task { await signInPassword() }
            }
        }

        let canSubmitPassword = hasEmail && !password.isEmpty
        Button {
            Task { await signInPassword() }
        } label: {
            emailButtonLabel("Sign in", prominent: canSubmitPassword)
        }
        .buttonStyle(PillButtonStyle(prominent: canSubmitPassword))
        .disabled(isBusy || !canSubmitPassword)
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
                .frame(minHeight: HarvestTheme.S.touchTarget)
                .background(HarvestTheme.field, in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous)
                        .strokeBorder(HarvestTheme.hairline, lineWidth: 1)
                )
                .accessibilityLabel("Server address")
                .disabled(isBusy)

                SwiftUI.Text("Pre-filled with your JADOS server. Change only if self-hosting.")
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
    private func emailButtonLabel(_ title: String, prominent: Bool) -> some SwiftUI.View {
        HStack(spacing: HarvestTheme.S.sm) {
            if busyAction == .email {
                ProgressView()
                    .tint(prominent ? HarvestTheme.ground : HarvestTheme.ink)
                    .controlSize(.small)
                    .accessibilityHidden(true)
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

    private func signInWithGoogle() async {
        errorMessage = nil
        infoMessage = nil
        busyAction = .google
        defer { busyAction = nil }
        do {
            try await model.signInWithGoogle(serverURL: serverURL)
            onSignedIn?()
        } catch GoogleAuthError.cancelled {
            // Silently clear busy state when the user dismisses the Google sign-in sheet.
        } catch {
            errorMessage = Self.friendlyError(error)
        }
    }

    private func sendCode() async {
        errorMessage = nil
        infoMessage = nil
        busyAction = .email
        defer { busyAction = nil }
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
        busyAction = .email
        defer { busyAction = nil }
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
        busyAction = .email
        defer { busyAction = nil }
        do {
            try await model.signInWithPassword(serverURL: serverURL, email: email, password: password)
            password = ""
            onSignedIn?()
        } catch {
            errorMessage = Self.friendlyError(error)
        }
    }

    static func friendlyError(_ error: Error) -> String {
        if let googleError = error as? GoogleAuthError {
            return googleError.errorDescription ?? googleError.localizedDescription
        }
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
