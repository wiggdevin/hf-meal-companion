import Foundation
import Synchronization
import MealCore
#if canImport(Security)
import Security
#endif
public enum SecretKind: String, Sendable, Hashable, CaseIterable, Codable {
    case session, healthIngest = "health_ingest", mcp
    public var title: String {
        switch self { case .session: "sign-in session"; case .healthIngest: "Health sync token"; case .mcp: "MCP token" }
    }
    public var service: String { "app.mealcompanion.\(rawValue)" }
}
public protocol SecretStore: Sendable {
    func read(_ kind: SecretKind, account: String) throws -> String?
    func write(_ value: String, kind: SecretKind, account: String) throws
    func delete(_ kind: SecretKind, account: String) throws }
extension SecretStore {
    public func has(_ kind: SecretKind, account: String) -> Bool { ((try? read(kind, account: account)) ?? nil)?.isEmpty == false }
    public static func scopedAccount(baseURL: URL, account: String) -> String {
        ServerOrigin.credentialAccount(baseURL: baseURL, accountId: account)
    }
    public func read(_ k: SecretKind, baseURL: URL, account: String) throws -> String? {
        try read(k, account: Self.scopedAccount(baseURL: baseURL, account: account))
    }
    public func write(_ v: String, kind: SecretKind, baseURL: URL, account: String) throws {
        try write(v, kind: kind, account: Self.scopedAccount(baseURL: baseURL, account: account))
    }
    public func delete(_ k: SecretKind, baseURL: URL, account: String) throws {
        try delete(k, account: Self.scopedAccount(baseURL: baseURL, account: account))
    }
    public func has(_ k: SecretKind, baseURL: URL, account: String) -> Bool {
        has(k, account: Self.scopedAccount(baseURL: baseURL, account: account))
    }
}
public struct SecretStoreError: Error, Sendable, Hashable, CustomStringConvertible {
    public var status: Int32
    public var description: String { "Couldn't access saved credentials on this device. Unlock your device and try again." }
}
public final class InMemorySecretStore: SecretStore {
    private let values = Mutex<[String: String]>([:])
    public init(_ initial: [SecretKind: String] = [:], account: String = "test", baseURL: URL? = nil) {
        let acct = baseURL.map { ServerOrigin.credentialAccount(baseURL: $0, accountId: account) } ?? account
        values.withLock { d in for (k, v) in initial { d[Self.key(k, acct)] = v } }
    }
    private static func key(_ k: SecretKind, _ a: String) -> String { "\(k.rawValue)|\(a)" }
    public func read(_ k: SecretKind, account: String) throws -> String? { values.withLock { $0[Self.key(k, account)] } }
    public func write(_ v: String, kind: SecretKind, account: String) throws { values.withLock { $0[Self.key(kind, account)] = v } }
    public func delete(_ k: SecretKind, account: String) throws { _ = values.withLock { $0.removeValue(forKey: Self.key(k, account)) } }
}
#if canImport(Security)
public struct KeychainStore: SecretStore {
    public init() {}
    private func query(_ k: SecretKind, _ a: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: k.service,
         kSecAttrAccount as String: a, kSecAttrSynchronizable as String: kCFBooleanFalse as Any] }
    public func read(_ k: SecretKind, account: String) throws -> String? {
        var q = query(k, account); q[kSecReturnData as String] = true; q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?; let status = SecItemCopyMatching(q as CFDictionary, &out)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = out as? Data else { throw SecretStoreError(status: status) }
        return String(decoding: data, as: UTF8.self)
    }
    public func write(_ v: String, kind: SecretKind, account: String) throws {
        let data = Data(v.utf8), q = query(kind, account)
        var status = SecItemUpdate(q as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status == errSecItemNotFound {
            var add = q; add[kSecValueData as String] = data
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            status = SecItemAdd(add as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw SecretStoreError(status: status) }
    }
    public func delete(_ k: SecretKind, account: String) throws {
        let status = SecItemDelete(query(k, account) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw SecretStoreError(status: status) }
    }
}
#endif
