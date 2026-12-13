import Foundation
import MealCore

// Account-scoped local storage: the last server snapshot (a display cache, never an authority),
// the offline mutation queue and the HealthKit anchors.
//
//   <root>/accounts/<account>/snapshot.json
//   <root>/accounts/<account>/queue.json
//   <root>/accounts/<account>/anchors.json
//
// <root> is `APP_STORE` when set (tests, `--selftest`, agent test runs), else
// ~/Library/Application Support/MealCompanion. Every write is atomic.

public enum StoreLocation {
    public static let appFolder = "MealCompanion"

    /// `APP_STORE` wins, so a test run can never touch the real store.
    public static func root(environment: [String: String] = ProcessInfo.processInfo.environment) -> URL {
        if let store = environment["APP_STORE"], !store.isEmpty {
            return URL(fileURLWithPath: (store as NSString).expandingTildeInPath, isDirectory: true)
        }
        return URL.applicationSupportDirectory.appending(path: appFolder, directoryHint: .isDirectory)
    }

    public static func isTestStore(environment: [String: String] = ProcessInfo.processInfo.environment) -> Bool {
        environment["APP_STORE"].map { !$0.isEmpty } ?? false
    }

    /// A folder-safe account key namespaced by normalized server origin + account id so switching
    /// server URLs never shares cached snapshots, queues, or anchors across deployments.
    public static func folderName(for account: String, serverURL: URL? = nil) -> String {
        ServerOrigin.storageFolderKey(baseURL: serverURL, accountId: account)
    }
}

/// The last data the server sent, shown offline. Targets here are a display cache of the server
/// revision; nothing is derived from them.
public struct AccountSnapshot: Sendable, Hashable, Codable {
    public var targets: TargetsResponse?
    public var needsProfile: Bool
    public var today: ServerTodayDTO?
    public var day: DayPlan?
    public var shopping: ShoppingList?
    public var dynamic: LiquidDynamicState?
    public var workouts: [WorkoutRecord]
    public var sleep: SleepSummary?
    public var savedAt: Date?

    public init(targets: TargetsResponse? = nil, needsProfile: Bool = false, today: ServerTodayDTO? = nil,
                day: DayPlan? = nil, shopping: ShoppingList? = nil, dynamic: LiquidDynamicState? = nil,
                workouts: [WorkoutRecord] = [], sleep: SleepSummary? = nil, savedAt: Date? = nil) {
        self.targets = targets
        self.needsProfile = needsProfile
        self.today = today
        self.day = day
        self.shopping = shopping
        self.dynamic = dynamic
        self.workouts = workouts
        self.sleep = sleep
        self.savedAt = savedAt
    }

    public static let empty = AccountSnapshot()
}

/// One change made offline, replayed in order when the server answers.
public struct PendingMutation: Sendable, Hashable, Codable, Identifiable {
    public enum Kind: String, Sendable, Codable, CaseIterable {
        case water
        case workout
        case sleep
        case shoppingAdd = "shopping_add"
        case shoppingCheck = "shopping_check"
    }

    public var id: String
    public var kind: Kind
    public var createdAt: Date
    public var attempts: Int
    public var lastError: String?
    public var lastHTTPStatus: Int?
    public var hasConflict: Bool
    public var conflictDetail: String?
    public var payload: JSONValue

    public var isConflict: Bool {
        hasConflict || lastHTTPStatus == 409 || conflictDetail != nil
    }

    private enum CodingKeys: String, CodingKey {
        case id, kind, createdAt, attempts, lastError, lastHTTPStatus, hasConflict, conflictDetail, payload
    }

    public init(id: String = UUID().uuidString.lowercased(), kind: Kind, createdAt: Date = Date(),
                lastHTTPStatus: Int? = nil, hasConflict: Bool? = nil, conflictDetail: String? = nil, payload: JSONValue) {
        self.id = id
        self.kind = kind
        self.createdAt = createdAt
        self.attempts = 0
        self.lastError = nil
        self.lastHTTPStatus = lastHTTPStatus
        self.conflictDetail = conflictDetail
        self.hasConflict = hasConflict ?? (lastHTTPStatus == 409 || conflictDetail != nil)
        self.payload = payload
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.decode(Kind.self, forKey: .kind)
        createdAt = try c.decode(Date.self, forKey: .createdAt)
        attempts = try c.decodeIfPresent(Int.self, forKey: .attempts) ?? 0
        lastError = try c.decodeIfPresent(String.self, forKey: .lastError)
        lastHTTPStatus = try c.decodeIfPresent(Int.self, forKey: .lastHTTPStatus)
        conflictDetail = try c.decodeIfPresent(String.self, forKey: .conflictDetail)
        hasConflict = try c.decodeIfPresent(Bool.self, forKey: .hasConflict)
            ?? (lastHTTPStatus == 409 || conflictDetail != nil)
        payload = try c.decode(JSONValue.self, forKey: .payload)
    }
}

