import Foundation
import Observation
import MealCore
import MealAPI
import MealPersistence
import HealthKitBridge

/// The app state shared by the Mac, iPhone and agent surfaces. The server owns every number; this
/// model shows its last answer, queues offline changes and never derives targets.
@MainActor
@Observable
public final class CompanionModel {
    public struct CoachLine: Identifiable, Hashable, Sendable {
        public let id: String
        public var role: String
        public var text: String
    }

    // MARK: State

    public private(set) var settings: AppSettings
    public private(set) var snapshot: AccountSnapshot = .empty
    public private(set) var pendingCount = 0
    public private(set) var isRefreshing = false
    public private(set) var notice: String?
    public private(set) var errorText: String?
    public private(set) var coachLines: [CoachLine] = []
    public private(set) var coachRunning = false
    public private(set) var healthStatus: String?
    public private(set) var accountEpoch = 0
    public private(set) var credentialsVersion = 0
    public var selectedDay: CalendarDay

    public let root: URL
    public let secrets: any SecretStore
    public let health: any HealthDataProvider
    private let transport: any HTTPTransport
    public private(set) var coachThreadId = UUID().uuidString.lowercased()
    private var refreshTask: Task<Void, Never>?
    private var coachTask: Task<Void, Never>?
    private var loadTask: Task<Void, Never>?
    private var healthSyncInFlight: Task<HealthSyncReport?, Never>?
    private var observingHealth = false

    public init(root: URL = StoreLocation.root(), secrets: any SecretStore, health: any HealthDataProvider,
                transport: any HTTPTransport = URLSessionTransport(), timeZone: TimeZone = .current) {
        self.root = root
        self.secrets = secrets
        self.health = health
        self.transport = transport
        self.settings = SettingsFile.load(root: root)
        self.selectedDay = CalendarDay(Date(), in: timeZone)
    }

    // MARK: Derived

    public var accountId: String? { settings.accountId.flatMap { $0.isEmpty ? nil : $0 } }
    public var isConfigured: Bool { settings.validatedServerURL != nil && accountId != nil }
    public var isSignedIn: Bool { isConfigured && (hasSecret(.session) || hasSecret(.mcp)) }
    public var effectiveServerURL: String {
        if let raw = settings.serverURL?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty {
            return raw
        }
        return MealServerDefaults.defaultServerURL
    }
    public var ingestMode: HealthIngestMode { HealthIngestMode(rawValue: settings.ingestMode) ?? .v2 }

    public func hasSecret(_ kind: SecretKind) -> Bool {
        _ = credentialsVersion
        guard let url = settings.validatedServerURL, let accountId else { return false }
        return secrets.has(kind, baseURL: url, account: accountId)
    }

    /// Today's macro targets for the selected day, from the server revision only.
    public var targetMacros: MacroTargets? {
        if let day = snapshot.day, day.date == selectedDay, let targets = day.targets { return targets }
        guard let targets = snapshot.targets else { return nil }
        return targets.macros(for: targets.dayType(on: selectedDay))
    }

    public var dayType: DayType? { snapshot.targets?.dayType(on: selectedDay) }
    public var eaten: MacroTargets { snapshot.day?.date == selectedDay ? snapshot.day!.eaten : MacroTargets(kcal: 0, protein: 0, carbs: 0, fat: 0) }
    public var waterMl: Double { snapshot.day?.date == selectedDay ? snapshot.day!.waterMl : 0 }

    public var store: LocalStore? {
        guard let accountId else { return nil }
        return LocalStore(account: accountId, serverURL: settings.validatedServerURL, root: root)
    }

    func client() throws -> MealAPIClient {
        guard let url = settings.validatedServerURL else { throw MealAPIError.notConfigured("server address (https)") }
        guard let accountId else { throw MealAPIError.notConfigured("account id") }
        return MealAPIClient(config: MealServerConfig(baseURL: url, accountId: accountId), transport: transport, secrets: secrets)
    }

