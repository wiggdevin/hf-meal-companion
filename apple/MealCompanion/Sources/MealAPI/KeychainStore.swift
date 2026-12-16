import Foundation
import Synchronization
import MealCore
#if canImport(Security)
import Security
#endif

/// The three credentials stay separate: a leaked ingest token cannot read meals, and an MCP token
/// cannot post health data. None is ever logged, printed or passed in argv.
public enum SecretKind: String, Sendable, Hashable, CaseIterable, Codable {
    /// The signed-in web session (the `Cookie` header value the server's `requireUser` reads).
    case session
    /// A `health_sources` token for `POST /api/health/ingest`.
    case healthIngest = "health_ingest"
    /// A bearer token for `/api/mcp`.
    case mcp

    public var title: String {
        switch self {
        case .session: "sign-in session"
        case .healthIngest: "Health sync token"
        case .mcp: "MCP token"
        }
    }

    /// One Keychain service per kind.
    public var service: String { "app.mealcompanion.\(rawValue)" }
}

public protocol SecretStore: Sendable {
    func read(_ kind: SecretKind, account: String) throws -> String?
    func write(_ value: String, kind: SecretKind, account: String) throws
    func delete(_ kind: SecretKind, account: String) throws
}

extension SecretStore {
    public func has(_ kind: SecretKind, account: String) -> Bool {
        ((try? read(kind, account: account)) ?? nil)?.isEmpty == false
    }

    /// Namespaces the Keychain account key by normalized server origin + account id so changing
    /// server URLs never reuses credentials from another deployment.
    public static func scopedAccount(baseURL: URL, account: String) -> String {
        ServerOrigin.credentialAccount(baseURL: baseURL, accountId: account)
    }

    public func read(_ kind: SecretKind, baseURL: URL, account: String) throws -> String? {
        try read(kind, account: Self.scopedAccount(baseURL: baseURL, account: account))
    }

    public func write(_ value: String, kind: SecretKind, baseURL: URL, account: String) throws {
        try write(value, kind: kind, account: Self.scopedAccount(baseURL: baseURL, account: account))
    }

    public func delete(_ kind: SecretKind, baseURL: URL, account: String) throws {
        try delete(kind, account: Self.scopedAccount(baseURL: baseURL, account: account))
    }

    public func has(_ kind: SecretKind, baseURL: URL, account: String) -> Bool {
        has(kind, account: Self.scopedAccount(baseURL: baseURL, account: account))
    }
}

public struct SecretStoreError: Error, Sendable, Hashable, CustomStringConvertible {
    public var status: Int32
    public var description: String {
        "Couldn't access saved credentials on this device. Unlock your device and try again."
    }
}

/// In-memory secrets for tests, `--selftest` and `APP_STORE` runs (never touches the Keychain).
public final class InMemorySecretStore: SecretStore {
    private let values = Mutex<[String: String]>([:])

    public init(_ initial: [SecretKind: String] = [:], account: String = "test", baseURL: URL? = nil) {
        let keyAccount = baseURL.map { ServerOrigin.credentialAccount(baseURL: $0, accountId: account) } ?? account
        values.withLock { dict in
            for (kind, value) in initial { dict[Self.key(kind, keyAccount)] = value }
        }
    }

    private static func key(_ kind: SecretKind, _ account: String) -> String { "\(kind.rawValue)|\(account)" }

    public func read(_ kind: SecretKind, account: String) throws -> String? {
        values.withLock { $0[Self.key(kind, account)] }
    }

    public func write(_ value: String, kind: SecretKind, account: String) throws {
        values.withLock { $0[Self.key(kind, account)] = value }
    }

    public func delete(_ kind: SecretKind, account: String) throws {
        _ = values.withLock { $0.removeValue(forKey: Self.key(kind, account)) }
    }
}

#if canImport(Security)
/// Generic-password Keychain items, one service per `SecretKind`, keyed by account id.
/// Readable only after first unlock, never synced to iCloud.
public struct KeychainStore: SecretStore {
    public init() {}

    private func query(_ kind: SecretKind, _ account: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: kind.service,
         kSecAttrAccount as String: account,
         kSecAttrSynchronizable as String: kCFBooleanFalse as Any]
    }

    public func read(_ kind: SecretKind, account: String) throws -> String? {
        var q = query(kind, account)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = out as? Data else { throw SecretStoreError(status: status) }
        return String(decoding: data, as: UTF8.self)
    }

    public func write(_ value: String, kind: SecretKind, account: String) throws {
        let data = Data(value.utf8)
        let update: [String: Any] = [kSecValueData as String: data]
        var status = SecItemUpdate(query(kind, account) as CFDictionary, update as CFDictionary)
        if status == errSecItemNotFound {
            var add = query(kind, account)
            add[kSecValueData as String] = data
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            status = SecItemAdd(add as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw SecretStoreError(status: status) }
    }

    public func delete(_ kind: SecretKind, account: String) throws {
        let status = SecItemDelete(query(kind, account) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw SecretStoreError(status: status) }
    }
}
#endif
