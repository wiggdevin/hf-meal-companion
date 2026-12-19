import Foundation
import MealAPI
import MealCore
import MealPersistence

enum RetiredServerMove {
    static func run(_ settings: AppSettings, secrets: any SecretStore, root: URL) -> AppSettings {
        guard let old = settings.validatedServerURL, MealServerDefaults.retiredServerURLs.contains(ServerOrigin.normalize(old)),
              let new = URL(string: MealServerDefaults.defaultServerURL) else { return settings }
        var moved = settings
        moved.serverURL = MealServerDefaults.defaultServerURL
        guard let account = settings.accountId, !account.isEmpty else {
            try? SettingsFile.save(moved, root: root); return moved
        }
        do {
            let values = try SecretKind.allCases.compactMap { k in
                try secrets.read(k, baseURL: old, account: account).map { (k, $0) }
            }
            try copyFolder(from: LocalStore(account: account, serverURL: old, root: root).folder,
                           to: LocalStore(account: account, serverURL: new, root: root).folder)
            for (k, v) in values where !v.isEmpty { try secrets.write(v, kind: k, baseURL: new, account: account) }
            try SettingsFile.save(moved, root: root)
        } catch { return settings }
        for k in SecretKind.allCases { try? secrets.delete(k, baseURL: old, account: account) }
        try? FileManager.default.removeItem(at: LocalStore(account: account, serverURL: old, root: root).folder)
        return moved
    }
    private static func copyFolder(from: URL, to: URL) throws {
        let fm = FileManager.default
        guard fm.fileExists(atPath: from.path) else { return }
        let parent = to.deletingLastPathComponent()
        let staged = parent.appending(path: to.lastPathComponent + ".moving")
        let aside = parent.appending(path: to.lastPathComponent + ".before-move")
        if fm.fileExists(atPath: staged.path) { try fm.removeItem(at: staged) }
        try fm.copyItem(at: from, to: staged)
        if fm.fileExists(atPath: to.path) {
            if fm.fileExists(atPath: aside.path) { try fm.removeItem(at: to) } else { try fm.moveItem(at: to, to: aside) }
        }
        try fm.moveItem(at: staged, to: to)
    }
}
