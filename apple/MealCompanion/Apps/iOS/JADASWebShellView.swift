import SwiftUI
import UIKit
import WebKit
import MealCore
import MealAPI
import MealPersistence
import HealthKitBridge
import HarvestUI
/// Native iOS `WKWebView` shell bridging Google OAuth, cookie/Keychain sync, HealthKit, Live Activities, and reminders.
@MainActor
struct JADASWebShellView: View {
    @Bindable var model: CompanionModel
    @State private var bridge = JADASWebBridgeState()
    @State private var showNativeTools = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        ZStack {
            Color("LaunchGround").ignoresSafeArea()
            JADASWebViewRepresentable(model: model, bridge: bridge) { showNativeTools = true }.ignoresSafeArea()
            if bridge.isInitialLoading && bridge.loadError == nil {
                JadosLaunch(tint: bridge.tint)
                    .transition(reduceMotion ? .opacity : .opacity.combined(with: .scale(scale: 1.045)))
            }
            if bridge.isAuthenticatingGoogle { googleAuthOverlay.transition(.opacity) }
            if let errorText = bridge.loadError { offlineOverlay(errorText).transition(.opacity) }
        }.animation(reduceMotion ? nil : .easeOut(duration: 0.22), value: bridge.isInitialLoading)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: bridge.isAuthenticatingGoogle)
        .sheet(isPresented: $showNativeTools) {
            NativeDeviceToolsSheet(
                model: model,
                onReloadWeb: { showNativeTools = false; bridge.reloadRequested += 1 },
                onServerChanged: { showNativeTools = false; bridge.serverReloadRequested += 1 }
            ).preferredColorScheme(.dark).tint(bridge.tint).presentationDragIndicator(.visible).presentationCornerRadius(34)
        }
    }
    private var googleAuthOverlay: some View {
        VStack(spacing: HarvestTheme.S.md) {
            ProgressView().tint(.primary).accessibilityHidden(true)
            SwiftUI.Text("Signing in with Google…").typeStyle(HarvestTokens.Typography.labelMd).foregroundStyle(.primary)
        }.padding(.horizontal, HarvestTheme.S.xl).padding(.vertical, HarvestTheme.S.lg)
        .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: HarvestTheme.R.lg, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: HarvestTheme.R.lg, style: .continuous).strokeBorder(HarvestTheme.hairline, lineWidth: 1))
        .accessibilityElement(children: .ignore).accessibilityLabel("Signing in with Google")
    }
    private func offlineOverlay(_ message: String) -> some View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.lg) {
            Spacer()
            VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                Text("CONNECTION ISSUE").font(.caption.monospaced()).foregroundStyle(bridge.tint).accessibilityHidden(true)
                SwiftUI.Text("Could not load JADOS").typeStyle(HarvestTokens.Typography.headingSm)
                    .foregroundStyle(.white).accessibilityAddTraits(.isHeader)
                SwiftUI.Text(message).typeStyle(HarvestTokens.Typography.bodyMd).foregroundStyle(.secondary)
                AdaptiveStack(spacing: HarvestTheme.S.sm) {
                    Button { bridge.loadError = nil; bridge.isInitialLoading = true; bridge.reloadRequested += 1 } label: {
                        SwiftUI.Text("Try again").accessibleTouchTarget()
                    }.buttonStyle(.borderedProminent).tint(bridge.tint).foregroundStyle(.black).accessibilityHint("Reloads JADOS")
                    Button { showNativeTools = true } label: { SwiftUI.Text("Apple Health & Tools").accessibleTouchTarget() }
                        .buttonStyle(.bordered).tint(.white).accessibilityHint("Opens Apple Health sync and server tools")
                }
            }.padding(20).background(Color(white: 0.08), in: RoundedRectangle(cornerRadius: 27, style: .continuous))
            Spacer()
        }.padding(HarvestTheme.S.xl).frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color("LaunchGround").ignoresSafeArea())
    }
}
@MainActor @Observable
final class JADASWebBridgeState {
    var tint: Color = HarvestTheme.clay
    var isInitialLoading = true
    var isAuthenticatingGoogle = false
    var loadError: String?
    var reloadRequested = 0
    var serverReloadRequested = 0 }