    // MARK: Lifecycle

    public func load() async {
        let epoch = accountEpoch
        guard let currentStore = store else {
            if accountEpoch == epoch {
                snapshot = .empty
                pendingCount = 0
            }
            return
        }
        let loadedSnapshot = await currentStore.snapshot()
        let loadedPending = await currentStore.pending().count
        guard accountEpoch == epoch, !Task.isCancelled else { return }
        snapshot = loadedSnapshot
        pendingCount = loadedPending
    }

    /// Re-reads everything from the server, then replays the offline queue.
    public func refresh() async {
        guard !isRefreshing else { return }
        let epoch = accountEpoch
        let day = selectedDay
        let currentStore = store
        isRefreshing = true
        errorText = nil
        notice = nil

        let task = Task { @MainActor [weak self] in
            guard let self else { return }
            defer {
                if self.accountEpoch == epoch {
                    self.isRefreshing = false
                    self.refreshTask = nil
                }
            }
            do {
                let api = try self.client()
                await self.drainQueue(api, epoch: epoch, targetStore: currentStore)
                guard self.accountEpoch == epoch, !Task.isCancelled else { return }

                var next = self.snapshot
                do {
                    let targetsStatus = try await api.targets(on: day)
                    guard self.accountEpoch == epoch, !Task.isCancelled else { return }
                    switch targetsStatus {
                    case .ready(let targets):
                        next.targets = targets
                        next.needsProfile = false
                    case .needsProfile:
                        next.targets = nil
                        next.needsProfile = true
                    }
                } catch let error as MealAPIError {
                    guard self.accountEpoch == epoch, !Task.isCancelled else { return }
                    self.note(error)
                }

                do {
                    let todayPlan = try await api.today(on: day)
                    guard self.accountEpoch == epoch, !Task.isCancelled else { return }
                    next.day = todayPlan
                } catch let error as MealAPIError {
                    guard self.accountEpoch == epoch, !Task.isCancelled else { return }
                    self.note(error)
                }

                do {
                    let periods = try await api.shoppingPeriods(from: day, to: day)
                    guard self.accountEpoch == epoch, !Task.isCancelled else { return }
                    if let period = periods.first {
                        let list = try await api.shoppingList(id: period.id)
                        guard self.accountEpoch == epoch, !Task.isCancelled else { return }
                        next.shopping = list
                    } else {
                        next.shopping = nil
                    }
                } catch let error as MealAPIError {
                    guard self.accountEpoch == epoch, !Task.isCancelled else { return }
                    self.note(error)
                }

                let dyn = await self.dynamicState(api: api, day: day, base: next, epoch: epoch)
                guard self.accountEpoch == epoch, !Task.isCancelled else { return }
                next.dynamic = dyn

                let recentWorkouts = try? await self.health.recentWorkouts(days: 7)
                guard self.accountEpoch == epoch, !Task.isCancelled else { return }
                if let recentWorkouts, !recentWorkouts.isEmpty { next.workouts = recentWorkouts }

                let lastSleep = try? await self.health.lastNightSleep(timeZone: .current, now: Date())
                guard self.accountEpoch == epoch, !Task.isCancelled else { return }
                if let lastSleep { next.sleep = lastSleep }

                self.snapshot = next
                try await currentStore?.saveSnapshot(next)
            } catch is CancellationError {
                return
            } catch {
                guard self.accountEpoch == epoch, !Task.isCancelled else { return }
                self.errorText = String(describing: error)
            }
            guard self.accountEpoch == epoch, !Task.isCancelled else { return }
            self.pendingCount = await currentStore?.pending().count ?? 0
        }
        refreshTask = task
        await task.value
    }

    private func note(_ error: MealAPIError) {
        switch error {
        case .notDeployed, .notSignedIn: notice = [notice, error.description].compactMap { $0 }.joined(separator: " ")
        default: errorText = error.description
        }
    }

