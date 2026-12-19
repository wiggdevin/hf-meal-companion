import Foundation
import MealCore
public enum StoreLocation {
    public static let appFolder = "MealCompanion"
    public static func root(environment env: [String: String] = ProcessInfo.processInfo.environment) -> URL {
        env["APP_STORE"].flatMap { $0.isEmpty ? nil : URL(fileURLWithPath: ($0 as NSString).expandingTildeInPath, isDirectory: true) }
            ?? URL.applicationSupportDirectory.appending(path: appFolder, directoryHint: .isDirectory)
    }
    public static func isTestStore(environment env: [String: String] = ProcessInfo.processInfo.environment) -> Bool {
        env["APP_STORE"].map { !$0.isEmpty } ?? false }
    public static func folderName(for account: String, serverURL: URL? = nil) -> String {
        ServerOrigin.storageFolderKey(baseURL: serverURL, accountId: account)
    }
}
public struct AccountSnapshot: Sendable, Hashable, Codable {
    public var targets: TargetsResponse?, needsProfile: Bool, today: ServerTodayDTO?, day: DayPlan?
    public var shopping: ShoppingList?, dynamic: LiquidDynamicState?, workouts: [WorkoutRecord], sleep: SleepSummary?, savedAt: Date?
    public init(targets: TargetsResponse? = nil, needsProfile: Bool = false, today: ServerTodayDTO? = nil,
                day: DayPlan? = nil, shopping: ShoppingList? = nil, dynamic: LiquidDynamicState? = nil,
                workouts: [WorkoutRecord] = [], sleep: SleepSummary? = nil, savedAt: Date? = nil) {
        self.targets = targets; self.needsProfile = needsProfile; self.today = today; self.day = day
        self.shopping = shopping; self.dynamic = dynamic; self.workouts = workouts; self.sleep = sleep; self.savedAt = savedAt }
    public static let empty = AccountSnapshot()
}
public struct PendingMutation: Sendable, Hashable, Codable, Identifiable {
    public enum Kind: String, Sendable, Codable, CaseIterable {
        case water, workout, sleep, shoppingAdd = "shopping_add", shoppingCheck = "shopping_check" }
    public var id: String, kind: Kind, createdAt: Date, attempts: Int, lastError: String?
    public var lastHTTPStatus: Int?, hasConflict: Bool, conflictDetail: String?, payload: JSONValue
    public var isConflict: Bool { hasConflict || lastHTTPStatus == 409 || conflictDetail != nil }
    private enum CodingKeys: String, CodingKey {
        case id, kind, createdAt, attempts, lastError, lastHTTPStatus, hasConflict, conflictDetail, payload }
    public init(id: String = UUID().uuidString.lowercased(), kind: Kind, createdAt: Date = Date(),
                lastHTTPStatus: Int? = nil, hasConflict: Bool? = nil, conflictDetail: String? = nil, payload: JSONValue) {
        self.id = id; self.kind = kind; self.createdAt = createdAt; self.attempts = 0; self.lastError = nil
        self.lastHTTPStatus = lastHTTPStatus; self.conflictDetail = conflictDetail
        self.hasConflict = hasConflict ?? (lastHTTPStatus == 409 || conflictDetail != nil); self.payload = payload }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let status = try c.decodeIfPresent(Int.self, forKey: .lastHTTPStatus)
        let detail = try c.decodeIfPresent(String.self, forKey: .conflictDetail)
        id = try c.decode(String.self, forKey: .id); kind = try c.decode(Kind.self, forKey: .kind)
        createdAt = try c.decode(Date.self, forKey: .createdAt)
        attempts = try c.decodeIfPresent(Int.self, forKey: .attempts) ?? 0
        lastError = try c.decodeIfPresent(String.self, forKey: .lastError)
        lastHTTPStatus = status; conflictDetail = detail
        hasConflict = try c.decodeIfPresent(Bool.self, forKey: .hasConflict) ?? (status == 409 || detail != nil)
        payload = try c.decode(JSONValue.self, forKey: .payload)
    }
}
public enum DrainOutcome: Sendable, Hashable { case sent, retry(String), authRequired(String), conflict(String), drop(String) }
public struct DrainReport: Sendable, Hashable {
    public var sent = 0, retried = 0, dropped: [String] = [], conflicts: [String] = [], authRequired = false, authError: String? }
