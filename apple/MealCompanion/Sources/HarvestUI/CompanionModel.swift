import Foundation
import Observation
import MealCore
import MealAPI
import MealPersistence
import HealthKitBridge

public enum TokenProvisionStatus: Sendable, Hashable {
    case unknown, ready
    case failed(String)
    public var isReady: Bool { if case .ready = self { true } else { false } }
    public var failureReason: String? { if case .failed(let msg) = self { msg } else { nil } }
}

@MainActor
@Observable
public final class CompanionModel {
    public struct CoachLine: Identifiable, Hashable, Sendable {
        public let id: String
        public var role: String
        public var text: String
        public var cards: [CoachActivityCard]
        public init(id: String, role: String, text: String, cards: [CoachActivityCard] = []) {
            self.id = id; self.role = role; self.text = text; self.cards = cards
        }
    }
    public private(set) var settings: AppSettings
    public private(set) var snapshot: AccountSnapshot = .empty
    public private(set) var pendingCount = 0
    public private(set) var conflictMutations: [PendingMutation] = []
    public private(set) var isRefreshing = false
    public private(set) var notice: String?
    public private(set) var errorText: String?
    public private(set) var coachLines: [CoachLine] = []
    public private(set) var coachRunning = false
    public private(set) var healthStatus: String?
    public private(set) var mcpStatus: TokenProvisionStatus = .unknown
    public private(set) var healthTokenStatus: TokenProvisionStatus = .unknown
    public private(set) var isProvisioningTokens = false
    public private(set) var sessionNeedsReauth = false
    public private(set) var queuePausedForAuth = false
    public private(set) var isDrainingQueue = false
    public var onboardingInProgress = false
    public private(set) var onboardingDismissed = false
    public private(set) var socialProfile: SocialProfile?
    public private(set) var accountEpoch = 0
    public private(set) var credentialsVersion = 0
    public var selectedDay: CalendarDay
    public let root: URL
    public let secrets: any SecretStore
    public let health: any HealthDataProvider
    private let transport: any HTTPTransport
    public private(set) var coachThreadId = UUID().uuidString.lowercased()
    private var refreshTask: Task<Void, Never>?
    private var drainQueueTask: Task<Void, Never>?
    private var coachTask: Task<Void, Never>?
    private var loadTask: Task<Void, Never>?
    private var healthSyncInFlight: Task<HealthSyncReport?, Never>?
    private var snapshotVersion = 0
    private var observingHealth = false
    public init(root: URL = StoreLocation.root(), secrets: any SecretStore, health: any HealthDataProvider,
                transport: any HTTPTransport = URLSessionTransport(), timeZone: TimeZone = .current) {
        self.root = root; self.secrets = secrets; self.health = health; self.transport = transport
        self.settings = RetiredServerMove.run(SettingsFile.load(root: root), secrets: secrets, root: root)
        self.selectedDay = CalendarDay(Date(), in: timeZone)
    }
    public var accountId: String? { settings.accountId.flatMap { $0.isEmpty ? nil : $0 } }
    public var isConfigured: Bool { settings.validatedServerURL != nil && accountId != nil }
    public var isSignedIn: Bool { isConfigured && (hasSecret(.session) || hasSecret(.mcp)) }
    public var hasConflicts: Bool { !conflictMutations.isEmpty }
    public var needsOnboarding: Bool { isSignedIn && (snapshot.today?.status == "needs_profile" || snapshot.needsProfile) }
    public var shouldShowOnboarding: Bool { isSignedIn && (onboardingInProgress || (needsOnboarding && !onboardingDismissed)) }
    public var shouldPresentOnboarding: Bool { shouldShowOnboarding }
    public var ingestMode: HealthIngestMode { HealthIngestMode(rawValue: settings.ingestMode) ?? .v2 }
    public var dayType: DayType? { snapshot.targets?.dayType(on: selectedDay) }
    public var waterMl: Double { snapshot.day?.date == selectedDay ? snapshot.day!.waterMl : 0 }
    public var eaten: MacroTargets {
        snapshot.day?.date == selectedDay ? snapshot.day!.eaten : MacroTargets(kcal: 0, protein: 0, carbs: 0, fat: 0)
    }
    public var effectiveServerURL: String {
        let raw = settings.serverURL?.trimmed ?? ""
        return raw.isEmpty ? MealServerDefaults.defaultServerURL : raw
    }
    public var targetMacros: MacroTargets? {
        if let day = snapshot.day, day.date == selectedDay, let targets = day.targets { return targets }
        return snapshot.targets.map { $0.macros(for: $0.dayType(on: selectedDay)) }
    }
    public var store: LocalStore? {
        accountId.map { LocalStore(account: $0, serverURL: settings.validatedServerURL, root: root) }
    }
    public func hasSecret(_ kind: SecretKind) -> Bool {
        _ = credentialsVersion
        guard let url = settings.validatedServerURL, let accountId else { return false }
        return secrets.has(kind, baseURL: url, account: accountId)
    }
    public func apiClient() throws -> MealAPIClient { try client() }
    func client() throws -> MealAPIClient {
        guard let url = settings.validatedServerURL else { throw MealAPIError.notConfigured("server address (https)") }
        guard let accountId else { throw MealAPIError.notConfigured("account id") }
        let epoch = accountEpoch
        return MealAPIClient(config: MealServerConfig(baseURL: url, accountId: accountId), transport: transport, secrets: secrets,
                             onCookiesRefreshed: { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, self.accountEpoch == epoch else { return }
                self.credentialsVersion &+= 1; self.sessionNeedsReauth = false
            }
        })
    }
    private func isCurrent(_ epoch: Int) -> Bool { accountEpoch == epoch && !Task.isCancelled }
    private func applyPending(_ list: [PendingMutation]) { pendingCount = list.count; conflictMutations = list.filter(\.isConflict) }
    private func syncedStatus(_ status: TokenProvisionStatus, hasSecret: Bool) -> TokenProvisionStatus {
        if hasSecret, case .unknown = status { return .ready }
        if !hasSecret, case .ready = status { return .unknown }
        return status
    }
    func formatAPIError(_ error: Error, subject: String? = nil, fallback: String) -> String {
        if let apiError = error as? MealAPIError {
            if apiError.isAuthFailure { note(apiError) }
            return apiError.userMessage(subject: subject, fallback: fallback)
        }
        return UserErrorFormatter.format(error, subject: subject, fallback: fallback)
    }
    public func noteAPIError(_ error: MealAPIError) { note(error) }
    private func note(_ error: MealAPIError) {
        switch error {
        case .notDeployed, .notSignedIn: notice = [notice, error.description].compactMap { $0 }.joined(separator: " ")
        case .jadasQualityGate(let message): errorText = message
        case _ where error.isMCPAuthFailure:
            mcpStatus = .failed("Coach & MCP connection expired. Tap Reconnect Tokens.")
            errorText = "Coach & MCP connection expired. Tap Reconnect Tokens in Settings."
        case .http(let status, _, _) where status == 401:
            sessionNeedsReauth = true; errorText = "Session expired. Please sign in again."
        default: errorText = error.userMessage()
        }
    }
    public func load() async {
        let epoch = accountEpoch, startVersion = snapshotVersion
        mcpStatus = syncedStatus(mcpStatus, hasSecret: hasSecret(.mcp))
        healthTokenStatus = syncedStatus(healthTokenStatus, hasSecret: hasSecret(.healthIngest))
        guard let currentStore = store else {
            if accountEpoch == epoch, snapshotVersion == startVersion { snapshot = .empty; applyPending([]) }
            return
        }
        let loaded = await currentStore.snapshot(), pending = await currentStore.pending()
        guard isCurrent(epoch), snapshotVersion == startVersion else { return }
        snapshot = loaded; applyPending(pending)
    }
    public func refresh() async {
        guard !isRefreshing else { return }
        loadTask?.cancel(); loadTask = nil; snapshotVersion &+= 1
        let epoch = accountEpoch, day = selectedDay, currentStore = store
        isRefreshing = true; errorText = nil; notice = nil
        let task = Task { @MainActor [weak self] in
            guard let self else { return }
            defer { if self.accountEpoch == epoch { self.isRefreshing = false; self.refreshTask = nil } }
            do {
                let api = try self.client()
                if !self.sessionNeedsReauth && !self.queuePausedForAuth {
                    await self.drainQueue(api, epoch: epoch, targetStore: currentStore)
                }
                guard self.isCurrent(epoch), let next = await self.fetchSnapshot(api: api, day: day, epoch: epoch) else { return }
                self.snapshot = next; try await currentStore?.saveSnapshot(next)
            } catch is CancellationError { return } catch {
                guard self.isCurrent(epoch) else { return }
                self.errorText = UserErrorFormatter.format(error, fallback: "Couldn't refresh your plan right now. Try again.")
            }
            guard self.isCurrent(epoch) else { return }
            self.applyPending(await currentStore?.pending() ?? [])
        }
        refreshTask = task; await task.value
    }
    private func fetchSnapshot(api: MealAPIClient, day: CalendarDay, epoch: Int) async -> AccountSnapshot? {
        var next = snapshot, resolved = false
        if let st = await step(epoch, { try await api.targets(on: day) }) {
            if case .ready(let t) = st { next.targets = t; next.needsProfile = false } else { next.targets = nil; next.needsProfile = true }
            resolved = true
        }
        guard isCurrent(epoch) else { return nil }
        if let dto = await step(epoch, { try await api.todayDTO(on: day) }) {
            next.today = dto; next.day = dto.toDayPlan()
            if dto.status == "needs_profile" && (!resolved || next.targets == nil) { next.needsProfile = true }
            else if dto.status == "ready", let t = dto.target { next.targets = t; next.needsProfile = false }
        }
        guard isCurrent(epoch) else { return nil }
        if let shop = await step(epoch, { () -> ShoppingList? in
            guard let p = try await api.shoppingPeriods(from: day, to: day).first else { return nil }
            return try await api.shoppingList(id: p.id)
        }) { next.shopping = shop }
        guard isCurrent(epoch) else { return nil }
        next.dynamic = await dynamicState(api: api, day: day, base: next, epoch: epoch)
        guard isCurrent(epoch) else { return nil }
        if let w = try? await health.recentWorkouts(days: 7), !w.isEmpty, isCurrent(epoch) { next.workouts = w }
        if let s = try? await health.lastNightSleep(timeZone: .current, now: Date()), isCurrent(epoch) { next.sleep = s }
        return isCurrent(epoch) ? next : nil
    }
    private func step<T>(_ epoch: Int, _ work: () async throws -> T) async -> T? {
        do { return try await work() }
        catch let err as MealAPIError { if isCurrent(epoch) { note(err) }; return nil } catch { return nil }
    }
    private func dynamicState(api: MealAPIClient, day: CalendarDay, base: AccountSnapshot,
                              epoch: Int) async -> LiquidDynamicState? {
        do { return try await api.dynamicNutrition(on: day) } catch let err as MealAPIError {
            guard isCurrent(epoch) else { return nil }
            switch err {
            case .notDeployed, .transport, .notSignedIn:
                return LiquidDynamicCalculator.evaluate(LiquidDynamicInput(
                    date: day, baseline: base.targets.map { $0.macros(for: $0.dayType(on: day)) },
                    baselineRevision: base.targets?.revision?.revision, floors: base.targets?.revision?.floors,
                    eligibility: .unknown, activeEnergyKcal: nil, expectedActiveKcal: nil, dayFraction: 1,
                    workouts: base.workouts, priorWeekAddedKcal: 0,
                    coverage: .init(activityDays: 0, sleepNights: base.sleep == nil ? 0 : 1, baselineDays: 0), sleep: base.sleep))
            default: note(err); return nil
            }
        } catch {
            if isCurrent(epoch) { errorText = UserErrorFormatter.format(error, fallback: "Couldn't load today's adjustment. Try again.") }
            return nil
        }
    }
    public func logWater(_ ml: Double) async {
        guard ml > 0, ml.isFinite else { return }
        let cups = WaterUnits.cups(fromMl: waterMl + ml), syncedMl = WaterUnits.ml(fromCups: cups)
        if var day = snapshot.day, day.date == selectedDay { day.waterMl = syncedMl; snapshot.day = day }
        else { snapshot.day = DayPlan(date: selectedDay, dayType: dayType ?? .rest, targets: targetMacros, slots: [], waterMl: syncedMl) }
        try? await health.write(NutritionEntry(date: Date(), waterMl: ml))
        await enqueue(.water, ["date": .string(selectedDay.description), "cups": .number(Double(cups)), "requestId": reqId()])
    }
    public func addShoppingItem(name: String, grams: Double?) async {
        let trimmed = name.trimmed
        guard (1...160).contains(trimmed.count), let period = snapshot.shopping else {
            errorText = snapshot.shopping == nil ? "No shopping list for this day yet." : "Names are 1-160 characters."; return
        }
        if let grams, !(grams.isFinite && grams > 0) { errorText = "Grams must be a positive number."; return }
        await enqueue(.shoppingAdd, ["periodId": .string(period.id), "name": .string(trimmed),
                                     "grams": grams.map(JSONValue.number) ?? .null, "requestId": reqId()])
    }
    public func setChecked(_ item: ShoppingItem, _ checked: Bool) async {
        if var list = snapshot.shopping, let i = list.items.firstIndex(where: { $0.id == item.id }) {
            list.items[i].checked = checked; snapshot.shopping = list
        }
        await enqueue(.shoppingCheck, ["periodId": .string(item.periodId), "lineId": .string(item.id),
                                       "expectedRevision": .number(Double(item.revision)), "checked": .bool(checked), "requestId": reqId()])
    }
    private func enqueueDTO<T: Encodable>(_ kind: PendingMutation.Kind, _ dto: T) async {
        if let payload = try? JSONValue.from(dto, encoder: ISOInstant.encoder()) { await enqueue(kind, payload) }
    }
    public func logWorkout(modality: WorkoutModality, minutes: Int, kcal: Double?, title: String? = nil, rpe: Int? = nil,
                           notes: String? = nil, start: Date? = nil, timeZone: TimeZone = .current,
                           requestId: String = UUID().uuidString.lowercased()) async {
        guard (1...WorkoutValidation.maxMinutes).contains(minutes) else {
            errorText = WorkoutValidationError.invalidDuration.description; return
        }
        if let kcal, WorkoutValidation.validActiveKcal(kcal) == nil {
            errorText = WorkoutValidationError.invalidActiveKcal.description; return
        }
        let validKcal = WorkoutValidation.validActiveKcal(kcal)
        let begin = start ?? Date().addingTimeInterval(-Double(minutes) * 60), end = begin.addingTimeInterval(Double(minutes) * 60)
        let dto = ManualWorkoutCreateDTO(requestId: requestId, modality: modality, title: title, start: begin, end: end,
                                         timeZone: timeZone, activeKcal: validKcal, rpe: rpe, notes: notes)
        guard dto.isValid else { errorText = WorkoutValidationError.invalidDuration.description; return }
        snapshot.workouts.insert(WorkoutRecord(id: "manual-\(dto.requestId)", modality: modality, start: begin,
                                               end: end, activeKcal: validKcal, distanceM: nil, source: "manual"), at: 0)
        await enqueueDTO(.workout, dto)
    }
    public func logSleep(start: Date, end: Date, quality: Int? = nil, notes: String? = nil,
                         timeZone: TimeZone = .current, requestId: String = UUID().uuidString.lowercased()) async {
        let dto = ManualSleepCreateDTO(requestId: requestId, start: start, end: end, timeZone: timeZone, quality: quality, notes: notes)
        guard dto.isValid else { errorText = "Sleep end must be after start, within 24 hours."; return }
        snapshot.sleep = SleepSummary(wakeDate: CalendarDay(end, in: timeZone), asleepMinutes: max(0, end.timeIntervalSince(start) / 60),
                                      inBedMinutes: nil, restingHeartRate: nil, hrvSdnn: nil, readiness: nil)
        await enqueueDTO(.sleep, dto)
    }
    @discardableResult
    public func syncHealth() async -> HealthSyncReport? {
        while let running = healthSyncInFlight { _ = await running.value }
        let epoch = accountEpoch
        let task = Task { () -> HealthSyncReport? in
            let r = await self.runHealthSync(epoch: epoch)
            if self.accountEpoch == epoch { self.healthSyncInFlight = nil }
            return r
        }
        healthSyncInFlight = task; return await task.value
    }
    private func healthErr(_ e: Error, _ fb: String) -> String {
        (e as? MealAPIError)?.userMessage(subject: "Apple Health", fallback: fb)
            ?? UserErrorFormatter.format(e, subject: "Apple Health", fallback: fb)
    }
    public func startHealthObserving() async {
        guard !observingHealth, health.isAvailable else { return }
        observingHealth = true
        guard await health.hasRequestedAuthorization() else { observingHealth = false; return }
        do { try await health.startObserving { _ = await self.syncHealth() } }
        catch { healthStatus = healthErr(error, "Apple Health couldn't start automatic sync right now. Try again in a moment.") }
    }
    private func runHealthSync(epoch: Int) async -> HealthSyncReport? {
        guard health.isAvailable else { if accountEpoch == epoch { healthStatus = HealthBridgeError.unavailable.description }; return nil }
        guard let currentStore = store else { if accountEpoch == epoch { healthStatus = "Set the account first." }; return nil }
        do {
            let api = try client(), mode = ingestMode
            let coord = HealthSyncCoordinator(provider: health, store: currentStore, mode: mode) {
                try await api.ingestBatch($0, mode: mode) ?? HealthIngestResult()
            }
            let report = try await coord.sync(); guard isCurrent(epoch) else { return nil }
            settings.lastHealthSync = Date(); try? SettingsFile.save(settings, root: root)
            healthStatus = report.rejected > 0
                ? "Sent \(report.samples) readings, \(report.workouts) workouts (\(report.rejected) rejected; anchors kept for retry)."
                : (report.uploaded ? "Sent \(report.samples) readings, \(report.workouts) workouts." : "Apple Health is up to date.")
            return report
        } catch is CancellationError { return nil } catch {
            guard isCurrent(epoch) else { return nil }
            if let apiErr = error as? MealAPIError, apiErr.isAuthFailure {
                healthTokenStatus = .failed("Apple Health connection expired. Tap Reconnect Tokens.")
            }
            healthStatus = healthErr(error, "Apple Health couldn't sync right now. Try again in a moment."); return nil
        }
    }
    public func authorizeHealth() async { await requestHealthAccess() }
    public func requestHealthAccess() async {
        do { try await health.requestAuthorization(); healthStatus = "Apple Health access requested."; await startHealthObserving() }
        catch { healthStatus = healthErr(error, "Couldn't request Apple Health access. Check permissions in Settings and try again.") }
    }
    public func sendCoach(_ text: String) async {
        let trimmed = text.trimmed
        guard !trimmed.isEmpty, !coachRunning else { return }
        let epoch = accountEpoch, thread = coachThreadId
        errorText = nil; coachRunning = true
        coachLines.append(CoachLine(id: UUID().uuidString, role: "user", text: trimmed))
        let messages = coachLines.map { RunAgentInput.Message(id: $0.id, role: $0.role, content: $0.text) }
        let task = Task { @MainActor [weak self] in
            guard let self else { return }
            defer { if self.accountEpoch == epoch && self.coachThreadId == thread { self.coachRunning = false; self.coachTask = nil } }
            await self.streamCoach(epoch: epoch, thread: thread, messages: messages)
        }
        coachTask = task; await task.value
    }
    private func streamCoach(epoch: Int, thread: String, messages: [RunAgentInput.Message]) async {
        let isLive = { !Task.isCancelled && self.accountEpoch == epoch && self.coachThreadId == thread }
        do {
            let stream = try await client().runAgent(RunAgentInput(threadId: thread, messages: messages))
            var pending: [String: [CoachActivityCard]] = [:], order: [String] = []
            let flush = {
                for id in order {
                    if let cards = pending.removeValue(forKey: id), !cards.isEmpty {
                        self.coachLines.append(CoachLine(id: "\(id):cards", role: "assistant", text: "", cards: cards))
                    }
                }
            }
            for try await event in stream {
                guard isLive() else { break }
                switch event {
                case .runStarted(let ev, _, _) where !ev.isEmpty && ev != thread: continue
                case .runFinished(let ev, _) where !ev.isEmpty && ev != thread: continue
                case .activitySnapshot(let msgId, _, _, let replace, let cards) where !cards.isEmpty:
                    let base = msgId.hasSuffix(":cards") ? String(msgId.dropLast(6)) : msgId
                    if let i = coachLines.lastIndex(where: { $0.id == base || $0.id == msgId }) {
                        coachLines[i].cards = replace ? cards : (coachLines[i].cards + cards)
                    } else {
                        if pending[base] == nil { order.append(base) }
                        pending[base] = replace ? cards : ((pending[base] ?? []) + cards)
                    }
                case .textMessageStart(let id, _):
                    let cards = pending.removeValue(forKey: id) ?? []
                    coachLines.append(CoachLine(id: id, role: "assistant", text: "", cards: cards))
                case .textMessageContent(let id, let delta):
                    if let i = coachLines.lastIndex(where: { $0.id == id }) { coachLines[i].text += delta }
                    else {
                        let cards = pending.removeValue(forKey: id) ?? []
                        coachLines.append(CoachLine(id: id, role: "assistant", text: delta, cards: cards))
                    }
                case .runFinished: flush()
                case .runError(let msg, let code):
                    flush()
                    errorText = UserErrorFormatter.formatHTTP(status: 0, code: code ?? "", message: msg.trimmed,
                                                              subject: "Coach", fallback: "Coach couldn't finish that reply. Try again.")
                default: break
                }
            }
        } catch is CancellationError { return } catch {
            if isLive() {
                errorText = formatAPIError(error, subject: "Coach", fallback: "Coach couldn't finish that reply. Try again.")
            }
        }
    }
    public func newCoachThread() {
        coachTask?.cancel(); coachTask = nil; coachRunning = false
        coachThreadId = UUID().uuidString.lowercased(); coachLines = []
    }
    public func beginOnboarding() { onboardingInProgress = true; onboardingDismissed = false }
    public func dismissOnboarding() { onboardingInProgress = false; onboardingDismissed = true }
    public func dismissOnboardingForSession() { dismissOnboarding() }
    public func finishOnboarding() async { await completeOnboardingFlow() }
    public func completeOnboardingFlow() async { onboardingInProgress = false; onboardingDismissed = false; await refresh() }
    public func updateCachedSocialProfile(_ profile: SocialProfile) { socialProfile = profile }
    @discardableResult
    public func submitOnboardingTargets(_ input: TargetDeriveRequestDTO) async throws -> TargetsResponse {
        loadTask?.cancel(); loadTask = nil
        onboardingInProgress = true; onboardingDismissed = false; snapshotVersion &+= 1
        let derived = try await client().deriveTargets(input)
        snapshotVersion &+= 1; snapshot.targets = derived; snapshot.needsProfile = false
        if var today = snapshot.today {
            today.status = "ready"; today.target = derived; snapshot.today = today; snapshot.day = today.toDayPlan()
        } else {
            let dt = derived.dayType(on: selectedDay)
            snapshot.day = DayPlan(date: selectedDay, dayType: dt, targets: derived.macros(for: dt),
                                   slots: snapshot.day?.slots ?? [], waterMl: snapshot.day?.waterMl ?? 0)
        }
        try? await store?.saveSnapshot(snapshot); return derived
    }
    private func validatedAuthURL(_ raw: String) throws -> URL {
        let candidate = raw.trimmed.isEmpty ? MealServerDefaults.defaultServerURL : raw.trimmed
        guard let url = AppSettings(serverURL: candidate).validatedServerURL else {
            throw MealAPIError.notConfigured("Use an https address (http only for localhost)")
        }
        return url
    }
    private func finishAuth(_ session: SignedInSession) async throws {
        await completeSignIn(serverURL: session.serverURL, accountId: session.accountId, cookieHeader: session.cookieHeader)
        if !isSignedIn, let errorText { throw MealAPIError.transport(errorText) }
    }
    public func sendEmailCode(serverURL: String, email: String) async throws {
        try await MealAuthClient(transport: transport).sendEmailCode(baseURL: validatedAuthURL(serverURL), email: email)
    }
    public func verifyEmailCode(serverURL: String, email: String, code: String) async throws {
        let url = try validatedAuthURL(serverURL)
        try await finishAuth(MealAuthClient(transport: transport).verifyEmailCode(baseURL: url, email: email, code: code))
    }
    public func signInWithPassword(serverURL: String, email: String, password: String) async throws {
        let url = try validatedAuthURL(serverURL)
        try await finishAuth(MealAuthClient(transport: transport).signInWithPassword(baseURL: url, email: email, password: password))
    }
    public func signInWithGoogle(serverURL: String, authorize: ((URL) async throws -> String)? = nil) async throws {
        let url = try validatedAuthURL(serverURL), auth = MealAuthClient(transport: transport), pkce = PKCEPair.generate()
        let startURL = try auth.googleStartURL(baseURL: url, codeChallenge: pkce.challenge)
        let code: String
        if let authorize { code = try await authorize(startURL) } else {
            #if canImport(AuthenticationServices)
            code = try await GoogleWebAuthSession().authenticate(startURL: startURL)
            #else
            throw GoogleAuthError.unsupportedPlatform
            #endif
        }
        try await finishAuth(auth.exchangeOAuthCode(baseURL: url, code: code, codeVerifier: pkce.verifier))
    }
    public func completeSignIn(serverURL: URL, accountId: String, cookieHeader: String) async {
        let acct = accountId.trimmed, cookie = cookieHeader.trimmed
        guard !acct.isEmpty, !cookie.isEmpty else { errorText = "Sign-in returned an incomplete session."; return }
        let epoch = applyServerConfiguration(url: serverURL, accountId: acct, setNotice: false)
        do {
            try secrets.write(cookie, kind: .session, baseURL: serverURL, account: acct)
            credentialsVersion &+= 1; sessionNeedsReauth = false; queuePausedForAuth = false
        } catch { errorText = UserErrorFormatter.format(error, fallback: "Couldn't save your session on this device. Try again."); return }
        await load(); guard isCurrent(epoch) else { return }
        await provisionTokens(force: false); guard isCurrent(epoch) else { return }
        await refresh()
    }
    public func reconnectTokens() async { await provisionTokens(force: true) }
    public func provisionTokens(force: Bool = false) async {
        guard let serverURL = settings.validatedServerURL, let acct = accountId,
              secrets.has(.session, baseURL: serverURL, account: acct),
              !isProvisioningTokens, let api = try? client() else { return }
        let epoch = accountEpoch; isProvisioningTokens = true
        defer { if accountEpoch == epoch { isProvisioningTokens = false } }
        #if os(iOS)
        let device = "iPhone", mcp = "JADOS iPhone"
        #elseif os(watchOS)
        let device = "Apple Watch", mcp = "JADOS Watch"
        #else
        let device = "Mac", mcp = "JADOS Mac"
        #endif
        healthTokenStatus = await provisionOne(.healthIngest, serverURL, acct, epoch, force, healthTokenStatus,
                                               "Server returned an empty Health token.") {
            try await api.provisionHealthToken(deviceLabel: device)
        }
        guard isCurrent(epoch) else { return }
        mcpStatus = await provisionOne(.mcp, serverURL, acct, epoch, force, mcpStatus, "Server returned an empty MCP token.") {
            try await api.provisionMCPToken(label: mcp)
        }
    }
    private func provisionOne(_ kind: SecretKind, _ url: URL, _ acct: String, _ epoch: Int, _ force: Bool,
                              _ current: TokenProvisionStatus, _ emptyMsg: String,
                              _ fetch: () async throws -> String) async -> TokenProvisionStatus {
        if !force && secrets.has(kind, baseURL: url, account: acct) && current.isReady { return .ready }
        do {
            let token = try await fetch()
            guard isCurrent(epoch) else { return current }
            guard !token.isEmpty else { return .failed(emptyMsg) }
            try secrets.write(token, kind: kind, baseURL: url, account: acct); credentialsVersion &+= 1
            return .ready
        } catch {
            guard isCurrent(epoch) else { return current }
            if let apiErr = error as? MealAPIError, apiErr.isAuthFailure && !apiErr.isMCPAuthFailure { sessionNeedsReauth = true }
            return .failed(UserErrorFormatter.format(error, fallback: "Couldn't finish connecting right now. Try again in a moment."))
        }
    }
    public func signOut() {
        let url = settings.validatedServerURL, acct = accountId
        cancelInFlightTasks()
        if let url, let acct { for k in SecretKind.allCases { try? secrets.delete(k, baseURL: url, account: acct) } }
        accountEpoch &+= 1; credentialsVersion &+= 1
        isRefreshing = false; coachRunning = false; notice = nil; errorText = nil; healthStatus = nil
        resetAccountData(); settings.accountId = nil; settings.lastHealthSync = nil
        try? SettingsFile.save(settings, root: root)
    }
    private func resetAccountData() {
        snapshot = .empty; pendingCount = 0; conflictMutations = []; coachLines = []
        coachThreadId = UUID().uuidString.lowercased()
        mcpStatus = .unknown; healthTokenStatus = .unknown; isProvisioningTokens = false
        sessionNeedsReauth = false; queuePausedForAuth = false
        onboardingInProgress = false; onboardingDismissed = false; socialProfile = nil
    }
    private func cancelInFlightTasks() {
        refreshTask?.cancel(); refreshTask = nil; drainQueueTask?.cancel(); drainQueueTask = nil; isDrainingQueue = false
        coachTask?.cancel(); coachTask = nil; healthSyncInFlight?.cancel(); healthSyncInFlight = nil
        loadTask?.cancel(); loadTask = nil
    }
    @discardableResult
    private func applyServerConfiguration(url nextURL: URL, accountId rawAccountId: String, setNotice: Bool) -> Int {
        var next = settings
        next.serverURL = nextURL.absoluteString; next.accountId = rawAccountId.trimmed
        let switched = settings.validatedServerURL.map(ServerOrigin.normalize) != ServerOrigin.normalize(nextURL)
            || accountId != next.accountId.flatMap { $0.isEmpty ? nil : $0 }
        cancelInFlightTasks(); accountEpoch &+= 1; credentialsVersion &+= 1
        isRefreshing = false; coachRunning = false; errorText = nil; notice = nil; healthStatus = nil
        if switched { resetAccountData(); next.lastHealthSync = nil }
        settings = next
        do { try SettingsFile.save(settings, root: root); if setNotice { notice = "Saved." } }
        catch { errorText = UserErrorFormatter.format(error, fallback: "Couldn't save settings on this device. Try again.") }
        return accountEpoch
    }
    public func saveServer(url: String, accountId: String) {
        guard let nextURL = AppSettings(serverURL: url.trimmed).validatedServerURL else {
            errorText = "Use an https address (http only for localhost)."; return
        }
        _ = applyServerConfiguration(url: nextURL, accountId: accountId, setNotice: true)
        loadTask = Task { @MainActor [weak self] in await self?.load() }
    }
    public func setIngestMode(_ mode: HealthIngestMode) {
        settings.ingestMode = mode.rawValue; try? SettingsFile.save(settings, root: root)
    }
    public func saveSecret(_ value: String, kind: SecretKind) {
        guard let url = settings.validatedServerURL else { errorText = "Set the server address first."; return }
        guard let accountId else { errorText = "Set the account first."; return }
        let trimmed = value.trimmed
        do {
            if trimmed.isEmpty { try secrets.delete(kind, baseURL: url, account: accountId) }
            else { try secrets.write(trimmed, kind: kind, baseURL: url, account: accountId) }
            credentialsVersion &+= 1
            if kind == .session && !trimmed.isEmpty { sessionNeedsReauth = false; queuePausedForAuth = false }
            if kind == .mcp { mcpStatus = trimmed.isEmpty ? .unknown : .ready }
            else if kind == .healthIngest { healthTokenStatus = trimmed.isEmpty ? .unknown : .ready }
            notice = trimmed.isEmpty ? "\(kind.title) removed." : "\(kind.title) saved."
        } catch { errorText = UserErrorFormatter.format(error, fallback: "Couldn't update credentials on this device. Try again.") }
    }
    @discardableResult
    public func clearQueue() async -> Int {
        let epoch = accountEpoch, count = (try? await store?.clearQueue()) ?? 0
        if accountEpoch == epoch { applyPending([]); queuePausedForAuth = false }
        return count
    }
    public func discardConflict(id: String) async {
        let epoch = accountEpoch; guard let s = store else { return }
        try? await s.resolveConflict(id: id, updatedPayload: nil)
        let remaining = await s.pending(); if accountEpoch == epoch { applyPending(remaining) }
    }
    public func retryQueuedMutations() async { await resumeQueue(nil) }
    public func retryConflict(id: String) async { await resumeQueue(id) }
    private func resumeQueue(_ id: String?) async {
        let epoch = accountEpoch; guard let s = store, let api = try? client() else { return }
        if let id { try? await s.clearConflict(id: id) }
        queuePausedForAuth = false; await drainQueue(api, epoch: epoch, targetStore: s, bypassAuthPause: true)
    }
    public func dismissMessages() { notice = nil; errorText = nil }
    private func reqId() -> JSONValue { .string(UUID().uuidString.lowercased()) }
    private func enqueue(_ kind: PendingMutation.Kind, _ payload: JSONValue) async {
        let epoch = accountEpoch; guard let s = store else { errorText = "Set the account first."; return }
        do {
            let count = try await s.enqueue(PendingMutation(kind: kind, payload: payload))
            try await s.saveSnapshot(snapshot); guard isCurrent(epoch) else { return }
            pendingCount = count
        } catch {
            if isCurrent(epoch) { errorText = UserErrorFormatter.format(error, fallback: "Couldn't save that offline change. Try again.") }
            return
        }
        if !queuePausedForAuth && !sessionNeedsReauth, let api = try? client() {
            await drainQueue(api, epoch: epoch, targetStore: s)
        }
    }
    private func drainQueue(_ api: MealAPIClient, epoch: Int, targetStore: LocalStore?, bypassAuthPause: Bool = false) async {
        while let running = drainQueueTask { _ = await running.value; guard isCurrent(epoch) else { return } }
        guard !isDrainingQueue, let s = targetStore, bypassAuthPause || (!sessionNeedsReauth && !queuePausedForAuth) else { return }
        isDrainingQueue = true
        let task = Task { @MainActor [weak self] in
            guard let self else { return }
            defer { if self.accountEpoch == epoch { self.isDrainingQueue = false; self.drainQueueTask = nil } }
            let report = try? await s.drain { await Self.send($0, api: api) }
            guard self.isCurrent(epoch) else { return }
            let remaining = await s.pending(); guard self.isCurrent(epoch) else { return }
            self.applyPending(remaining)
            if report?.authRequired == true {
                self.sessionNeedsReauth = true; self.queuePausedForAuth = true
                let n = self.pendingCount
                self.errorText = "Session expired. Sign in again to sync \(n) pending change\(n == 1 ? "" : "s")."
            } else if let c = report?.conflicts, !c.isEmpty {
                self.errorText = "Sync conflict preserved for review: " + c.joined(separator: "; ")
            } else if let d = report?.dropped, !d.isEmpty {
                self.errorText = "Some changes couldn't be saved: " + d.joined(separator: "; ")
            }
        }
        drainQueueTask = task; await task.value
    }
    nonisolated static func send(_ m: PendingMutation, api: MealAPIClient) async -> DrainOutcome {
        let p = m.payload, id = p["requestId"]?.stringValue ?? m.id
        do {
            switch m.kind {
            case .water:
                guard let day = p["date"]?.stringValue.flatMap(CalendarDay.init) else { return .drop("bad water entry") }
                let cups = p["cups"]?.intValue.map(WaterUnits.clampedCups) ?? p["ml"]?.doubleValue.map(WaterUnits.cups(fromMl:))
                guard let cups else { return .drop("bad water entry") }
                try await api.logWater(cups: cups, on: day, requestId: id)
            case .workout: try await api.logWorkout(try p.decode(ManualWorkoutCreateDTO.self, decoder: ISOInstant.decoder()))
            case .sleep: try await api.logSleep(try p.decode(ManualSleepCreateDTO.self, decoder: ISOInstant.decoder()))
            case .shoppingAdd:
                guard let per = p["periodId"]?.stringValue, let name = p["name"]?.stringValue else { return .drop("bad line") }
                _ = try await api.addShoppingLine(periodId: per, name: name, grams: p["grams"]?.doubleValue, note: nil, requestId: id)
            case .shoppingCheck:
                guard let per = p["periodId"]?.stringValue, let line = p["lineId"]?.stringValue,
                      let rev = p["expectedRevision"]?.intValue, let chk = p["checked"]?.boolValue else { return .drop("bad check") }
                _ = try await api.setShoppingChecked(periodId: per, lineId: line, expectedRevision: rev, checked: chk, requestId: id)
            }
            return .sent
        } catch let e as MealAPIError {
            switch e {
            case .notDeployed, .notSignedIn, .notConfigured: return .retry(e.description)
            case .http(let status, _, let msg):
                let d = msg.isEmpty ? e.description : msg
                if e.isMCPAuthFailure { return .retry(d) }
                if status == 401 { return .authRequired(d) }
                if status == 409 { return .conflict(d) }
                return e.isRetryable ? .retry(e.description) : .drop(e.description)
            default: return e.isRetryable ? .retry(e.description) : .drop(e.description)
            }
        } catch is DecodingError { return .drop("invalid queued payload") }
        catch { return .retry(UserErrorFormatter.format(error)) }
    }
}
