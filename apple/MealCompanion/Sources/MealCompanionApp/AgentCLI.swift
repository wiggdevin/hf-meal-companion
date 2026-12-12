import Foundation
import MealCore

/// `meal-companion <noun> <verb> [--json]`. Parsing and help live in MealCore (`AgentArgParser`)
/// so tests cover them; this file only does I/O.
/// Exit codes: 0 ok, 1 error, 2 usage, 3 not found, 4 app not running.
nonisolated enum AgentCLI {
    /// nil when the app should open normally.
    static func runIfRequested(_ argv: [String] = Array(CommandLine.arguments.dropFirst())) -> Int32? {
        let json = argv.contains("--json")
        do {
            switch try AgentArgParser.parse(argv, catalog: AgentCatalog.all) {
            case .openApp:
                return nil
            case .help(let topic, let json):
                if json { print(AgentArgParser.helpJSON(AgentCatalog.all).string()); return 0 }
                if let topic, let command = AgentCatalog.spec(named: topic) {
                    print(AgentArgParser.usage(command))
                } else if let topic {
                    throw AgentError.usage("no command \"\(topic)\". Run `meal-companion help`")
                } else {
                    print(AgentArgParser.helpText(AgentCatalog.all))
                }
                return 0
            case .version(let json):
                print(json ? (["version": .string(AgentBinary.version)] as JSONValue).string() : "meal-companion \(AgentBinary.version)")
                return 0
            case .mcp:
                AgentMCP.serve()
                return 0
            case .selfTest:
                return SelfTest.run()
            case .commandHelp(let name):
                if let command = AgentCatalog.spec(named: name) { print(AgentArgParser.usage(command)) }
                return 0
            case .run(let command, let args, let json, let launch):
                let request = AgentRequest(command: command, args: args.values)
                let data = try JSONEncoder().encode(request)
                switch AgentReply.read(try AgentSocket.send(data, launch: launch)) {
                case .success(let result):
                    print(json ? result.string() : human(result))
                    return 0
                case .failure(let error):
                    throw error
                }
            }
        } catch let error as AgentError {
            fail(error, json: json)
            return error.exit
        } catch {
            fail(.invalid(String(describing: error)), json: json)
            return 1
        }
    }

    /// Short plain lines for people. Agents use --json.
    static func human(_ result: JSONValue) -> String {
        guard let object = result.objectValue else { return result.string() }
        return object.keys.sorted().map { key -> String in
            let value = object[key]!
            switch value {
            case .string(let s): return "\(key): \(s)"
            case .bool(let b): return "\(key): \(b ? "yes" : "no")"
            case .number: return "\(key): \(value.string())"
            case .null: return "\(key): -"
            case .array(let items): return "\(key): \(items.count) item\(items.count == 1 ? "" : "s")"
            case .object: return "\(key): \(value.string())"
            }
        }.joined(separator: "\n")
    }

    private static func fail(_ error: AgentError, json: Bool) {
        if json {
            print(error.json.string())
        } else {
            FileHandle.standardError.write(Data("meal-companion: \(error.message)\n".utf8))
        }
    }
}
