import Foundation
import MealCore
/// JSON-RPC MCP server over stdio forwarding every catalog command to `AgentSocket`.
nonisolated enum AgentMCP {
    static func core() -> MCPServerCore {
        MCPServerCore(catalog: AgentCatalog.all, serverVersion: AgentBinary.version) { AgentSocket.call($0, launch: true) }
    }
    static func serve() {
        let server = core()
        while let line = readLine(strippingNewline: true) {
            if let reply = server.handle(line: line) { print(reply); fflush(stdout) }
        }
    }
}
