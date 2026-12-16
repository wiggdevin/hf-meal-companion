import SwiftUI
import UIKit
import WebKit
import MealCore
import MealAPI
import MealPersistence
import HealthKitBridge
import HarvestUI

/// Full-screen native iOS shell that renders the live Vercel JADOS app pixel-for-pixel in a
/// tuned `WKWebView`, while bridging native Apple capabilities that Safari/PWA cannot access:
/// - 1-tap Google Sign-In via `ASWebAuthenticationSession` (intercepting `/api/auth/google` so
///   Google never rejects the embedded WebView with `disallowed_useragent`) + automatic cookie
///   injection into `WKHTTPCookieStore`.
/// - Two-way session sync between `WKHTTPCookieStore` and iOS Keychain (`CompanionModel`),
///   automatically provisioning Apple HealthKit & MCP device tokens.
/// - Native `window.jadasNative` JS bridge for Apple HealthKit authorization & live sync.
/// - Native camera, microphone, and photo permissions for barcode scan, voice log & selfie video.
@MainActor
struct JADASWebShellView: View {
    @Bindable var model: CompanionModel
    @State private var bridge = JADASWebBridgeState()
    @State private var showNativeTools = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            Color("LaunchGround").ignoresSafeArea()

            JADASWebViewRepresentable(
                model: model,
                bridge: bridge,
                onOpenNativeTools: { showNativeTools = true }
            )
            .ignoresSafeArea()

            if bridge.isInitialLoading && bridge.loadError == nil {
                JadosLaunch(tint: bridge.tint)
                    .transition(reduceMotion ? .opacity : .opacity.combined(with: .scale(scale: 1.045)))
            }

            if bridge.isAuthenticatingGoogle {
                googleAuthOverlay
                    .transition(.opacity)
            }

            if let errorText = bridge.loadError {
                offlineOverlay(errorText)
                    .transition(.opacity)
            }
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.22), value: bridge.isInitialLoading)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: bridge.isAuthenticatingGoogle)
        .sheet(isPresented: $showNativeTools) {
            NativeDeviceToolsSheet(
                model: model,
                onReloadWeb: {
                    showNativeTools = false
                    bridge.reloadRequested += 1
                },
                onServerChanged: {
                    showNativeTools = false
                    bridge.serverReloadRequested += 1
                }
            )
            .preferredColorScheme(.dark)
            .tint(bridge.tint)
            .presentationDragIndicator(.visible)
            .presentationCornerRadius(34)
        }
    }

    private var googleAuthOverlay: some View {
        VStack(spacing: HarvestTheme.S.md) {
            ProgressView()
                .tint(.primary)
                .accessibilityHidden(true)
            SwiftUI.Text("Signing in with Google…")
                .typeStyle(HarvestTokens.Typography.labelMd)
                .foregroundStyle(.primary)
        }
        .padding(.horizontal, HarvestTheme.S.xl)
        .padding(.vertical, HarvestTheme.S.lg)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: HarvestTheme.R.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: HarvestTheme.R.lg, style: .continuous)
                .strokeBorder(HarvestTheme.hairline, lineWidth: 1)
        )
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Signing in with Google")
    }

    private func offlineOverlay(_ message: String) -> some View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.lg) {
            Spacer()
            VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                Text("CONNECTION ISSUE").font(.caption.monospaced()).foregroundStyle(bridge.tint)
                    .accessibilityHidden(true)
                SwiftUI.Text("Could not load JADOS")
                    .typeStyle(HarvestTokens.Typography.headingSm)
                    .foregroundStyle(.white)
                    .accessibilityAddTraits(.isHeader)
                SwiftUI.Text(message)
                    .typeStyle(HarvestTokens.Typography.bodyMd)
                    .foregroundStyle(.secondary)
                AdaptiveStack(spacing: HarvestTheme.S.sm) {
                    Button {
                        bridge.loadError = nil
                        bridge.isInitialLoading = true
                        bridge.reloadRequested += 1
                    } label: {
                        SwiftUI.Text("Try again")
                            .accessibleTouchTarget()
                    }
                    .buttonStyle(.borderedProminent).tint(bridge.tint).foregroundStyle(.black)
                    .accessibilityHint("Reloads the JADOS web app")

                    Button {
                        showNativeTools = true
                    } label: {
                        SwiftUI.Text("Apple Health & Tools")
                            .accessibleTouchTarget()
                    }
                    .buttonStyle(.bordered).tint(.white)
                    .accessibilityHint("Opens Apple Health sync and server tools")
                }
            }
            .padding(20)
            .background(Color(white: 0.08), in: RoundedRectangle(cornerRadius: 27, style: .continuous))
            Spacer()
        }
        .padding(HarvestTheme.S.xl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color("LaunchGround").ignoresSafeArea())
    }
}