    /// Server result first. Decoding or invariant errors surface explicitly — never masked as a
    /// fake local hold. Only offline/undeployed/unsigned-in falls back to the local preview.
    private func dynamicState(api: MealAPIClient, day: CalendarDay, base: AccountSnapshot,
                              epoch: Int) async -> LiquidDynamicState? {
        do {
            return try await api.dynamicNutrition(on: day)
        } catch let error as MealAPIError {
            guard accountEpoch == epoch, !Task.isCancelled else { return nil }
            switch error {
            case .notDeployed, .transport, .notSignedIn:
                let baseline = base.targets.map { $0.macros(for: $0.dayType(on: day)) }
                let input = LiquidDynamicInput(
                    date: day, baseline: baseline, baselineRevision: base.targets?.revision?.revision,
                    floors: base.targets?.revision?.floors, eligibility: .unknown, activeEnergyKcal: nil,
                    expectedActiveKcal: nil, dayFraction: 1, workouts: base.workouts, priorWeekAddedKcal: 0,
                    coverage: .init(activityDays: 0, sleepNights: base.sleep == nil ? 0 : 1, baselineDays: 0),
                    sleep: base.sleep)
                return LiquidDynamicCalculator.evaluate(input)
            default:
                note(error)
                return nil
            }
        } catch {
            guard accountEpoch == epoch, !Task.isCancelled else { return nil }
            errorText = String(describing: error)
            return nil
        }
    }

    // MARK: Actions

    public func logWater(_ ml: Double) async {
        guard ml > 0, ml.isFinite else { return }
        let currentMl = waterMl
        let totalCups = WaterUnits.cups(fromMl: currentMl + ml)
        let syncedMl = WaterUnits.ml(fromCups: totalCups)
        if var day = snapshot.day, day.date == selectedDay {
            day.waterMl = syncedMl
            snapshot.day = day
        } else {
            snapshot.day = DayPlan(date: selectedDay, dayType: dayType ?? .rest, targets: targetMacros,
                                   slots: [], waterMl: syncedMl)
        }
        try? await health.write(NutritionEntry(date: Date(), waterMl: ml))
        let requestId = UUID().uuidString.lowercased()
        await enqueue(.water, [
            "date": .string(selectedDay.description),
            "cups": .number(Double(totalCups)),
            "requestId": .string(requestId),
        ])
    }

