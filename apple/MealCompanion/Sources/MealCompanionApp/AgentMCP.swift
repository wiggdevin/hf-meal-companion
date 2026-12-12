import Foundation
import MealCore

/// An MCP server over stdin and stdout (JSON-RPC, one message per line). Every catalog command
/// is a tool ("shopping add" -> "shopping_add"); each call goes to the running app over the
/// agent socket, like the CLI. Register it once:
///   claude mcp add --scope user meal-companion -- ~/.local/bin/meal-companion mcp
nonisolated enum AgentMCP {
    static func core() -> MCPServerCore {
        MCPServerCore(catalog: AgentCatalog.all, serverVersion: AgentBinary.version) { request in
            do {
                let data = try JSONEncoder().encode(request)
                return AgentReply.read(try AgentSocket.send(data, launch: true))
            } catch let error as AgentError {
                return .failure(error)
            } catch {
                return .failure(.invalid(String(describing: error)))
            }
        }
    }

    static func serve() {
        let server = core()
        while let line = readLine(strippingNewline: true) {
            guard let reply = server.handle(line: line) else { continue }
            print(reply)
            fflush(stdout)
        }
    }
}
