import Foundation
import MealCore

/// The app binary is also its CLI. With a command after its name it runs that command against
/// the running app and exits; without one it opens the app.
@main
enum Main {
    static func main() {
        if let code = AgentCLI.runIfRequested() { exit(code) }
        CompanionMacApp.main()
    }
}

/// The binary on disk, with the ~/.local/bin link followed. From PATH, argv[0] is only the name.
nonisolated enum AgentBinary {
    static var url: URL {
        var size: UInt32 = 0
        _NSGetExecutablePath(nil, &size)
        var buffer = [CChar](repeating: 0, count: Int(size))
        let path = _NSGetExecutablePath(&buffer, &size) == 0
            ? String(decoding: buffer.prefix { $0 != 0 }.map(UInt8.init(bitPattern:)), as: UTF8.self)
            : CommandLine.arguments[0]
        return URL(fileURLWithPath: path).resolvingSymlinksInPath()
    }

    /// CFBundleShortVersionString from the app bundle, or "dev" for a bare `swift build` binary.
    static var version: String {
        let plist = url.deletingLastPathComponent().deletingLastPathComponent().appending(path: "Info.plist")
        return NSDictionary(contentsOf: plist)?["CFBundleShortVersionString"] as? String ?? "dev"
    }
}