public actor LocalStore {
    public nonisolated let root: URL, account: String, serverURL: URL?
    private let encoder = ISOInstant.encoder(), decoder = ISOInstant.decoder()
    private var isDraining = false, drainWaiters: [CheckedContinuation<Void, Never>] = []
    public init(account: String, serverURL: URL? = nil, root: URL = StoreLocation.root()) {
        (self.root, self.account, self.serverURL) = (root, account, serverURL)
    }
    public nonisolated var folder: URL {
        root.appending(path: "accounts", directoryHint: .isDirectory)
            .appending(path: StoreLocation.folderName(for: account, serverURL: serverURL), directoryHint: .isDirectory)
    }
    private nonisolated func file(_ name: String) -> URL { folder.appending(path: name) }
    public func snapshot() -> AccountSnapshot { read("snapshot.json", as: AccountSnapshot.self) ?? .empty }
    public func saveSnapshot(_ snapshot: AccountSnapshot) throws { var s = snapshot; s.savedAt = Date(); try write(s, to: "snapshot.json") }
    public func updateSnapshot(_ change: @Sendable (inout AccountSnapshot) -> Void) throws -> AccountSnapshot {
        var c = snapshot(); change(&c); try saveSnapshot(c); return c }
    public func pending() -> [PendingMutation] { read("queue.json", as: [PendingMutation].self) ?? [] }
    public func conflicts() -> [PendingMutation] { pending().filter(\.isConflict) }
    public func resolveConflict(id: String, updatedPayload: JSONValue? = nil) throws {
        var q = pending()
        if let updatedPayload { update(id, in: &q) { $0.payload = updatedPayload; Self.resetConflict(&$0) } }
        else { q.removeAll { $0.id == id } }
        try write(q, to: "queue.json")
    }
    public func clearConflict(id: String) throws {
        var q = pending(); update(id, in: &q, Self.resetConflict); try write(q, to: "queue.json")
    }
    @discardableResult public func enqueue(_ m: PendingMutation) throws -> Int {
        var q = pending(); q.append(m); try write(q, to: "queue.json"); return q.count }
    @discardableResult public func clearQueue() throws -> Int {
        let n = pending().count; try write([PendingMutation](), to: "queue.json"); return n }
    public func drain(includeConflicts: Bool = false,
                      _ send: @Sendable (PendingMutation) async -> DrainOutcome) async throws -> DrainReport {
        while isDraining { await withCheckedContinuation { drainWaiters.append($0) } }
        isDraining = true
        defer { isDraining = false; if !drainWaiters.isEmpty { drainWaiters.removeFirst().resume() } }
        var report = DrainReport()
        for m in pending() where includeConflicts || !m.isConflict {
            let outcome = await send(m); var q = pending()
            switch outcome {
            case .sent: q.removeAll { $0.id == m.id }; report.sent += 1
            case .drop(let r): q.removeAll { $0.id == m.id }; report.dropped.append("\(m.kind.rawValue): \(r)")
            case .authRequired(let r):
                update(m.id, in: &q) { $0.lastHTTPStatus = 401; $0.lastError = r }
                report.authRequired = true; report.authError = r
            case .conflict(let r):
                update(m.id, in: &q) { $0.attempts += 1; $0.lastHTTPStatus = 409; $0.hasConflict = true
                    $0.conflictDetail = r; $0.lastError = r }
                report.conflicts.append("\(m.kind.rawValue): \(r)")
            case .retry(let r):
                update(m.id, in: &q) { $0.attempts += 1; $0.lastError = r }; report.retried += 1 }
            try write(q, to: "queue.json")
            if case .retry = outcome { break }; if case .authRequired = outcome { break }
        }
        return report }
    public func anchor(for key: String, mode: HealthIngestMode = .v2) -> Data? { anchors()["\(mode.rawValue):\(key)"] }
    public func setAnchor(_ data: Data?, for key: String, mode: HealthIngestMode = .v2) throws {
        var all = anchors(); all["\(mode.rawValue):\(key)"] = data; try write(all, to: "anchors.json")
    }
    public func resetAnchors(mode: HealthIngestMode? = nil) throws {
        guard let mode else { try write([String: Data](), to: "anchors.json"); return }
        try write(anchors().filter { !$0.key.hasPrefix("\(mode.rawValue):") }, to: "anchors.json")
    }
    private func anchors() -> [String: Data] { read("anchors.json", as: [String: Data].self) ?? [:] }
    private static func resetConflict(_ m: inout PendingMutation) {
        m.lastHTTPStatus = nil; m.hasConflict = false; m.conflictDetail = nil; m.lastError = nil }
    private func update(_ id: String, in q: inout [PendingMutation], _ f: (inout PendingMutation) -> Void) {
        if let i = q.firstIndex(where: { $0.id == id }) { f(&q[i]) }
    }
    private func read<T: Decodable>(_ name: String, as type: T.Type) -> T? {
        (try? Data(contentsOf: file(name))).flatMap { try? decoder.decode(T.self, from: $0) }
    }
    private func write<T: Encodable>(_ value: T, to name: String) throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let data = try encoder.encode(value)
        #if os(iOS) || os(watchOS)
        try data.write(to: file(name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try data.write(to: file(name), options: [.atomic])
        #endif
    }
}
public struct AppSettings: Sendable, Hashable, Codable {
    public var serverURL: String?, accountId: String?, ingestMode: String, lastHealthSync: Date?
    public init(serverURL: String? = nil, accountId: String? = nil,
                ingestMode: String = HealthIngestMode.v2.rawValue, lastHealthSync: Date? = nil) {
        (self.serverURL, self.accountId, self.ingestMode, self.lastHealthSync) = (serverURL, accountId, ingestMode, lastHealthSync)
    }
    public var validatedServerURL: URL? {
        guard let raw = serverURL?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty,
              let u = URL(string: raw), let s = u.scheme?.lowercased(), let h = u.host?.lowercased(),
              s == "https" || (s == "http" && (h == "localhost" || h == "127.0.0.1")) else { return nil }
        return u }
}
public enum SettingsFile {
    public static func url(root: URL) -> URL { root.appending(path: "settings.json") }
    public static func load(root: URL = StoreLocation.root()) -> AppSettings {
        (try? Data(contentsOf: url(root: root))).flatMap { try? ISOInstant.decoder().decode(AppSettings.self, from: $0) } ?? AppSettings()
    }
    public static func save(_ settings: AppSettings, root: URL = StoreLocation.root()) throws {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try ISOInstant.encoder().encode(settings).write(to: url(root: root), options: [.atomic])
    }
}