private struct JADASWebViewRepresentable: UIViewRepresentable {
    var model: CompanionModel, bridge: JADASWebBridgeState, onOpenNativeTools: () -> Void
    func makeCoordinator() -> Coordinator { Coordinator(model: model, bridge: bridge, onOpenNativeTools: onOpenNativeTools) }
    func makeUIView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration(); cfg.websiteDataStore = .default(); cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []; cfg.defaultWebpagePreferences.allowsContentJavaScript = true
        let uc = WKUserContentController()
        uc.addUserScript(WKUserScript(source: Self.bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        uc.add(context.coordinator, name: Coordinator.messageHandlerName); cfg.userContentController = uc
        let wv = WKWebView(frame: .zero, configuration: cfg)
        wv.navigationDelegate = context.coordinator; wv.uiDelegate = context.coordinator
        wv.allowsBackForwardNavigationGestures = true; wv.isOpaque = false
        let bg = UIColor(named: "LaunchGround") ?? .black
        wv.backgroundColor = bg; wv.scrollView.backgroundColor = bg; wv.scrollView.contentInsetAdjustmentBehavior = .never
        #if DEBUG
        if #available(iOS 16.4, *) { wv.isInspectable = true }
        #endif
        cfg.websiteDataStore.httpCookieStore.add(context.coordinator); context.coordinator.attach(wv); return wv }
    func updateUIView(_ wv: WKWebView, context: Context) {
        context.coordinator.handleUpdates(reloadCount: bridge.reloadRequested, serverReloadCount: bridge.serverReloadRequested)
        context.coordinator.healthSynced(at: model.settings.lastHealthSync)
    }
    static func dismantleUIView(_ wv: WKWebView, coordinator: Coordinator) {
        wv.configuration.websiteDataStore.httpCookieStore.remove(coordinator)
        wv.configuration.userContentController.removeScriptMessageHandler(forName: Coordinator.messageHandlerName)
    }
    private static let bridgeScript = """
    (function(){if(window.jadasNative)return;
    function p(a,d){try{var h=window.webkit?.messageHandlers?.jadasNative;if(h)h.postMessage(Object.assign({action:a},d||{}));}catch(_){}}
    var n=window.jadasNative={isNativeIOS:true,showCookTimer:(e,s,t)=>p('showCookTimer',{end:e,step:s,total:t}),
    feedback:k=>p('feedback',{kind:k}),setLook:l=>p('look',{look:l})};
    ['authorizeHealth','syncHealth','getHealthStatus','hideCookTimer','openNativeTools'].forEach(k=>n[k]=()=>p(k));
    ['getMealReminders','setMealReminders','clearMealReminders'].forEach(k=>n[k]=x=>p(k,x));})();
    """
}
extension JADASWebViewRepresentable {
    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKHTTPCookieStoreObserver {
        static let messageHandlerName = "jadasNative"
        private let model: CompanionModel, bridge: JADASWebBridgeState, onOpenNativeTools: () -> Void
        private weak var webView: WKWebView?
        private var lastReload = 0, lastServerReload = 0, lastCookieFP: String?
        private var cookieTask: Task<Void, Never>?, reminderTask: Task<Void, Never>?
        private var syncingHealth = false, lastTouch = Date.distantPast, lastSyncSeen: Date?
        init(model: CompanionModel, bridge: JADASWebBridgeState, onOpenNativeTools: @escaping () -> Void) {
            (self.model, self.bridge, self.onOpenNativeTools) = (model, bridge, onOpenNativeTools)
        }
        private var serverURL: URL { model.settings.validatedServerURL ?? URL(string: MealServerDefaults.defaultServerURL)! }
        private var origin: String { ServerOrigin.normalize(serverURL) }
        func attach(_ wv: WKWebView) { webView = wv; Task { @MainActor [weak self] in await self?.bootstrap("/") } }
        func handleUpdates(reloadCount: Int, serverReloadCount: Int) {
            if serverReloadCount != lastServerReload {
                (lastServerReload, lastReload) = (serverReloadCount, reloadCount)
                Task { @MainActor [weak self] in await self?.bootstrap("/") }
            } else if reloadCount != lastReload {
                lastReload = reloadCount
                if let webView, webView.url != nil { webView.reload() }
                else { Task { @MainActor [weak self] in await self?.bootstrap("/") } }
            }
        }
        /// Tells the page about every finished sync, including ones the app starts itself. `runHealth` reports its own.
        func healthSynced(at date: Date?) {
            guard date != lastSyncSeen else { return }; lastSyncSeen = date
            guard date != nil, !syncingHealth else { return }
            Task { @MainActor [weak self] in await self?.pushHealthStatus() }
        }
        private func bootstrap(_ path: String) async {
            await model.load(); await seedCookies(); load(path)
            Task { @MainActor [weak self] in
                try? await Task.sleep(for: .seconds(8))
                if self?.bridge.isInitialLoading == true { self?.bridge.isInitialLoading = false }
            }
        }
        private func load(_ path: String) {
            guard let webView else { return }
            let t = path.trimmingCharacters(in: .whitespacesAndNewlines)
            let url = URL(string: t.hasPrefix("/") && !t.hasPrefix("//") ? t : "/", relativeTo: serverURL)?.absoluteURL ?? serverURL
            var req = URLRequest(url: url, cachePolicy: .useProtocolCachePolicy)
            if url.host?.lowercased().hasSuffix(".vercel.app") == true { req.setValue("1", forHTTPHeaderField: "x-vercel-skip-toolbar") }
            webView.load(req)
        }
        private func seedCookies() async {
            guard let webView, let acct = model.accountId, let host = serverURL.host,
                  let hdr = try? model.secrets.read(.session, baseURL: serverURL, account: acct), !hdr.isEmpty else { return }
            let pairs = SupabaseSessionCookieParser.parseCookieHeader(hdr); guard !pairs.isEmpty else { return }
            let store = webView.configuration.websiteDataStore.httpCookieStore
            let sec = serverURL.scheme?.lowercased() == "https", exp = Date().addingTimeInterval(60 * 60 * 24 * 30)
            for p in pairs {
                var props: [HTTPCookiePropertyKey: Any] = [.domain: host, .path: "/", .name: p.name, .value: p.value, .expires: exp]
                if sec { props[.secure] = "TRUE" }; if let c = HTTPCookie(properties: props) { await store.setCookie(c) }
            }
            lastCookieFP = "\(acct)|\(hdr)" }
        func webView(_ wv: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url else { return decisionHandler(.allow) }
            let target = ServerOrigin.normalize(url)
            if target == origin && url.path == "/api/auth/google" {
                let next = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "next" }?.value ?? "/"
                decisionHandler(.cancel); Task { @MainActor [weak self] in await self?.runGoogleSignIn(next) }; return }
            if action.navigationType == .linkActivated, ["http", "https"].contains(url.scheme?.lowercased() ?? ""), target != origin {
                UIApplication.shared.open(url); return decisionHandler(.cancel)
            }
            decisionHandler(.allow)
        }
        func webView(_ wv: WKWebView, didCommit nav: WKNavigation!) { bridge.loadError = nil }
        func webView(_ wv: WKWebView, didFinish nav: WKNavigation!) {
            bridge.isInitialLoading = false; bridge.loadError = nil; scheduleCookieSync()
            Task { @MainActor [weak self] in await self?.pushHealthStatus() }
        }
        func webView(_ wv: WKWebView, didFail nav: WKNavigation!, withError error: Error) { handleLoadError(error) }
        func webView(_ wv: WKWebView, didFailProvisionalNavigation nav: WKNavigation!, withError error: Error) { handleLoadError(error) }
        private func handleLoadError(_ error: Error) {
            let ns = error as NSError
            if (ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled)
                || (ns.domain == "WebKitErrorDomain" && ns.code == 102) { return }
            bridge.isInitialLoading = false; bridge.loadError = error.localizedDescription }
        private func runGoogleSignIn(_ next: String) async {
            guard !bridge.isAuthenticatingGoogle else { return }
            bridge.isAuthenticatingGoogle = true; defer { bridge.isAuthenticatingGoogle = false }
            do {
                try await model.signInWithGoogle(serverURL: serverURL.absoluteString); await seedCookies(); load(next)
                if await model.health.hasRequestedAuthorization() {
                    await model.startHealthObserving(); _ = await model.syncHealth(); await pushHealthStatus()
                }
            } catch let e as GoogleAuthError where e == .cancelled {}
            catch { presentAlert(title: "Sign-in failed", message: error.localizedDescription) }
        }
        func cookiesDidChange(in store: WKHTTPCookieStore) { scheduleCookieSync() }
        private func scheduleCookieSync() {
            cookieTask?.cancel()
            cookieTask = Task { @MainActor [weak self] in
                try? await Task.sleep(for: .milliseconds(350)); if !Task.isCancelled { await self?.syncCookies() }
            }
        }
        private func serverCookies() async -> [HTTPCookie] {
            guard let webView, let target = serverURL.host?.lowercased() else { return [] }
            return await webView.configuration.websiteDataStore.httpCookieStore.allCookies().filter {
                let d = $0.domain.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "."))
                return d == target || target.hasSuffix("." + d)
            }
        }
        private func syncCookies() async {
            guard !bridge.isAuthenticatingGoogle, let webView, serverURL.host != nil else { return }
            let cookies = await serverCookies(), hdr = SupabaseSessionCookieParser.cookieHeader(from: cookies)
            if let uid = SupabaseSessionCookieParser.extractUserId(from: cookies), !hdr.isEmpty {
                await PhoneMealReminderCenter.scheduler.keepOnly(owner: reminderOwner(uid))
                let fp = "\(uid)|\(hdr)"; guard fp != lastCookieFP else { return }; lastCookieFP = fp
                if model.accountId == uid && model.hasSecret(.session) {
                    try? model.secrets.write(hdr, kind: .session, baseURL: serverURL, account: uid)
                    await model.provisionTokens(force: false)
                } else { await model.completeSignIn(serverURL: serverURL, accountId: uid, cookieHeader: hdr) }
                if await model.health.hasRequestedAuthorization() { await model.startHealthObserving(); _ = await model.syncHealth() }
                await pushHealthStatus(); return }
            if let url = webView.url, ServerOrigin.normalize(url) == origin, url.path.hasPrefix("/sign-in") {
                await PhoneMealReminderCenter.scheduler.keepOnly(owner: nil); guard model.isSignedIn else { return }
                lastCookieFP = nil; await CookLiveActivity.clear(); model.signOut()
            }
        }
        func userContentController(_ ctrl: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == Self.messageHandlerName, let b = message.body as? [String: Any],
                  let action = b["action"] as? String, message.frameInfo.isMainFrame,
                  let url = message.frameInfo.request.url, ServerOrigin.normalize(url) == origin else { return }
            switch action {
            case "feedback":
                guard Date().timeIntervalSince(lastTouch) >= 0.09 else { return }
                if b["kind"] as? String == "select" { UISelectionFeedbackGenerator().selectionChanged() }
                else if b["kind"] as? String == "light" { UIImpactFeedbackGenerator(style: .soft).impactOccurred(intensity: 0.72) }
                else { return }; lastTouch = Date()
            case "look":
                let looks: [String: Color] = ["b": Color(red: 0.525, green: 0.929, blue: 1), "a": Color(red: 0.949, green: 1, blue: 0.086)]
                bridge.tint = (b["look"] as? String).flatMap { looks[$0] } ?? HarvestTheme.clay
            case "showCookTimer":
                guard let end = b["end"] as? Double, let step = b["step"] as? Int, let total = b["total"] as? Int else { return }
                Task { @MainActor [weak self] in
                    let ok = await CookLiveActivity.show(end: end, step: step, total: total)
                    await self?.dispatchEvent("jados:cook-timer", detail: ["ok": ok, "end": end])
                }
            case "hideCookTimer": Task { await CookLiveActivity.clear() }
            case "authorizeHealth", "syncHealth":
                Task { @MainActor [weak self] in await self?.runHealth(requestAccess: action == "authorizeHealth") }
            case "getHealthStatus": Task { @MainActor [weak self] in await self?.pushHealthStatus() }
            case "getMealReminders", "setMealReminders", "clearMealReminders":
                let prev = reminderTask
                reminderTask = Task { @MainActor [weak self] in await prev?.value; await self?.runReminders(action, b) }
            case "openNativeTools": onOpenNativeTools()
            default: break }
        }
        private func runHealth(requestAccess: Bool) async {
            syncingHealth = true; await pushHealthStatus(); lastCookieFP = nil; await syncCookies()
            if !model.hasSecret(.healthIngest) { await model.provisionTokens(force: true) }
            if requestAccess { await model.requestHealthAccess() }
            _ = await model.syncHealth(); syncingHealth = false; await pushHealthStatus()
        }
        private func pushHealthStatus() async {
            let auth = await model.health.hasRequestedAuthorization()
            let last = model.settings.lastHealthSync.map { ISO8601DateFormatter().string(from: $0) } ?? ""
            await dispatchEvent("jadas:health-status", detail: [
                "available": model.health.isAvailable, "authorized": auth, "syncing": syncingHealth,
                "status": model.healthStatus ?? "", "lastSync": last,])
        }
        private func reminderOwner(_ uid: String) -> String { ServerOrigin.credentialAccount(baseURL: serverURL, accountId: uid) }
        private func runReminders(_ action: String, _ b: [String: Any]) async {
            guard let req = b["request"] as? String else { return }
            let sched = PhoneMealReminderCenter.scheduler, uid = SupabaseSessionCookieParser.extractUserId(from: await serverCookies())
            let state: MealReminderState
            if action == "clearMealReminders" { state = await sched.clear() }
            else if let uid, uid == b["account"] as? String, let ask = MealReminder.ask(from: b["ask"]) {
                let owner = reminderOwner(uid)
                if action == "setMealReminders" {
                    let plan = MealReminder.list(from: b["meals"]).flatMap { MealReminderPlan(owner: owner, meals: $0) }
                    state = await sched.set(plan, ask: ask)
                } else { state = await sched.read(owner: owner) }
            } else { state = await sched.refuse() }
            guard let url = webView?.url, ServerOrigin.normalize(url) == origin else { return }
            await dispatchEvent("jados:meal-reminders", detail: state.answer(to: req, zone: PhoneMealReminderCenter.zone))
        }
        private func dispatchEvent(_ name: String, detail: [String: Any]) async {
            guard let webView, let data = try? JSONSerialization.data(withJSONObject: detail),
                  let json = String(data: data, encoding: .utf8) else { return }
            _ = try? await webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('\(name)', { detail: \(json) }));")
        }
        func webView(_ wv: WKWebView, requestMediaCapturePermissionFor orig: WKSecurityOrigin,
                     initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                     decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
            decisionHandler(orig.host.lowercased() == serverURL.host?.lowercased() ? .grant : .prompt)
        }
        func webView(_ wv: WKWebView, createWebViewWith cfg: WKWebViewConfiguration,
                     for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let u = action.request.url {
                if ServerOrigin.normalize(u) == origin { wv.load(action.request) } else { UIApplication.shared.open(u) }
            }
            return nil }
        func webView(_ wv: WKWebView, runJavaScriptAlertPanelWithMessage msg: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) {
            if !presentAlert(title: "JADOS", message: msg, onOK: { _ in completionHandler() }) { completionHandler() }
        }
        func webView(_ wv: WKWebView, runJavaScriptConfirmPanelWithMessage msg: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) {
            if !presentAlert(title: "JADOS", message: msg, cancel: true,
                             onOK: { _ in completionHandler(true) }, onCancel: { completionHandler(false) }) { completionHandler(false) }
        }
        func webView(_ wv: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (String?) -> Void) {
            let ok = presentAlert(title: "JADOS", message: prompt, cancel: true, defaultText: defaultText, hasField: true,
                                  onOK: { completionHandler($0) }, onCancel: { completionHandler(nil) })
            if !ok { completionHandler(nil) }
        }
        @discardableResult
        private func presentAlert(title: String, message: String, cancel: Bool = false, defaultText: String? = nil,
                                  hasField: Bool = false, onOK: ((String?) -> Void)? = nil, onCancel: (() -> Void)? = nil) -> Bool {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            var top = scenes.first { $0.activationState == .foregroundActive }?.keyWindow?.rootViewController
                ?? scenes.first?.keyWindow?.rootViewController
            while let p = top?.presentedViewController { top = p }
            guard let top else { return false }
            let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
            if hasField { alert.addTextField { $0.text = defaultText } }
            if cancel { alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in onCancel?() }) }
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in onOK?(alert.textFields?.first?.text) })
            top.present(alert, animated: true); return true }
    }
}
private struct NativeDeviceToolsSheet: View {
    @Bindable var model: CompanionModel
    var onReloadWeb: () -> Void, onServerChanged: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var serverInput = ""
    @State private var busyHealth = false
    var body: some View {
        NavigationStack {
            List {
                Section("Apple Health") {
                    if model.health.isAvailable {
                        healthButton(busyHealth ? "Syncing…" : "Connect Apple Health", requestAccess: true,
                                     hint: "Requests Apple Health permission and syncs recent activity")
                        healthButton("Sync Apple Health now", requestAccess: false,
                                     hint: "Uploads recent workouts, sleep, and water from Apple Health")
                    } else { SwiftUI.Text("Apple Health is unavailable on this device.").foregroundStyle(.secondary) }
                    if let s = model.healthStatus, !s.isEmpty {
                        SwiftUI.Text(s).typeStyle(HarvestTokens.Typography.bodySm).foregroundStyle(.secondary)
                    }
                    if let last = model.settings.lastHealthSync {
                        LabeledContent("Last sync", value: last.formatted(date: .abbreviated, time: .shortened))
                    }
                }
                Section("App") {
                    Button(action: onReloadWeb) { SwiftUI.Text("Reload JADOS").accessibleTouchTarget() }
                    if model.isSignedIn {
                        tokenRow("Health token", model.healthTokenStatus.isReady)
                        tokenRow("MCP token", model.mcpStatus.isReady)
                        Button { Task { await model.reconnectTokens() } } label: {
                            SwiftUI.Text("Reconnect device tokens").accessibleTouchTarget()
                        }
                    }
                }
                Section("Server") {
                    TextField(MealServerDefaults.defaultServerURL, text: $serverInput)
                        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .accessibilityLabel("JADOS server URL")
                    Button {
                        let clean = serverInput.trimmingCharacters(in: .whitespacesAndNewlines)
                        model.saveServer(url: clean.isEmpty ? MealServerDefaults.defaultServerURL : clean, accountId: model.accountId ?? "")
                        onServerChanged()
                    } label: { SwiftUI.Text("Save server & reload").accessibleTouchTarget() }
                }
            }.scrollContentBackground(.hidden).background(Color("LaunchGround").ignoresSafeArea())
            .navigationTitle("Apple Health & Device").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .onAppear { if serverInput.isEmpty { serverInput = model.effectiveServerURL } }
        }
    }
    private func tokenRow(_ title: String, _ ready: Bool) -> some View {
        LabeledContent(title, value: ready ? "Connected" : "Pending").accessibilityElement(children: .combine)
    }
    private func healthButton(_ title: String, requestAccess: Bool, hint: String) -> some View {
        Button {
            Task {
                busyHealth = true; if !model.hasSecret(.healthIngest) { await model.provisionTokens(force: true) }
                if requestAccess { await model.requestHealthAccess() }; _ = await model.syncHealth(); busyHealth = false }
        } label: { SwiftUI.Text(title).accessibleTouchTarget() }.disabled(busyHealth).accessibilityHint(hint)
    }
}