@MainActor
@Observable
final class JADASWebBridgeState {
    var tint = Color(red: 1, green: 0.384, blue: 0.267)
    var isInitialLoading = true
    var isAuthenticatingGoogle = false
    var loadError: String?
    var reloadRequested = 0
    var serverReloadRequested = 0
}

// MARK: - WKWebView Representable & Native Bridge Coordinator

private struct JADASWebViewRepresentable: UIViewRepresentable {
    var model: CompanionModel
    var bridge: JADASWebBridgeState
    var onOpenNativeTools: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(model: model, bridge: bridge, onOpenNativeTools: onOpenNativeTools)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.defaultWebpagePreferences.allowsContentJavaScript = true

        let userContent = WKUserContentController()
        let script = WKUserScript(
            source: Self.bridgeScript,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        userContent.addUserScript(script)
        userContent.add(context.coordinator, name: Coordinator.messageHandlerName)
        config.userContentController = userContent

        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        webView.isOpaque = false
        let groundColor = UIColor(named: "LaunchGround") ?? .black
        webView.backgroundColor = groundColor
        webView.scrollView.backgroundColor = groundColor
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        #if DEBUG
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }
        #endif

        config.websiteDataStore.httpCookieStore.add(context.coordinator)
        context.coordinator.attach(webView)
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {
        context.coordinator.handleUpdates(
            reloadCount: bridge.reloadRequested,
            serverReloadCount: bridge.serverReloadRequested
        )
    }

    static func dismantleUIView(_ webView: WKWebView, coordinator: Coordinator) {
        webView.configuration.websiteDataStore.httpCookieStore.remove(coordinator)
        webView.configuration.userContentController.removeScriptMessageHandler(forName: Coordinator.messageHandlerName)
    }

    private static let bridgeScript = """
    (function() {
      if (window.jadasNative) return;
      function post(action, payload) {
        try {
          if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.jadasNative) {
            window.webkit.messageHandlers.jadasNative.postMessage(Object.assign({ action: action }, payload || {}));
          }
        } catch (_) {}
      }
      window.jadasNative = {
        isNativeIOS: true,
        authorizeHealth: function() { post('authorizeHealth'); },
        syncHealth: function() { post('syncHealth'); },
        getHealthStatus: function() { post('getHealthStatus'); },
        showCookTimer: function(end, step, total) { post('showCookTimer', {end:end,step:step,total:total}); },
        hideCookTimer: function() { post('hideCookTimer'); },
        feedback: function(kind) { post('feedback', {kind:kind}); },
        getMealReminders: function(payload) { post('getMealReminders', payload); },
        setMealReminders: function(payload) { post('setMealReminders', payload); },
        clearMealReminders: function(payload) { post('clearMealReminders', payload); },
        setLook: function(look) { post('look', {look:look}); },
        openNativeTools: function() { post('openNativeTools'); }
      };
    })();
    """
}

