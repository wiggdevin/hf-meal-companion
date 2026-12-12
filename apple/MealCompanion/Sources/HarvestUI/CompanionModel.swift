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
    public var selectedDay: CalendarDay

    public let root: URL
    public let secrets: any SecretStore
    public let health: any HealthDataProvider
    private let transport: any HTTPTransport
    private var coachThreadId = UUID().uuidString.lowercased()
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
    public var ingestMode: HealthIngestMode { HealthIngestMode(rawValue: settings.ingestMode) ?? .v1Compatible }

    public func hasSecret(_ kind: SecretKind) -> Bool {
        guard let accountId else { return false }
        return secrets.has(kind, account: accountId)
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

    var store: LocalStore? { accountId.map { LocalStore(account: $0, root: root) } }

    func client() throws -> MealAPIClient {
        guard let url = settings.validatedServerURL else { throw MealAPIError.notConfigured("server address (https)") }
        guard let accountId else { throw MealAPIError.notConfigured("account id") }
        return MealAPIClient(config: MealServerConfig(baseURL: url, accountId: accountId), transport: transport, secrets: secrets)
    }

    // MARK: Lifecycle

    public func load() async {
        guard let store else { return }
        snapshot = await store.snapshot()
        pendingCount = await store.pending().count
    }

    /// Re-reads everything from the server, then replays the offline queue.
    public func refresh() async {
        guard !isRefreshing else { return }
        isRefreshing = true
        defer { isRefreshing = false }
        errorText = nil
        notice = nil
        do {
            let api = try client()
            await drainQueue(api)
            var next = snapshot
            let day = selectedDay
            do {
                switch try await api.targets(on: day) {
                case .ready(let targets):
                    next.targets = targets
                    next.needsProfile = false
                case .needsProfile:
                    next.targets = nil
                    next.needsProfile = true
                }
            } catch let error as MealAPIError { note(error) }
            do { next.day = try await api.today(on: day) } catch let error as MealAPIError { note(error) }
            do {
                let periods = try await api.shoppingPeriods(from: day, to: day)
                if let period = periods.first { next.shopping = try await api.shoppingList(id: period.id) }
            } catch let error as MealAPIError { note(error) }
            next.dynamic = await dynamicState(api: api, base: next)
            next.workouts = (try? await health.recentWorkouts(days: 7)) ?? next.workouts
            next.sleep = (try? await health.lastNightSleep(timeZone: .current, now: Date())) ?? next.sleep
            snapshot = next
            try await store?.saveSnapshot(next)
        } catch {
            errorText = String(describing: error)
        }
        pendingCount = await store?.pending().count ?? 0
    }

    private func note(_ error: MealAPIError) {
        switch error {
        case .notDeployed, .notSignedIn: notice = [notice, error.description].compactMap { $0 }.joined(separator: " ")
        default: errorText = error.description
        }
    }

    /// Server result first. Without the route, a local preview that can only hold (it cannot know
    /// eligibility), so nothing unreviewed changes a number.
    private func dynamicState(api: MealAPIClient, base: AccountSnapshot) async -> LiquidDynamicState? {
        if let server = try? await api.dynamicNutrition(on: selectedDay) { return server }
        let baseline = base.targets.map { $0.macros(for: $0.dayType(on: selectedDay)) }
        let input = LiquidDynamicInput(
            date: selectedDay, baseline: baseline, baselineRevision: base.targets?.revision?.revision,
            floors: base.targets?.revision?.floors, eligibility: .unknown, activeEnergyKcal: nil,
            expectedActiveKcal: nil, dayFraction: 1, workouts: base.workouts, priorWeekAddedKcal: 0,
            coverage: .init(activityDays: 0, sleepNights: base.sleep == nil ? 0 : 1, baselineDays: 0), sleep: base.sleep)
        return LiquidDynamicCalculator.evaluate(input)
    }

    // MARK: Actions

    public func logWater(_ ml: Double) async {
        guard ml > 0, ml.isFinite else { return }
        if var day = snapshot.day, day.date == selectedDay {
            day.waterMl += ml
            snapshot.day = day
        }
        try? await health.write(NutritionEntry(date: Date(), waterMl: ml))
        await enqueue(.water, ["ml": .number(ml), "date": .string(selectedDay.description)])
    }

    public func addShoppingItem(name: String, grams: Double?) async {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...160).contains(trimmed.count), let period = snapshot.shopping else {
            errorText = snapshot.shopping == nil ? "No shopping list for this day yet." : "Names are 1-160 characters."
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

    public func logWorkout(modality: WorkoutModality, minutes: Int, kcal: Double?, start: Date? = nil) async {
        guard minutes > 0 else { return }
        let begin = start ?? Date().addingTimeInterval(-Double(minutes) * 60)
        let record = WorkoutRecord(id: "manual-\(UUID().uuidString.lowercased())", modality: modality, start: begin,
                                   end: begin.addingTimeInterval(Double(minutes) * 60), activeKcal: kcal, distanceM: nil,
                                   source: "manual")
        snapshot.workouts.insert(record, at: 0)
        if let payload = try? JSONValue.from(record, encoder: ISOInstant.encoder()) { await enqueue(.workout, payload) }
    }

    /// Runs one Health sync at a time: two overlapping runs would read the same anchors and send
    /// the same readings twice.
    @discardableResult
    public func syncHealth() async -> HealthSyncReport? {
        while let running = healthSyncInFlight { _ = await running.value }
        let task = Task { () -> HealthSyncReport? in
            let report = await self.runHealthSync()
            self.healthSyncInFlight = nil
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

    private func runHealthSync() async -> HealthSyncReport? {
        guard health.isAvailable else {
            healthStatus = HealthBridgeError.unavailable.description
            return nil
        }
        guard let store else { healthStatus = "Set the account first."; return nil }
        do {
            let api = try client()
            let mode = ingestMode
            let coordinator = HealthSyncCoordinator(provider: health, store: store) { payload in
                _ = try await api.ingest(payload, mode: mode)
            }
            let report = try await coordinator.sync()
            settings.lastHealthSync = Date()
            try? SettingsFile.save(settings, root: root)
            healthStatus = report.uploaded
                ? "Sent \(report.samples) readings, \(report.workouts) workouts." : "Apple Health is up to date."
            return report
        } catch {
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
        coachLines.append(CoachLine(id: UUID().uuidString, role: "user", text: trimmed))
        coachRunning = true
        defer { coachRunning = false }
        do {
            let api = try client()
            let messages = coachLines.map { RunAgentInput.Message(id: $0.id, role: $0.role, content: $0.text) }
            let stream = try await api.runAgent(RunAgentInput(threadId: coachThreadId, messages: messages))
            for try await event in stream {
                switch event {
                case .textMessageStart(let id, _):
                    coachLines.append(CoachLine(id: id, role: "assistant", text: ""))
                case .textMessageContent(let id, let delta):
                    if let index = coachLines.lastIndex(where: { $0.id == id }) { coachLines[index].text += delta }
                    else { coachLines.append(CoachLine(id: id, role: "assistant", text: delta)) }
                case .runError(let message, _):
                    errorText = "Coach: \(message)"
                default:
                    break
                }
            }
        } catch {
            errorText = "Coach: \(error)"
        }
    }

    public func newCoachThread() {
        coachThreadId = UUID().uuidString.lowercased()
        coachLines = []
    }

    // MARK: Settings and secrets

    public func saveServer(url: String, accountId: String) {
        var next = settings
        next.serverURL = url.trimmingCharacters(in: .whitespacesAndNewlines)
        next.accountId = accountId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard next.validatedServerURL != nil else {
            errorText = "Use an https address (http only for localhost)."
            return
        }
        settings = next
        do { try SettingsFile.save(settings, root: root); notice = "Saved." } catch { errorText = String(describing: error) }
    }

    public func setIngestMode(_ mode: HealthIngestMode) {
        settings.ingestMode = mode.rawValue
        try? SettingsFile.save(settings, root: root)
    }

    /// Stores a credential in the Keychain. The value is never shown again or logged.
    public func saveSecret(_ value: String, kind: SecretKind) {
        guard let accountId else { errorText = "Set the account first."; return }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            if trimmed.isEmpty { try secrets.delete(kind, account: accountId) }
            else { try secrets.write(trimmed, kind: kind, account: accountId) }
            notice = trimmed.isEmpty ? "\(kind.title) removed." : "\(kind.title) saved."
        } catch {
            errorText = String(describing: error)
        }
    }

    @discardableResult
    public func clearQueue() async -> Int {
        let count = (try? await store?.clearQueue()) ?? 0
        pendingCount = 0
        return count
    }

    public func dismissMessages() {
        notice = nil
        errorText = nil
    }

    // MARK: Queue

    private func enqueue(_ kind: PendingMutation.Kind, _ payload: JSONValue) async {
        guard let store else { errorText = "Set the account first."; return }
        do {
            pendingCount = try await store.enqueue(PendingMutation(kind: kind, payload: payload))
            try await store.saveSnapshot(snapshot)
        } catch {
            errorText = String(describing: error)
        }
        if let api = try? client() { await drainQueue(api) }
    }

    private func drainQueue(_ api: MealAPIClient) async {
        guard let store else { return }
        let report = try? await store.drain { mutation in await Self.send(mutation, api: api) }
        pendingCount = await store.pending().count
        if let dropped = report?.dropped, !dropped.isEmpty {
            errorText = "The server refused: " + dropped.joined(separator: "; ")
        }
    }

    nonisolated static func send(_ mutation: PendingMutation, api: MealAPIClient) async -> DrainOutcome {
        let p = mutation.payload
        do {
            switch mutation.kind {
            case .water:
                guard let ml = p["ml"]?.doubleValue, let day = p["date"]?.stringValue.flatMap(CalendarDay.init) else {
                    return .drop("bad water entry")
                }
                try await api.logWater(ml: ml, on: day)
            case .workout:
                try await api.logWorkout(try p.decode(WorkoutRecord.self, decoder: ISOInstant.decoder()))
            case .sleep:
                try await api.logSleep(try p.decode(SleepSummary.self, decoder: ISOInstant.decoder()))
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
        } catch {
            return .retry(String(describing: error))
        }
    }
}