    public func addShoppingItem(name: String, grams: Double?) async {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...160).contains(trimmed.count), let period = snapshot.shopping else {
            errorText = snapshot.shopping == nil ? "No shopping list for this day yet." : "Names are 1-160 characters."
            return
        }
        if let grams, !(grams.isFinite && grams > 0) {
            errorText = "Grams must be a positive number."
            return
        }
        await enqueue(.shoppingAdd, ["periodId": .string(period.id), "name": .string(trimmed),
                                     "grams": grams.map(JSONValue.number) ?? .null,
                                     "requestId": .string(UUID().uuidString.lowercased())])
    }

    public func setChecked(_ item: ShoppingItem, _ checked: Bool) async {
        if var list = snapshot.shopping, let index = list.items.firstIndex(where: { $0.id == item.id }) {
            list.items[index].checked = checked
            snapshot.shopping = list
        }
        await enqueue(.shoppingCheck, ["periodId": .string(item.periodId), "lineId": .string(item.id),
                                       "expectedRevision": .number(Double(item.revision)), "checked": .bool(checked),
                                       "requestId": .string(UUID().uuidString.lowercased())])
    }

    public func logWorkout(modality: WorkoutModality, minutes: Int, kcal: Double?,
                           title: String? = nil, rpe: Int? = nil, notes: String? = nil,
                           start: Date? = nil, timeZone: TimeZone = .current) async {
        guard (1...WorkoutValidation.maxMinutes).contains(minutes) else {
            errorText = WorkoutValidationError.invalidDuration.description
            return
        }
        if let kcal, WorkoutValidation.validActiveKcal(kcal) == nil {
            errorText = WorkoutValidationError.invalidActiveKcal.description
            return
        }
        let validKcal = WorkoutValidation.validActiveKcal(kcal)
        let begin = start ?? Date().addingTimeInterval(-Double(minutes) * 60)
        let end = begin.addingTimeInterval(Double(minutes) * 60)
        let dto = ManualWorkoutCreateDTO(modality: modality, title: title, start: begin, end: end,
                                         timeZone: timeZone, activeKcal: validKcal, rpe: rpe, notes: notes)
        guard dto.isValid else {
            errorText = WorkoutValidationError.invalidDuration.description
            return
        }
        let record = WorkoutRecord(id: "manual-\(UUID().uuidString.lowercased())", modality: modality, start: begin,
                                   end: end, activeKcal: validKcal, distanceM: nil, source: "manual")
        snapshot.workouts.insert(record, at: 0)
        if let payload = try? JSONValue.from(dto, encoder: ISOInstant.encoder()) {
            await enqueue(.workout, payload)
        }
    }

    public func logSleep(start: Date, end: Date, quality: Int? = nil, notes: String? = nil,
                         timeZone: TimeZone = .current,
                         requestId: String = UUID().uuidString.lowercased()) async {
        let dto = ManualSleepCreateDTO(requestId: requestId, start: start, end: end, timeZone: timeZone,
                                       quality: quality, notes: notes)
        guard dto.isValid else {
            errorText = "Sleep end must be after start, within 24 hours."
            return
        }
        let minutes = max(0, end.timeIntervalSince(start) / 60)
        snapshot.sleep = SleepSummary(wakeDate: CalendarDay(end, in: timeZone), asleepMinutes: minutes,
                                      inBedMinutes: nil, restingHeartRate: nil, hrvSdnn: nil, readiness: nil)
        if let payload = try? JSONValue.from(dto, encoder: ISOInstant.encoder()) {
            await enqueue(.sleep, payload)
        }
    }

    /// Runs one Health sync at a time: two overlapping runs would read the same anchors and send
    /// the same readings twice.
    @discardableResult
    public func syncHealth() async -> HealthSyncReport? {
        while let running = healthSyncInFlight { _ = await running.value }
        let epoch = accountEpoch
        let task = Task { () -> HealthSyncReport? in
            let report = await self.runHealthSync(epoch: epoch)
            if self.accountEpoch == epoch {
                self.healthSyncInFlight = nil
            }
            return report
        }
        healthSyncInFlight = task
        return await task.value
    }

    /// Registers the HealthKit observers once access has been asked for. Call at every launch
    /// (HealthKit's background launches included) and after the access sheet.
    public func startHealthObserving() async {
        guard !observingHealth, health.isAvailable else { return }
        observingHealth = true
        guard await health.hasRequestedAuthorization() else { observingHealth = false; return }
        let model = self
        do {
            try await health.startObserving { _ = await model.syncHealth() }
        } catch {
            healthStatus = String(describing: error)
        }
    }

    private func runHealthSync(epoch: Int) async -> HealthSyncReport? {
        guard health.isAvailable else {
            if accountEpoch == epoch { healthStatus = HealthBridgeError.unavailable.description }
            return nil
        }
        guard let currentStore = store else {
            if accountEpoch == epoch { healthStatus = "Set the account first." }
            return nil
        }
        do {
            let api = try client()
            let mode = ingestMode
            let coordinator = HealthSyncCoordinator(provider: health, store: currentStore, mode: mode) { batch in
                try await api.ingestBatch(batch, mode: mode) ?? HealthIngestResult()
            }
            let report = try await coordinator.sync()
            guard accountEpoch == epoch, !Task.isCancelled else { return nil }
            settings.lastHealthSync = Date()
            try? SettingsFile.save(settings, root: root)
            if report.rejected > 0 {
                healthStatus = "Sent \(report.samples) readings, \(report.workouts) workouts (\(report.rejected) rejected; anchors kept for retry)."
            } else {
                healthStatus = report.uploaded
                    ? "Sent \(report.samples) readings, \(report.workouts) workouts."
                    : "Apple Health is up to date."
            }
            return report
        } catch is CancellationError {
            return nil
        } catch {
            guard accountEpoch == epoch, !Task.isCancelled else { return nil }
            healthStatus = String(describing: error)
            return nil
        }
    }

    public func requestHealthAccess() async {
        do {
            try await health.requestAuthorization()
            healthStatus = "Apple Health access requested."
            await startHealthObserving()
        } catch {
            healthStatus = String(describing: error)
        }
    }

    public func sendCoach(_ text: String) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !coachRunning else { return }
        let epoch = accountEpoch
        let activeThread = coachThreadId
        coachLines.append(CoachLine(id: UUID().uuidString, role: "user", text: trimmed))
        coachRunning = true
        let messages = coachLines.map { RunAgentInput.Message(id: $0.id, role: $0.role, content: $0.text) }

        let task = Task { @MainActor [weak self] in
            guard let self else { return }
            defer {
                if self.accountEpoch == epoch && self.coachThreadId == activeThread {
                    self.coachRunning = false
                    self.coachTask = nil
                }
            }
            do {
                let api = try self.client()
                let stream = try await api.runAgent(RunAgentInput(threadId: activeThread, messages: messages))
                for try await event in stream {
                    guard !Task.isCancelled, self.accountEpoch == epoch, self.coachThreadId == activeThread else {
                        break
                    }
                    switch event {
                    case .runStarted(let evThread, _, _) where !evThread.isEmpty && evThread != activeThread:
                        continue
                    case .runFinished(let evThread, _) where !evThread.isEmpty && evThread != activeThread:
                        continue
                    case .textMessageStart(let id, _):
                        self.coachLines.append(CoachLine(id: id, role: "assistant", text: ""))
                    case .textMessageContent(let id, let delta):
                        if let index = self.coachLines.lastIndex(where: { $0.id == id }) {
                            self.coachLines[index].text += delta
                        } else {
                            self.coachLines.append(CoachLine(id: id, role: "assistant", text: delta))
                        }
                    case .runError(let message, _):
                        self.errorText = "Coach: \(message)"
                    default:
                        break
                    }
                }
            } catch is CancellationError {
                return
            } catch {
                guard !Task.isCancelled, self.accountEpoch == epoch, self.coachThreadId == activeThread else {
                    return
                }
                self.errorText = "Coach: \(error)"
            }
        }
        coachTask = task
        await task.value
    }

    public func newCoachThread() {
        coachTask?.cancel()
        coachTask = nil
        coachRunning = false
        coachThreadId = UUID().uuidString.lowercased()
        coachLines = []
    }

    // MARK: Native Sign-In & Sign-Out

    private func validatedAuthURL(_ raw: String) throws -> URL {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let candidate = trimmed.isEmpty ? MealServerDefaults.defaultServerURL : trimmed
        guard let url = AppSettings(serverURL: candidate).validatedServerURL else {
            throw MealAPIError.notConfigured("Use an https address (http only for localhost)")
        }
        return url
    }

    public func sendEmailCode(serverURL: String, email: String) async throws {
        let url = try validatedAuthURL(serverURL)
        try await MealAuthClient(transport: transport).sendEmailCode(baseURL: url, email: email)
    }

    public func verifyEmailCode(serverURL: String, email: String, code: String) async throws {
        let url = try validatedAuthURL(serverURL)
        let session = try await MealAuthClient(transport: transport)
            .verifyEmailCode(baseURL: url, email: email, code: code)
        await completeSignIn(serverURL: session.serverURL, accountId: session.accountId, cookieHeader: session.cookieHeader)
        if !isSignedIn, let errorText {
            throw MealAPIError.transport(errorText)
        }
    }

    public func signInWithPassword(serverURL: String, email: String, password: String) async throws {
        let url = try validatedAuthURL(serverURL)
        let session = try await MealAuthClient(transport: transport)
            .signInWithPassword(baseURL: url, email: email, password: password)
        await completeSignIn(serverURL: session.serverURL, accountId: session.accountId, cookieHeader: session.cookieHeader)
        if !isSignedIn, let errorText {
            throw MealAPIError.transport(errorText)
        }
    }

    public func signInWithGoogle(
        serverURL: String,
        authorize: ((URL) async throws -> String)? = nil
    ) async throws {
        let url = try validatedAuthURL(serverURL)
        let authClient = MealAuthClient(transport: transport)
        let pkce = PKCEPair.generate()
        let startURL = try authClient.googleStartURL(baseURL: url, codeChallenge: pkce.challenge)
        let code: String
        if let authorize {
            code = try await authorize(startURL)
        } else {
            #if canImport(AuthenticationServices)
            let webAuth = GoogleWebAuthSession()
            code = try await webAuth.authenticate(startURL: startURL)
            #else
            throw GoogleAuthError.unsupportedPlatform
            #endif
        }
        let session = try await authClient.exchangeOAuthCode(
            baseURL: url,
            code: code,
            codeVerifier: pkce.verifier
        )
        await completeSignIn(serverURL: session.serverURL, accountId: session.accountId, cookieHeader: session.cookieHeader)
        if !isSignedIn, let errorText {
            throw MealAPIError.transport(errorText)
        }
    }

    /// Persists the verified session, auto-provisions Apple Health & MCP tokens (soft-failing on
    /// server errors so sign-in is never blocked), and immediately refreshes the account.
    public func completeSignIn(serverURL: URL, accountId: String, cookieHeader: String) async {
        let cleanAccount = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanCookie = cookieHeader.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanAccount.isEmpty, !cleanCookie.isEmpty else {
            errorText = "Sign-in returned an incomplete session."
            return
        }

        let epoch = applyServerConfiguration(url: serverURL, accountId: cleanAccount, setNotice: false)

        do {
            try secrets.write(cleanCookie, kind: .session, baseURL: serverURL, account: cleanAccount)
            credentialsVersion &+= 1
        } catch {
            errorText = String(describing: error)
            return
        }

        await load()
        guard accountEpoch == epoch, !Task.isCancelled else { return }

        #if os(iOS)
        let deviceLabel = "iPhone"
        let mcpLabel = "Meal Companion iPhone"
        #elseif os(watchOS)
        let deviceLabel = "Apple Watch"
        let mcpLabel = "Meal Companion Watch"
        #else
        let deviceLabel = "Mac"
        let mcpLabel = "Meal Companion Mac"
        #endif

        if let api = try? client() {
            if !secrets.has(.healthIngest, baseURL: serverURL, account: cleanAccount) {
                if let token = try? await api.provisionHealthToken(deviceLabel: deviceLabel),
                   !token.isEmpty, accountEpoch == epoch, !Task.isCancelled {
                    try? secrets.write(token, kind: .healthIngest, baseURL: serverURL, account: cleanAccount)
                    credentialsVersion &+= 1
                }
            }
            if !secrets.has(.mcp, baseURL: serverURL, account: cleanAccount) {
                if let raw = try? await api.provisionMCPToken(label: mcpLabel),
                   !raw.isEmpty, accountEpoch == epoch, !Task.isCancelled {
                    try? secrets.write(raw, kind: .mcp, baseURL: serverURL, account: cleanAccount)
                    credentialsVersion &+= 1
                }
            }
        }

        guard accountEpoch == epoch, !Task.isCancelled else { return }
        await refresh()
    }

    /// Cancels in-flight work, clears secrets for the current origin+account, and resets state.
    public func signOut() {
        let currentURL = settings.validatedServerURL
        let currentAccount = accountId

        cancelInFlightTasks()

        if let currentURL, let currentAccount {
            for kind in SecretKind.allCases {
                try? secrets.delete(kind, baseURL: currentURL, account: currentAccount)
            }
        }

        accountEpoch &+= 1
        credentialsVersion &+= 1
        isRefreshing = false
        coachRunning = false
        snapshot = .empty
        pendingCount = 0
        coachLines = []
        coachThreadId = UUID().uuidString.lowercased()
        notice = nil
        errorText = nil
        healthStatus = nil

        settings.accountId = nil
        settings.lastHealthSync = nil
        try? SettingsFile.save(settings, root: root)
    }

    private func cancelInFlightTasks() {
        refreshTask?.cancel()
        refreshTask = nil
        coachTask?.cancel()
        coachTask = nil
        healthSyncInFlight?.cancel()
        healthSyncInFlight = nil
        loadTask?.cancel()
        loadTask = nil
    }

    @discardableResult
    private func applyServerConfiguration(url nextURL: URL, accountId rawAccountId: String, setNotice: Bool) -> Int {
        var next = settings
        next.serverURL = nextURL.absoluteString
        next.accountId = rawAccountId.trimmingCharacters(in: .whitespacesAndNewlines)

        let previousOrigin = settings.validatedServerURL.map(ServerOrigin.normalize)
        let nextOrigin = ServerOrigin.normalize(nextURL)
        let previousAccount = self.accountId
        let nextAccount = next.accountId.flatMap { $0.isEmpty ? nil : $0 }
        let didSwitch = previousOrigin != nextOrigin || previousAccount != nextAccount

        cancelInFlightTasks()

        accountEpoch &+= 1
        credentialsVersion &+= 1
        isRefreshing = false
        coachRunning = false
        errorText = nil
        notice = nil
        healthStatus = nil

        if didSwitch {
            snapshot = .empty
            pendingCount = 0
            coachLines = []
            coachThreadId = UUID().uuidString.lowercased()
            next.lastHealthSync = nil
        }

        settings = next
        do {
            try SettingsFile.save(settings, root: root)
            if setNotice { notice = "Saved." }
        } catch {
            errorText = String(describing: error)
        }
        return accountEpoch
    }

    // MARK: Settings and secrets

    public func saveServer(url: String, accountId: String) {
        let trimmedURL = url.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let nextURL = AppSettings(serverURL: trimmedURL).validatedServerURL else {
            errorText = "Use an https address (http only for localhost)."
            return
        }
        _ = applyServerConfiguration(url: nextURL, accountId: accountId, setNotice: true)

        // Load the newly selected account's local store right away.
        loadTask = Task { @MainActor [weak self] in
            await self?.load()
        }
    }

    public func setIngestMode(_ mode: HealthIngestMode) {
        settings.ingestMode = mode.rawValue
        try? SettingsFile.save(settings, root: root)
    }

    /// Stores an origin-scoped credential in the Keychain. The value is never shown again or logged.
    public func saveSecret(_ value: String, kind: SecretKind) {
        guard let url = settings.validatedServerURL else { errorText = "Set the server address first."; return }
        guard let accountId else { errorText = "Set the account first."; return }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            if trimmed.isEmpty { try secrets.delete(kind, baseURL: url, account: accountId) }
            else { try secrets.write(trimmed, kind: kind, baseURL: url, account: accountId) }
            credentialsVersion &+= 1
            notice = trimmed.isEmpty ? "\(kind.title) removed." : "\(kind.title) saved."
        } catch {
            errorText = String(describing: error)
        }
    }

    @discardableResult
    public func clearQueue() async -> Int {
        let epoch = accountEpoch
        let count = (try? await store?.clearQueue()) ?? 0
        if accountEpoch == epoch { pendingCount = 0 }
        return count
    }

    public func dismissMessages() {
        notice = nil
        errorText = nil
    }

    // MARK: Queue

    private func enqueue(_ kind: PendingMutation.Kind, _ payload: JSONValue) async {
        let epoch = accountEpoch
        guard let currentStore = store else { errorText = "Set the account first."; return }
        do {
            let count = try await currentStore.enqueue(PendingMutation(kind: kind, payload: payload))
            try await currentStore.saveSnapshot(snapshot)
            guard accountEpoch == epoch, !Task.isCancelled else { return }
            pendingCount = count
        } catch {
            guard accountEpoch == epoch, !Task.isCancelled else { return }
            errorText = String(describing: error)
            return
        }
        if let api = try? client() {
            await drainQueue(api, epoch: epoch, targetStore: currentStore)
        }
    }

    private func drainQueue(_ api: MealAPIClient, epoch: Int, targetStore: LocalStore?) async {
        guard let currentStore = targetStore else { return }
        let report = try? await currentStore.drain { mutation in await Self.send(mutation, api: api) }
        guard accountEpoch == epoch, !Task.isCancelled else { return }
        pendingCount = await currentStore.pending().count
        guard accountEpoch == epoch, !Task.isCancelled else { return }
        if let dropped = report?.dropped, !dropped.isEmpty {
            errorText = "The server refused: " + dropped.joined(separator: "; ")
        }
    }

    nonisolated static func send(_ mutation: PendingMutation, api: MealAPIClient) async -> DrainOutcome {
        let p = mutation.payload
        do {
            switch mutation.kind {
            case .water:
                guard let day = p["date"]?.stringValue.flatMap(CalendarDay.init) else {
                    return .drop("bad water entry")
                }
                let cups: Int
                if let c = p["cups"]?.intValue {
                    cups = WaterUnits.clampedCups(c)
                } else if let ml = p["ml"]?.doubleValue {
                    cups = WaterUnits.cups(fromMl: ml)
                } else {
                    return .drop("bad water entry")
                }
                let requestId = p["requestId"]?.stringValue ?? mutation.id
                try await api.logWater(cups: cups, on: day, requestId: requestId)
            case .workout:
                let dto = try p.decode(ManualWorkoutCreateDTO.self, decoder: ISOInstant.decoder())
                try await api.logWorkout(dto)
            case .sleep:
                let dto = try p.decode(ManualSleepCreateDTO.self, decoder: ISOInstant.decoder())
                try await api.logSleep(dto)
            case .shoppingAdd:
                guard let period = p["periodId"]?.stringValue, let name = p["name"]?.stringValue else { return .drop("bad line") }
                _ = try await api.addShoppingLine(periodId: period, name: name, grams: p["grams"]?.doubleValue, note: nil,
                                                  requestId: p["requestId"]?.stringValue ?? mutation.id)
            case .shoppingCheck:
                guard let period = p["periodId"]?.stringValue, let line = p["lineId"]?.stringValue,
                      let revision = p["expectedRevision"]?.intValue, let checked = p["checked"]?.boolValue else {
                    return .drop("bad check")
                }
                _ = try await api.setShoppingChecked(periodId: period, lineId: line, expectedRevision: revision,
                                                     checked: checked, requestId: p["requestId"]?.stringValue ?? mutation.id)
            }
            return .sent
        } catch let error as MealAPIError {
            switch error {
            // Not deployed or not signed in yet: keep it for later, nothing is lost.
            case .notDeployed, .notSignedIn, .notConfigured: return .retry(error.description)
            case _ where error.isRetryable: return .retry(error.description)
            default: return .drop(error.description)
            }
        } catch is DecodingError {
            return .drop("invalid queued payload")
        } catch {
            return .retry(String(describing: error))
        }
    }
}
