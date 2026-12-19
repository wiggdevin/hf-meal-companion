import Foundation
import MealCore
nonisolated enum AgentCLI {
    static func runIfRequested(_ argv: [String] = Array(CommandLine.arguments.dropFirst())) -> Int32? {
        let json = argv.contains("--json")
        do {
            switch try AgentArgParser.parse(argv, catalog: AgentCatalog.all) {
            case .openApp: return nil
            case .help(let topic, let wantJSON):
                if wantJSON { print(AgentArgParser.helpJSON(AgentCatalog.all).string()) }
                else if let topic, let cmd = AgentCatalog.spec(named: topic) { print(AgentArgParser.usage(cmd)) }
                else if let topic { throw AgentError.usage("no command \"\(topic)\". Run `meal-companion help`") }
                else { print(AgentArgParser.helpText(AgentCatalog.all)) }
                return 0
            case .version(let wantJSON):
                print(wantJSON ? (["version": .string(AgentBinary.version)] as JSONValue).string()
                               : "meal-companion \(AgentBinary.version)")
                return 0
            case .mcp: AgentMCP.serve(); return 0
            case .selfTest: return SelfTest.run()
            case .commandHelp(let name):
                if let cmd = AgentCatalog.spec(named: name) { print(AgentArgParser.usage(cmd)) }
                return 0
            case .run(let command, let args, let wantJSON, let launch):
                switch AgentSocket.call(AgentRequest(command: command, args: args.values), launch: launch) {
                case .success(let result): print(wantJSON ? result.string() : human(result)); return 0
                case .failure(let error): throw error }
            }
        } catch let error as AgentError { fail(error, json: json); return error.exit }
        catch { fail(.invalid(String(describing: error)), json: json); return 1 }
    }
    static func human(_ result: JSONValue) -> String {
        guard let obj = result.objectValue else { return result.string() }
        return obj.keys.sorted().map { key in
            let v = obj[key]!
            let text = switch v {
            case .string(let s): s
            case .bool(let b): b ? "yes" : "no"
            case .null: "-"
            case .array(let items): "\(items.count) item\(items.count == 1 ? "" : "s")"
            case .number, .object: v.string()
            }
            return "\(key): \(text)"
        }.joined(separator: "\n")
    }
    private static func fail(_ error: AgentError, json: Bool) {
        if json { print(error.json.string()) }
        else { FileHandle.standardError.write(Data("meal-companion: \(error.message)\n".utf8)) }
    }
}
