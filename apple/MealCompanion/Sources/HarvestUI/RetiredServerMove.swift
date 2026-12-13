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
            for kind in SecretKind.allCases {
                guard let value = try secrets.read(kind, baseURL: old, account: account), !value.isEmpty else { continue }
                try secrets.write(value, kind: kind, baseURL: new, account: account)
            }
        } catch {
            // A locked Keychain (a background launch before the first unlock): stay, try at the next launch.
            return settings
        }

        // A rename, so it happens in full or not at all. A folder already at the new address stays.
        let from = LocalStore(account: account, serverURL: old, root: root).folder
        let to = LocalStore(account: account, serverURL: new, root: root).folder
        if !FileManager.default.fileExists(atPath: to.path) {
            try? FileManager.default.moveItem(at: from, to: to)
        }

        // The old credentials go only after the new address is saved, so a failed save can run again.
        guard (try? SettingsFile.save(moved, root: root)) != nil else { return moved }
        for kind in SecretKind.allCases { try? secrets.delete(kind, baseURL: old, account: account) }
        return moved
    }
}
