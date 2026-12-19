import SwiftUI
import MealCore
import MealAPI

public struct SignInView: View {
    private enum Mode: String, CaseIterable, Identifiable {
        case emailCode = "Email code", password = "Password"
        var id: String { rawValue }
    }
    private enum BusyAction: Equatable { case google, email }
    private struct AuthState {
        var mode: Mode = .emailCode; var email = ""; var code = ""; var password = ""; var serverURL = ""
        var codeSent = false; var showServer = false; var busy: BusyAction?; var error: String?; var info: String? }
    @Bindable var model: CompanionModel
    private let dismissLabel: String?; private let onDismiss: (() -> Void)?; private let onSignedIn: (() -> Void)?
    @State private var s = AuthState()
    private var isBusy: Bool { s.busy != nil }
    private var hasEmail: Bool { !s.email.trimmed.isEmpty }
    private var canVerifyCode: Bool {
        let t = s.code.trimmed
        return hasEmail && (6...10).contains(t.count) && t.allSatisfy(\.isNumber)
    }
    public init(model: CompanionModel, dismissLabel: String? = "Browse offline",
                onDismiss: (() -> Void)? = nil, onSignedIn: (() -> Void)? = nil) {
        self.model = model; self.dismissLabel = dismissLabel; self.onDismiss = onDismiss; self.onSignedIn = onSignedIn
    }
    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: HarvestTheme.S.xl) {
                VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
                    Eyebrow("Just A Dash Of Sugar", isHeader: false)
                    Text("JADOS").typeStyle(HarvestTheme.T.displayMd).foregroundStyle(HarvestTheme.ink)
                        .accessibilityAddTraits(.isHeader)
                    Text("Sign in to sync your meals, shopping list, coach, Apple Health and the JADOS community.")
                        .typeStyle(HarvestTheme.T.bodyMd).foregroundStyle(HarvestTheme.textSecondary)
                }.padding(.top, HarvestTheme.S.lg)
                formCard
                serverDisclosure
                if let onDismiss, let dismissLabel {
                    Button(action: onDismiss) {
                        Text(dismissLabel).typeStyle(HarvestTheme.T.labelMd)
                            .foregroundStyle(HarvestTheme.textMuted).accessibleTouchTarget()
                    }.buttonStyle(.plain).disabled(isBusy).frame(maxWidth: .infinity)
                }
            }.padding(HarvestTheme.S.xl).frame(maxWidth: 480, alignment: .leading).frame(maxWidth: .infinity)
        }.background(HarvestTheme.ground.ignoresSafeArea()).preferredColorScheme(.light).tint(HarvestTheme.ink)
        .onAppear { if s.serverURL.isEmpty { s.serverURL = model.effectiveServerURL } }
        .onChange(of: s.mode) { _, _ in s.error = nil; s.info = nil }
    }
    private var formCard: some View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.lg) {
            googleSignInButton
            emailDivider
            Picker("Sign-in method", selection: $s.mode) {
                ForEach(Mode.allCases) { Text($0.rawValue).tag($0) }
            }.pickerStyle(.segmented).disabled(isBusy)
            authField("Email", "you@example.com", $s.email, "Email address") {
                if s.mode == .emailCode && !s.codeSent { Task { await sendCode() } }
            }.textContentType(.emailAddress).noAutocap()
            #if os(iOS)
            .keyboardType(.emailAddress)
            #endif
            if s.mode == .emailCode { emailCodeSection } else { passwordSection }
            if let info = s.info { StatusBanner(info, tone: .info) }
            if let err = s.error { StatusBanner(err, tone: .error) }
        }.harvestCard()
    }
    private var googleSignInButton: some View {
        Button { Task { await runAuth(.google) { try await model.signInWithGoogle(serverURL: s.serverURL); onSignedIn?() } } } label: {
            HStack(spacing: HarvestTheme.S.sm) {
                if s.busy == .google {
                    ProgressView().tint(HarvestTheme.ground).controlSize(.small).accessibilityHidden(true)
                } else {
                    Text("G").font(.system(size: 13, weight: .bold, design: .rounded)).foregroundStyle(HarvestTheme.ink)
                        .frame(width: 22, height: 22).background(HarvestTheme.ground, in: Circle()).accessibilityHidden(true)
                }
                Text(s.busy == .google ? "Continuing with Google…" : "Continue with Google")
            }.frame(maxWidth: .infinity)
        }.buttonStyle(PillButtonStyle()).disabled(isBusy)
    }
    private var emailDivider: some View {
        HStack(spacing: HarvestTheme.S.md) {
            Rectangle().fill(HarvestTheme.hairline).frame(height: 1)
            Text("or use email").typeStyle(HarvestTheme.T.eyebrowSm).foregroundStyle(HarvestTheme.textMuted).fixedSize()
            Rectangle().fill(HarvestTheme.hairline).frame(height: 1)
        }.accessibilityElement(children: .ignore).accessibilityLabel("Or use email")
    }
    @ViewBuilder private var emailCodeSection: some View {
        if s.codeSent {
            authField("Sign-in code", "6-digit code", $s.code, "6-digit sign-in code", style: HarvestTheme.T.numeralMd) {
                Task { await verifyCode() }
            }.textContentType(.oneTimeCode).noAutocap()
            #if os(iOS)
            .keyboardType(.numberPad)
            #endif
            actionBtn("Verify & Sign in", prominent: canVerifyCode, enabled: canVerifyCode) { await verifyCode() }
            Button { Task { await sendCode() } } label: { Text("Send a new code").frame(maxWidth: .infinity) }
                .buttonStyle(PillButtonStyle(prominent: false)).disabled(isBusy || !hasEmail)
        } else { actionBtn("Send 6-digit code", prominent: hasEmail, enabled: hasEmail) { await sendCode() } }
    }
    @ViewBuilder private var passwordSection: some View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
            Eyebrow("Password", isHeader: false)
            SecureField("", text: $s.password, prompt: Text("Password").foregroundStyle(HarvestTheme.textMuted))
                .textContentType(.password).harvestField().accessibilityLabel("Password")
                .disabled(isBusy).onSubmit { Task { await signInPassword() } }
        }
        let ok = hasEmail && !s.password.isEmpty
        actionBtn("Sign in", prominent: ok, enabled: ok) { await signInPassword() }
    }
    private var serverDisclosure: some View {
        DisclosureGroup("Server address", isExpanded: $s.showServer) {
            VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
                TextField("", text: $s.serverURL,
                          prompt: Text(MealServerDefaults.defaultServerURL).foregroundStyle(HarvestTheme.textMuted))
                    .urlField().harvestField().accessibilityLabel("Server address").disabled(isBusy)
                Text("Pre-filled with your JADOS server. Change only if self-hosting.")
                    .typeStyle(HarvestTheme.T.bodySm).foregroundStyle(HarvestTheme.textMuted)
            }.padding(.top, HarvestTheme.S.sm)
        }.tint(HarvestTheme.ink).foregroundStyle(HarvestTheme.textSecondary).harvestCard()
    }
    private func authField(_ label: String, _ prompt: String, _ text: Binding<String>, _ a11y: String,
                           style: HarvestTokens.TypeStyle? = nil, onSubmit: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
            Eyebrow(label, isHeader: false)
            let f = TextField("", text: text, prompt: Text(prompt).foregroundStyle(HarvestTheme.textMuted))
                .harvestField().accessibilityLabel(a11y).disabled(isBusy).onSubmit(onSubmit)
            if let style { f.typeStyle(style) } else { f }
        }
    }
    private func actionBtn(_ title: String, prominent: Bool, enabled: Bool, _ action: @escaping () async -> Void) -> some View {
        Button { Task { await action() } } label: {
            BusyLabel(busy: s.busy == .email, title: title, tint: prominent ? HarvestTheme.ground : HarvestTheme.ink)
        }.buttonStyle(PillButtonStyle(prominent: prominent)).disabled(isBusy || !enabled)
    }
    private func runAuth(_ action: BusyAction, _ work: () async throws -> Void) async {
        s.error = nil; s.info = nil; s.busy = action; defer { s.busy = nil }
        do { try await work() } catch GoogleAuthError.cancelled {} catch { s.error = Self.friendlyError(error) }
    }
    private func sendCode() async {
        await runAuth(.email) {
            try await model.sendEmailCode(serverURL: s.serverURL, email: s.email)
            s.codeSent = true; s.code = ""; s.info = "Code sent. Check your email and enter the 6-digit code below."
        }
    }
    private func verifyCode() async {
        await runAuth(.email) {
            try await model.verifyEmailCode(serverURL: s.serverURL, email: s.email, code: s.code); onSignedIn?()
        }
    }
    private func signInPassword() async {
        await runAuth(.email) {
            try await model.signInWithPassword(serverURL: s.serverURL, email: s.email, password: s.password)
            s.password = ""; onSignedIn?()
        }
    }
    static func friendlyError(_ error: Error) -> String {
        if let g = error as? GoogleAuthError { return g.errorDescription ?? "Google sign-in didn't finish. Please try again." }
        return UserErrorFormatter.format(error, subject: "Sign-in", fallback: "Sign-in didn't finish. Please try again.")
    }
}