public enum DrainOutcome: Sendable, Hashable {
    case sent
    /// Keep it and try again later (offline, 5xx, 429).
    case retry(String)
    /// Session expired (HTTP 401): keep all items in order and pause until user signs in again.
    case authRequired(String)
    /// Server conflict (HTTP 409): keep item with conflict metadata for user reconciliation/refresh.
    case conflict(String)
    /// The server refused it for good (a non-recoverable 4xx); drop it so it cannot block the queue.
    case drop(String)
}

public struct DrainReport: Sendable, Hashable {
    public var sent = 0
    public var retried = 0
    public var dropped: [String] = []
    public var conflicts: [String] = []
    public var authRequired = false
    public var authError: String?
}

public actor LocalStore {
    public nonisolated let root: URL
    public nonisolated let account: String
    public nonisolated let serverURL: URL?
    private let encoder: JSONEncoder
    private let decoder: JSONDecoder
    private var isDraining = false
    private var drainWaiters: [CheckedContinuation<Void, Never>] = []

    public init(account: String, serverURL: URL? = nil, root: URL = StoreLocation.root()) {
        self.root = root
        self.account = account
        self.serverURL = serverURL
        self.encoder = ISOInstant.encoder()
        self.decoder = ISOInstant.decoder()
    }

    public nonisolated var folder: URL {
        root.appending(path: "accounts", directoryHint: .isDirectory)
            .appending(path: StoreLocation.folderName(for: account, serverURL: serverURL), directoryHint: .isDirectory)
    }

    private nonisolated func file(_ name: String) -> URL { folder.appending(path: name) }

    // MARK: Snapshot

    public func snapshot() -> AccountSnapshot { read("snapshot.json", as: AccountSnapshot.self) ?? .empty }

    public func saveSnapshot(_ snapshot: AccountSnapshot) throws {
        var stamped = snapshot
        stamped.savedAt = Date()
        try write(stamped, to: "snapshot.json")
    }

    public func updateSnapshot(_ change: @Sendable (inout AccountSnapshot) -> Void) throws -> AccountSnapshot {
        var current = snapshot()
        change(&current)
        try saveSnapshot(current)
        return current
    }

    // MARK: Offline queue

    public func pending() -> [PendingMutation] { read("queue.json", as: [PendingMutation].self) ?? [] }

    public func conflicts() -> [PendingMutation] { pending().filter(\.isConflict) }

    public func resolveConflict(id: String, updatedPayload: JSONValue? = nil) throws {
        var queue = pending()
        if let updatedPayload {
            if let index = queue.firstIndex(where: { $0.id == id }) {
                queue[index].payload = updatedPayload
                queue[index].lastHTTPStatus = nil
                queue[index].hasConflict = false
                queue[index].conflictDetail = nil
                queue[index].lastError = nil
            }
        } else {
            queue.removeAll { $0.id == id }
        }
        try write(queue, to: "queue.json")
    }

    public func clearConflict(id: String) throws {
        var queue = pending()
        if let index = queue.firstIndex(where: { $0.id == id }) {
            queue[index].lastHTTPStatus = nil
            queue[index].hasConflict = false
            queue[index].conflictDetail = nil
            queue[index].lastError = nil
        }
        try write(queue, to: "queue.json")
    }

    @discardableResult
    public func enqueue(_ mutation: PendingMutation) throws -> Int {
        var queue = pending()
        queue.append(mutation)
        try write(queue, to: "queue.json")
        return queue.count
    }

    @discardableResult
    public func clearQueue() throws -> Int {
        let count = pending().count
        try write([PendingMutation](), to: "queue.json")
        return count
    }

    /// Sends each non-conflicted queued change in order. Unresolved 409 conflicts are skipped so they
    /// remain safely stored for manual review; a retry or 401 stops the drain so later changes keep order.
    public func drain(
        includeConflicts: Bool = false,
        _ send: @Sendable (PendingMutation) async -> DrainOutcome
    ) async throws -> DrainReport {
        while isDraining {
            await withCheckedContinuation { continuation in
                drainWaiters.append(continuation)
            }
        }
        isDraining = true
        defer {
            isDraining = false
            if !drainWaiters.isEmpty {
                let next = drainWaiters.removeFirst()
                next.resume()
            }
        }

        var report = DrainReport()
        for mutation in pending() {
            if !includeConflicts && mutation.isConflict {
                continue
            }
            let outcome = await send(mutation)
            var queue = pending()
            switch outcome {
            case .sent:
                queue.removeAll { $0.id == mutation.id }
                report.sent += 1
            case .drop(let reason):
                queue.removeAll { $0.id == mutation.id }
                report.dropped.append("\(mutation.kind.rawValue): \(reason)")
            case .authRequired(let reason):
                if let index = queue.firstIndex(where: { $0.id == mutation.id }) {
                    queue[index].lastHTTPStatus = 401
                    queue[index].lastError = reason
                }
                report.authRequired = true
                report.authError = reason
            case .conflict(let reason):
                if let index = queue.firstIndex(where: { $0.id == mutation.id }) {
                    queue[index].attempts += 1
                    queue[index].lastHTTPStatus = 409
                    queue[index].hasConflict = true
                    queue[index].conflictDetail = reason
                    queue[index].lastError = reason
                }
                report.conflicts.append("\(mutation.kind.rawValue): \(reason)")
            case .retry(let reason):
                if let index = queue.firstIndex(where: { $0.id == mutation.id }) {
                    queue[index].attempts += 1
                    queue[index].lastError = reason
                }
                report.retried += 1
            }
            try write(queue, to: "queue.json")
            if case .retry = outcome { break }
            if case .authRequired = outcome { break }
        }
        return report
    }

    // MARK: HealthKit anchors (opaque archived `HKQueryAnchor` data, namespaced by upload mode + type)

    private static func anchorKey(_ key: String, mode: HealthIngestMode) -> String {
        "\(mode.rawValue):\(key)"
    }

    public func anchor(for key: String, mode: HealthIngestMode = .v2) -> Data? {
        anchors()[Self.anchorKey(key, mode: mode)]
    }

    public func setAnchor(_ data: Data?, for key: String, mode: HealthIngestMode = .v2) throws {
        var all = anchors()
        all[Self.anchorKey(key, mode: mode)] = data
        try write(all, to: "anchors.json")
    }

    public func resetAnchors(mode: HealthIngestMode? = nil) throws {
        guard let mode else {
            try write([String: Data](), to: "anchors.json")
            return
        }
        let prefix = "\(mode.rawValue):"
        var all = anchors()
        all = all.filter { !$0.key.hasPrefix(prefix) }
        try write(all, to: "anchors.json")
    }

    private func anchors() -> [String: Data] { read("anchors.json", as: [String: Data].self) ?? [:] }

    // MARK: Files

    private func read<T: Decodable>(_ name: String, as type: T.Type) -> T? {
        guard let data = try? Data(contentsOf: file(name)) else { return nil }
        return try? decoder.decode(T.self, from: data)
    }

    private func write<T: Encodable>(_ value: T, to name: String) throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        let data = try encoder.encode(value)
        #if os(iOS) || os(watchOS)
        try data.write(to: file(name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try data.write(to: file(name), options: [.atomic])
        #endif
    }
}

// MARK: - Device settings (not secrets: tokens live in the Keychain)

public struct AppSettings: Sendable, Hashable, Codable {
    /// No default server: a fresh install points at nobody's deployment.
    public var serverURL: String?
    public var accountId: String?
    public var ingestMode: String
    public var lastHealthSync: Date?

    public init(serverURL: String? = nil, accountId: String? = nil,
                ingestMode: String = HealthIngestMode.v2.rawValue, lastHealthSync: Date? = nil) {
        self.serverURL = serverURL
        self.accountId = accountId
        self.ingestMode = ingestMode
        self.lastHealthSync = lastHealthSync
    }

    /// A usable https (or localhost http) base URL.
    public var validatedServerURL: URL? {
        guard let raw = serverURL?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty,
              let url = URL(string: raw), let scheme = url.scheme?.lowercased(), let host = url.host?.lowercased() else { return nil }
        if scheme == "https" { return url }
        if scheme == "http", host == "localhost" || host == "127.0.0.1" { return url }
        return nil
    }
}

public enum SettingsFile {
    public static func url(root: URL) -> URL { root.appending(path: "settings.json") }

    public static func load(root: URL = StoreLocation.root()) -> AppSettings {
        guard let data = try? Data(contentsOf: url(root: root)),
              let settings = try? ISOInstant.decoder().decode(AppSettings.self, from: data) else { return AppSettings() }
        return settings
    }

    public static func save(_ settings: AppSettings, root: URL = StoreLocation.root()) throws {
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try ISOInstant.encoder().encode(settings).write(to: url(root: root), options: [.atomic])
    }
}