extension JADASWebViewRepresentable {
    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKHTTPCookieStoreObserver {
        static let messageHandlerName = "jadasNative"

        private let model: CompanionModel
        private let bridge: JADASWebBridgeState
        private let onOpenNativeTools: () -> Void
        private weak var webView: WKWebView?

        private var lastReloadCount = 0
        private var lastServerReloadCount = 0
        private var lastSyncedCookieFingerprint: String?
        private var cookieSyncTask: Task<Void, Never>?
        private var isSyncingHealth = false
        private var mealReminderTask: Task<Void, Never>?
        private var lastTouch = Date.distantPast

        init(model: CompanionModel, bridge: JADASWebBridgeState, onOpenNativeTools: @escaping () -> Void) {
            self.model = model
            self.bridge = bridge
            self.onOpenNativeTools = onOpenNativeTools
        }

        private var serverURL: URL {
            model.settings.validatedServerURL
                ?? URL(string: MealServerDefaults.defaultServerURL)!
        }

        private var serverOrigin: String {
            ServerOrigin.normalize(serverURL)
        }

        func attach(_ webView: WKWebView) {
            self.webView = webView
            Task { @MainActor [weak self] in
                await self?.bootstrapAndLoad(path: "/")
            }
        }

        func handleUpdates(reloadCount: Int, serverReloadCount: Int) {
            if serverReloadCount != lastServerReloadCount {
                lastServerReloadCount = serverReloadCount
                lastReloadCount = reloadCount
                Task { @MainActor [weak self] in
                    await self?.bootstrapAndLoad(path: "/")
                }
                return
            }
            if reloadCount != lastReloadCount {
                lastReloadCount = reloadCount
                if let webView, webView.url != nil {
                    webView.reload()
                } else {
                    Task { @MainActor [weak self] in
                        await self?.bootstrapAndLoad(path: "/")
                    }
                }
            }
        }

        private func bootstrapAndLoad(path: String) async {
            await model.load()
            await seedWebViewCookiesFromKeychain()
            loadRelativePath(path)

            // Failsafe: never leave the launch overlay up longer than 8 seconds.
            Task { @MainActor [weak self] in
                try? await Task.sleep(for: .seconds(8))
                if self?.bridge.isInitialLoading == true {
                    self?.bridge.isInitialLoading = false
                }
            }
        }

        private func loadRelativePath(_ path: String) {
            guard let webView else { return }
            let cleanPath = Self.safeRelativePath(path)
            let url = URL(string: cleanPath, relativeTo: serverURL)?.absoluteURL ?? serverURL
            var request = URLRequest(url: url)
            // Keep the preview toolbar out of the phone UI. Other servers keep their usual request.
            if url.host?.lowercased().hasSuffix(".vercel.app") == true {
                request.setValue("1", forHTTPHeaderField: "x-vercel-skip-toolbar")
            }
            request.cachePolicy = .useProtocolCachePolicy
            webView.load(request)
        }

        private func seedWebViewCookiesFromKeychain() async {
            guard let webView,
                  let accountId = model.accountId,
                  let cookieHeader = try? model.secrets.read(.session, baseURL: serverURL, account: accountId),
                  !cookieHeader.isEmpty,
                  let host = serverURL.host else {
                return
            }
            let pairs = SupabaseSessionCookieParser.parseCookieHeader(cookieHeader)
            guard !pairs.isEmpty else { return }
            let isSecure = serverURL.scheme?.lowercased() == "https"
            let cookieStore = webView.configuration.websiteDataStore.httpCookieStore
            let expires = Date().addingTimeInterval(60 * 60 * 24 * 30)

            for pair in pairs {
                var props: [HTTPCookiePropertyKey: Any] = [
                    .domain: host,
                    .path: "/",
                    .name: pair.name,
                    .value: pair.value,
                    .expires: expires,
                ]
                if isSecure {
                    props[.secure] = "TRUE"
                }
                if let cookie = HTTPCookie(properties: props) {
                    await cookieStore.setCookie(cookie)
                }
            }
            lastSyncedCookieFingerprint = "\(accountId)|\(cookieHeader)"
        }

        // MARK: - WKNavigationDelegate

        func webView(
            _ webView: WKWebView,
            decidePolicyFor navigationAction: WKNavigationAction,
            decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
        ) {
            guard let url = navigationAction.request.url else {
                decisionHandler(.allow)
                return
            }

            let targetOrigin = ServerOrigin.normalize(url)

            // Intercept 1-tap Google OAuth on our JADAS origin and run native ASWebAuthenticationSession
            // so Google never blocks the embedded WKWebView with `403 disallowed_useragent`.
            if targetOrigin == serverOrigin && url.path == "/api/auth/google" {
                let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
                let nextPath = components?.queryItems?.first(where: { $0.name == "next" })?.value ?? "/"
                decisionHandler(.cancel)
                Task { @MainActor [weak self] in
                    await self?.runNativeGoogleSignIn(nextPath: nextPath)
                }
                return
            }

            // External user-tapped links open in Safari; keep same-origin & auth/media flows in-app.
            if navigationAction.navigationType == .linkActivated,
               let scheme = url.scheme?.lowercased(),
               (scheme == "http" || scheme == "https"),
               targetOrigin != serverOrigin {
                UIApplication.shared.open(url)
                decisionHandler(.cancel)
                return
            }

            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
            bridge.loadError = nil
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            bridge.isInitialLoading = false
            bridge.loadError = nil
            scheduleCookieSyncFromWebView()
            Task { @MainActor [weak self] in
                await self?.pushHealthStatusToWeb()
            }
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            handleLoadError(error)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            handleLoadError(error)
        }

        private func handleLoadError(_ error: Error) {
            let nsError = error as NSError
            // Ignore cancelled navigations (such as our intercepted Google OAuth redirect or rapid taps).
            if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled {
                return
            }
            if nsError.domain == "WebKitErrorDomain" && nsError.code == 102 {
                return
            }
            bridge.isInitialLoading = false
            bridge.loadError = error.localizedDescription
        }

        // MARK: - Native Google OAuth -> WebView Cookie Injection

        private func runNativeGoogleSignIn(nextPath: String) async {
            guard !bridge.isAuthenticatingGoogle else { return }
            bridge.isAuthenticatingGoogle = true
            defer { bridge.isAuthenticatingGoogle = false }

            do {
                try await model.signInWithGoogle(serverURL: serverURL.absoluteString)
                await seedWebViewCookiesFromKeychain()
                loadRelativePath(nextPath)
                if await model.health.hasRequestedAuthorization() {
                    await model.startHealthObserving()
                    _ = await model.syncHealth()
                    await pushHealthStatusToWeb()
                }
            } catch let authError as GoogleAuthError where authError == .cancelled {
                // User cancelled the system Google sheet; stay on /sign-in quietly.
            } catch {
                showNativeAlert(title: "Sign-in failed", message: error.localizedDescription)
            }
        }

        // MARK: - Two-Way Cookie Sync (WebView -> Keychain & HealthKit)

        func cookiesDidChange(in cookieStore: WKHTTPCookieStore) {
            scheduleCookieSyncFromWebView()
        }

        private func scheduleCookieSyncFromWebView() {
            cookieSyncTask?.cancel()
            cookieSyncTask = Task { @MainActor [weak self] in
                try? await Task.sleep(for: .milliseconds(350))
                guard !Task.isCancelled else { return }
                await self?.syncCookiesFromWebViewToKeychain()
            }
        }

        private func serverCookies() async -> [HTTPCookie] {
            guard let webView, let targetHost = serverURL.host?.lowercased() else { return [] }
            let allCookies = await webView.configuration.websiteDataStore.httpCookieStore.allCookies()
            return allCookies.filter { cookie in
                let domain = cookie.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
                return domain == targetHost || targetHost.hasSuffix("." + domain)
            }
        }

        private func syncCookiesFromWebViewToKeychain() async {
            guard !bridge.isAuthenticatingGoogle, let webView, serverURL.host != nil else { return }
            let hostCookies = await serverCookies()
            let header = SupabaseSessionCookieParser.cookieHeader(from: hostCookies)
            if let userId = SupabaseSessionCookieParser.extractUserId(from: hostCookies), !header.isEmpty {
                await PhoneMealReminderCenter.scheduler.keepOnly(owner: mealReminderOwner(userId))
                let fingerprint = "\(userId)|\(header)"
                guard fingerprint != lastSyncedCookieFingerprint else { return }
                lastSyncedCookieFingerprint = fingerprint
                if model.accountId == userId && model.hasSecret(.session) {
                    try? model.secrets.write(header, kind: .session, baseURL: serverURL, account: userId)
                    await model.provisionTokens(force: false)
                } else {
                    await model.completeSignIn(serverURL: serverURL, accountId: userId, cookieHeader: header)
                }
                if await model.health.hasRequestedAuthorization() {
                    await model.startHealthObserving()
                    _ = await model.syncHealth()
                }
                await pushHealthStatusToWeb()
                return
            }

            // Only clear Keychain if the web app explicitly landed on /sign-in without session cookies.
            if let currentURL = webView.url,
               ServerOrigin.normalize(currentURL) == serverOrigin,
               currentURL.path.hasPrefix("/sign-in") {
                await PhoneMealReminderCenter.scheduler.keepOnly(owner: nil)
                guard model.isSignedIn else { return }
                lastSyncedCookieFingerprint = nil
                await CookLiveActivity.clear()
                model.signOut()
            }
        }

        // MARK: - WKScriptMessageHandler (window.jadasNative)

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == Self.messageHandlerName,
                  let body = message.body as? [String: Any],
                  let action = body["action"] as? String else {
                return
            }

            guard message.frameInfo.isMainFrame, let url = message.frameInfo.request.url,
                  ServerOrigin.normalize(url) == serverOrigin else { return }
            switch action {
            case "feedback":
                guard Date().timeIntervalSince(lastTouch) >= 0.09 else { return }
                switch body["kind"] as? String {
                case "select": UISelectionFeedbackGenerator().selectionChanged()
                case "light": UIImpactFeedbackGenerator(style: .soft).impactOccurred(intensity: 0.72)
                default: return
                }
                lastTouch = Date()
            case "look":
                switch body["look"] as? String {
                case "b": bridge.tint = Color(red: 0.525, green: 0.929, blue: 1)
                case "a": bridge.tint = Color(red: 0.949, green: 1, blue: 0.086)
                default: bridge.tint = Color(red: 1, green: 0.384, blue: 0.267)
                }
            case "showCookTimer":
                guard let end = body["end"] as? Double, let step = body["step"] as? Int,
                      let total = body["total"] as? Int else { return }
                Task { @MainActor [weak self] in
                    let ok = await CookLiveActivity.show(end: end, step: step, total: total)
                    let js = "window.dispatchEvent(new CustomEvent('jados:cook-timer', {detail: {ok: \(ok), end: \(end)}}))"
                    _ = try? await self?.webView?.evaluateJavaScript(js)
                }
            case "hideCookTimer":
                Task { await CookLiveActivity.clear() }
            case "authorizeHealth":
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    self.isSyncingHealth = true
                    await self.pushHealthStatusToWeb()
                    await self.ensureHealthTokenReady()
                    await self.model.requestHealthAccess()
                    _ = await self.model.syncHealth()
                    self.isSyncingHealth = false
                    await self.pushHealthStatusToWeb()
                }
            case "syncHealth":
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    self.isSyncingHealth = true
                    await self.pushHealthStatusToWeb()
                    await self.ensureHealthTokenReady()
                    _ = await self.model.syncHealth()
                    self.isSyncingHealth = false
                    await self.pushHealthStatusToWeb()
                }
            case "getHealthStatus":
                Task { @MainActor [weak self] in
                    await self?.pushHealthStatusToWeb()
                }
            case "getMealReminders", "setMealReminders", "clearMealReminders":
                let before = mealReminderTask
                mealReminderTask = Task { @MainActor [weak self] in
                    await before?.value
                    await self?.runMealReminders(action, body)
                }
            case "openNativeTools":
                onOpenNativeTools()
            default:
                break
            }
        }

        /// Guarantees the active WebView session cookie is in Keychain and an `apple_healthkit`
        /// ingest token has been minted before attempting to upload HealthKit samples/workouts.
        private func ensureHealthTokenReady() async {
            lastSyncedCookieFingerprint = nil
            await syncCookiesFromWebViewToKeychain()
            if !model.hasSecret(.healthIngest) {
                await model.provisionTokens(force: true)
            }
        }

        private func pushHealthStatusToWeb() async {
            guard let webView else { return }
            let authorized = await model.health.hasRequestedAuthorization()
            let lastSyncISO = model.settings.lastHealthSync.map { ISO8601DateFormatter().string(from: $0) }
            let payload: [String: Any] = [
                "available": model.health.isAvailable,
                "authorized": authorized,
                "syncing": isSyncingHealth,
                "status": model.healthStatus ?? "",
                "lastSync": lastSyncISO ?? "",
            ]
            guard let data = try? JSONSerialization.data(withJSONObject: payload),
                  let json = String(data: data, encoding: .utf8) else {
                return
            }
            let js = "window.dispatchEvent(new CustomEvent('jadas:health-status', { detail: \(json) }));"
            _ = try? await webView.evaluateJavaScript(js)
        }

        // MARK: - Meal reminders

        private func mealReminderOwner(_ userId: String) -> String {
            ServerOrigin.credentialAccount(baseURL: serverURL, accountId: userId)
        }

        /// Does one reminder message and answers with what iOS holds afterwards. A page whose account
        /// is not the signed-in one can only clear.
        private func runMealReminders(_ action: String, _ body: [String: Any]) async {
            guard let request = body["request"] as? String else { return }
            let scheduler = PhoneMealReminderCenter.scheduler
            let userId = SupabaseSessionCookieParser.extractUserId(from: await serverCookies())
            let state: MealReminderState
            if action == "clearMealReminders" {
                state = await scheduler.clear()
            } else if let userId, userId == body["account"] as? String, let ask = MealReminder.ask(from: body["ask"]) {
                let owner = mealReminderOwner(userId)
                if action == "setMealReminders" {
                    let plan = MealReminder.list(from: body["meals"])
                        .flatMap { MealReminderPlan(owner: owner, meals: $0) }
                    state = await scheduler.set(plan, ask: ask)
                } else {
                    state = await scheduler.read(owner: owner)
                }
            } else {
                state = await scheduler.refuse()
            }

            guard let webView, let url = webView.url, ServerOrigin.normalize(url) == serverOrigin,
                  let data = try? JSONSerialization.data(
                      withJSONObject: state.answer(to: request, zone: PhoneMealReminderCenter.zone)),
                  let json = String(data: data, encoding: .utf8) else { return }
            let js = "window.dispatchEvent(new CustomEvent('jados:meal-reminders', { detail: \(json) }));"
            _ = try? await webView.evaluateJavaScript(js)
        }

        // MARK: - WKUIDelegate (Camera/Mic, Alerts, Popups)

        func webView(
            _ webView: WKWebView,
            requestMediaCapturePermissionFor origin: WKSecurityOrigin,
            initiatedByFrame frame: WKFrameInfo,
            type: WKMediaCaptureType,
            decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void
        ) {
            if origin.host.lowercased() == serverURL.host?.lowercased() {
                decisionHandler(.grant)
            } else {
                decisionHandler(.prompt)
            }
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if let url = navigationAction.request.url {
                if ServerOrigin.normalize(url) == serverOrigin {
                    webView.load(navigationAction.request)
                } else {
                    UIApplication.shared.open(url)
                }
            }
            return nil
        }

        func webView(
            _ webView: WKWebView,
            runJavaScriptAlertPanelWithMessage message: String,
            initiatedByFrame frame: WKFrameInfo,
            completionHandler: @escaping @MainActor () -> Void
        ) {
            guard let presenter = Self.topViewController() else {
                completionHandler()
                return
            }
            let alert = UIAlertController(title: "JADOS", message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
            presenter.present(alert, animated: true)
        }

        func webView(
            _ webView: WKWebView,
            runJavaScriptConfirmPanelWithMessage message: String,
            initiatedByFrame frame: WKFrameInfo,
            completionHandler: @escaping @MainActor (Bool) -> Void
        ) {
            guard let presenter = Self.topViewController() else {
                completionHandler(false)
                return
            }
            let alert = UIAlertController(title: "JADOS", message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
            presenter.present(alert, animated: true)
        }

        func webView(
            _ webView: WKWebView,
            runJavaScriptTextInputPanelWithPrompt prompt: String,
            defaultText: String?,
            initiatedByFrame frame: WKFrameInfo,
            completionHandler: @escaping @MainActor (String?) -> Void
        ) {
            guard let presenter = Self.topViewController() else {
                completionHandler(nil)
                return
            }
            let alert = UIAlertController(title: "JADOS", message: prompt, preferredStyle: .alert)
            alert.addTextField { field in field.text = defaultText }
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
                completionHandler(alert.textFields?.first?.text)
            })
            presenter.present(alert, animated: true)
        }

        private func showNativeAlert(title: String, message: String) {
            guard let presenter = Self.topViewController() else { return }
            let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default))
            presenter.present(alert, animated: true)
        }

        private static func topViewController() -> UIViewController? {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            let root = scenes.first(where: { $0.activationState == .foregroundActive })?.keyWindow?.rootViewController
                ?? scenes.first?.keyWindow?.rootViewController
            var current = root
            while let presented = current?.presentedViewController {
                current = presented
            }
            return current
        }

        private static func safeRelativePath(_ raw: String) -> String {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard trimmed.hasPrefix("/"), !trimmed.hasPrefix("//") else { return "/" }
            return trimmed
        }
    }
}

