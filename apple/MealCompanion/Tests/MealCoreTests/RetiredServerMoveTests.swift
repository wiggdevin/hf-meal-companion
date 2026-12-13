import Foundation
import Testing
@testable import HarvestUI
import HealthKitBridge
import MealAPI
import MealCore
import MealPersistence

@MainActor
struct RetiredServerMoveTests {
    private let account = "acct-1"
    private let old = URL(string: MealServerDefaults.retiredServerURLs.first!)!
    private let new = URL(string: MealServerDefaults.defaultServerURL)!

    private func makeRoot() -> URL {
        URL.temporaryDirectory.appending(path: "retired-\(UUID().uuidString)", directoryHint: .isDirectory)
    }

    private func model(_ root: URL, _ secrets: any SecretStore) -> CompanionModel {
        CompanionModel(root: root, secrets: secrets, health: UnavailableHealthProvider())
    }

    @Test("A phone on the retired address opens the default server, still signed in, with its sync position")
    func movesEverything() throws {
        let root = makeRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let synced = Date(timeIntervalSince1970: 1_797_000_000)
        try SettingsFile.save(AppSettings(serverURL: old.absoluteString, accountId: account, lastHealthSync: synced), root: root)
        let secrets = InMemorySecretStore([.session: "sess", .healthIngest: "health", .mcp: "mcp"], account: account, baseURL: old)
        let from = LocalStore(account: account, serverURL: old, root: root).folder
        try FileManager.default.createDirectory(at: from, withIntermediateDirectories: true)
        try Data("anchor".utf8).write(to: from.appending(path: "anchors.json"))

        let model = model(root, secrets)

        #expect(model.effectiveServerURL == MealServerDefaults.defaultServerURL)
        #expect(model.isSignedIn)
        #expect(model.settings.lastHealthSync == synced)
        #expect(try secrets.read(.healthIngest, baseURL: new, account: account) == "health")
        #expect(try secrets.read(.mcp, baseURL: new, account: account) == "mcp")
        #expect(try secrets.read(.session, baseURL: old, account: account) == nil)
        let to = LocalStore(account: account, serverURL: new, root: root).folder
        #expect(try Data(contentsOf: to.appending(path: "anchors.json")) == Data("anchor".utf8))
        #expect(SettingsFile.load(root: root).serverURL == MealServerDefaults.defaultServerURL)
    }

    @Test("A server the person chose never moves and its credentials stay")
    func otherServerStays() throws {
        let root = makeRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        let own = URL(string: "https://app.example.com")!
        try SettingsFile.save(AppSettings(serverURL: own.absoluteString, accountId: account), root: root)
        let secrets = InMemorySecretStore([.session: "sess"], account: account, baseURL: own)

        let model = model(root, secrets)

        #expect(model.effectiveServerURL == own.absoluteString)
        #expect(model.isSignedIn)
        #expect(try secrets.read(.session, baseURL: new, account: account) == nil)
    }

    @Test("A locked Keychain leaves the phone as it was, and the next launch moves it")
    func lockedKeychain() throws {
        let root = makeRoot()
        defer { try? FileManager.default.removeItem(at: root) }
        try SettingsFile.save(AppSettings(serverURL: old.absoluteString, accountId: account), root: root)

        #expect(model(root, LockedSecretStore()).effectiveServerURL == old.absoluteString)
        #expect(SettingsFile.load(root: root).serverURL == old.absoluteString)

        let secrets = InMemorySecretStore([.session: "sess"], account: account, baseURL: old)
        #expect(model(root, secrets).isSignedIn)
        #expect(SettingsFile.load(root: root).serverURL == MealServerDefaults.defaultServerURL)
    }
}

private struct LockedSecretStore: SecretStore {
    struct Locked: Error {}
    func read(_ kind: SecretKind, account: String) throws -> String? { throw Locked() }
    func write(_ value: String, kind: SecretKind, account: String) throws { throw Locked() }
    func delete(_ kind: SecretKind, account: String) throws { throw Locked() }
}
