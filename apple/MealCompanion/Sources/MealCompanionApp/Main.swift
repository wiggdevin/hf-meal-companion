import Foundation
import MealCore
@main
enum Main {
    static func main() {
        if let code = AgentCLI.runIfRequested() { exit(code) }
        CompanionMacApp.main()
    }
}
nonisolated enum AgentBinary {
    static var url: URL {
        var size: UInt32 = 0; _NSGetExecutablePath(nil, &size)
        var buf = [CChar](repeating: 0, count: Int(size))
        let path = _NSGetExecutablePath(&buf, &size) == 0
            ? String(decoding: buf.prefix { $0 != 0 }.map(UInt8.init(bitPattern:)), as: UTF8.self)
            : CommandLine.arguments[0]
        return URL(fileURLWithPath: path).resolvingSymlinksInPath()
    }
    static var version: String {
        let plist = url.deletingLastPathComponent().deletingLastPathComponent().appending(path: "Info.plist")
        return NSDictionary(contentsOf: plist)?["CFBundleShortVersionString"] as? String ?? "dev" }
}