// MARK: - Native Apple Health & Device Tools Sheet

private struct NativeDeviceToolsSheet: View {
    @Bindable var model: CompanionModel
    var onReloadWeb: () -> Void
    var onServerChanged: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var serverInput = ""
    @State private var busyHealth = false

    var body: some View {
        NavigationStack {
            List {
                Section("Apple Health") {
                    if model.health.isAvailable {
                        Button {
                            Task {
                                busyHealth = true
                                if !model.hasSecret(.healthIngest) {
                                    await model.provisionTokens(force: true)
                                }
                                await model.requestHealthAccess()
                                _ = await model.syncHealth()
                                busyHealth = false
                            }
                        } label: {
                            SwiftUI.Text(busyHealth ? "Syncing…" : "Connect Apple Health")
                                .accessibleTouchTarget()
                        }
                        .disabled(busyHealth)
                        .accessibilityHint("Requests Apple Health permission and syncs recent activity")

                        Button {
                            Task {
                                busyHealth = true
                                if !model.hasSecret(.healthIngest) {
                                    await model.provisionTokens(force: true)
                                }
                                _ = await model.syncHealth()
                                busyHealth = false
                            }
                        } label: {
                            SwiftUI.Text("Sync Apple Health now")
                                .accessibleTouchTarget()
                        }
                        .disabled(busyHealth)
                        .accessibilityHint("Uploads recent workouts, sleep, and water from Apple Health")
                    } else {
                        SwiftUI.Text("Apple Health is unavailable on this device.")
                            .foregroundStyle(.secondary)
                    }

                    if let status = model.healthStatus, !status.isEmpty {
                        SwiftUI.Text(status)
                            .typeStyle(HarvestTokens.Typography.bodySm)
                            .foregroundStyle(.secondary)
                    }

                    if let last = model.settings.lastHealthSync {
                        LabeledContent("Last sync", value: last.formatted(date: .abbreviated, time: .shortened))
                    }
                }

                Section("App") {
                    Button {
                        onReloadWeb()
                    } label: {
                        SwiftUI.Text("Reload JADOS")
                            .accessibleTouchTarget()
                    }
                    if model.isSignedIn {
                        LabeledContent("Health token", value: model.healthTokenStatus.isReady ? "Connected" : "Pending")
                            .accessibilityElement(children: .combine)
                        LabeledContent("MCP token", value: model.mcpStatus.isReady ? "Connected" : "Pending")
                            .accessibilityElement(children: .combine)
                        Button {
                            Task { await model.reconnectTokens() }
                        } label: {
                            SwiftUI.Text("Reconnect device tokens")
                                .accessibleTouchTarget()
                        }
                    }
                }

                Section("Server") {
                    TextField(MealServerDefaults.defaultServerURL, text: $serverInput)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .accessibilityLabel("JADOS server URL")
                    Button {
                        let clean = serverInput.trimmingCharacters(in: .whitespacesAndNewlines)
                        let target = clean.isEmpty ? MealServerDefaults.defaultServerURL : clean
                        model.saveServer(url: target, accountId: model.accountId ?? "")
                        onServerChanged()
                    } label: {
                        SwiftUI.Text("Save server & reload")
                            .accessibleTouchTarget()
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color("LaunchGround").ignoresSafeArea())
            .navigationTitle("Apple Health & Device")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .onAppear {
                if serverInput.isEmpty {
                    serverInput = model.effectiveServerURL
                }
            }
        }
    }
}
