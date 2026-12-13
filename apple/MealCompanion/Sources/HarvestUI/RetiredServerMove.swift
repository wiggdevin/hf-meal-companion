import Foundation
import MealAPI
import MealCore
import MealPersistence

/// Moves a phone that saved a retired server address to the default server, once, at launch.
///
/// The sign-in session, the tokens, the offline queue and the HealthKit anchors are all stored per
/// server. Without this move a new address would sign the person out, ask for a second Apple Health
/// source and send every sample again. Only the addresses in `retiredServerURLs` move: they used the
/// default server's own database. Any other saved server is the person's choice and stays.
enum RetiredServerMove {
    static func run(_ settings: AppSettings, secrets: any SecretStore, root: URL) -> AppSettings {
        guard let old = settings.validatedServerURL,
              MealServerDefaults.retiredServerURLs.contains(ServerOrigin.normalize(old)),
              let new = URL(string: MealServerDefaults.defaultServerURL) else { return settings }
        var moved = settings
        moved.serverURL = MealServerDefaults.defaultServerURL

        guard let account = settings.accountId, !account.isEmpty else {
            try? SettingsFile.save(moved, root: root)
            return moved
        }
        do {
            // Every read comes first. A locked Keychain (a background launch before the first unlock)
            // stops here, before anything changed.
            let values = try SecretKind.allCases.compactMap { kind in
                try secrets.read(kind, baseURL: old, account: account).map { (kind, $0) }
            }
            try copyFolder(from: LocalStore(account: account, serverURL: old, root: root).folder,
                           to: LocalStore(account: account, serverURL: new, root: root).folder)
            for (kind, value) in values where !value.isEmpty {
                try secrets.write(value, kind: kind, baseURL: new, account: account)
            }
            try SettingsFile.save(moved, root: root)
        } catch {
            // The old address still has all its own data, so the app goes on there and the next launch
            // starts this over.
            return settings
        }

        // Only now is the new address the saved one. What is left at the old one is not used again.
        for kind in SecretKind.allCases { try? secrets.delete(kind, baseURL: old, account: account) }
        try? FileManager.default.removeItem(at: LocalStore(account: account, serverURL: old, root: root).folder)
        return moved
    }

    /// Copies the folder in use and puts it in place with one rename. A folder already at the new
    /// address is set aside the first time, never merged: a Health token and its anchors belong
    /// together. On a later try that folder is the copy of an earlier try, and is replaced.
    private static func copyFolder(from: URL, to: URL) throws {
        let files = FileManager.default
        guard files.fileExists(atPath: from.path) else { return }
        let staged = to.deletingLastPathComponent().appending(path: to.lastPathComponent + ".moving")
        let aside = to.deletingLastPathComponent().appending(path: to.lastPathComponent + ".before-move")
        if files.fileExists(atPath: staged.path) { try files.removeItem(at: staged) }
        try files.copyItem(at: from, to: staged)
        if files.fileExists(atPath: to.path) {
            if files.fileExists(atPath: aside.path) { try files.removeItem(at: to) }
            else { try files.moveItem(at: to, to: aside) }
        }
        try files.moveItem(at: staged, to: to)
    }
}
