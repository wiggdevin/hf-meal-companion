import Foundation

// The agent interface's pure core (BAMA agent-cli rules), kept in MealCore so it is unit-tested
// headless: the command catalog, argument parsing, the JSON schema for `help --json`, the socket
// request/reply shapes and the MCP JSON-RPC 2.0 server logic. The app target supplies the
// transport (AgentSocket) and the command bodies (AgentCommands in MealCompanionApp).
//
// Rules: commands are "<noun> <verb>"; `--json` prints one JSON object; exit codes 0 ok, 1 error,
// 2 usage, 3 not_found, 4 app_unavailable; destructive commands need `--yes`; no prompts.
// No token, cookie or secret is ever an argument: the app reads them from the Keychain.

public struct AgentParam: Sendable, Hashable {
    public enum Kind: String, Sendable { case string, integer, number, boolean }
    public var name: String
    public var kind: Kind
    public var required: Bool
    /// Given without its --name, right after the command.
    public var positional: Bool
    public var help: String

    public init(_ name: String, _ kind: Kind = .string, required: Bool = false, positional: Bool = false, help: String) {
        self.name = name
        self.kind = kind
        self.required = required
        self.positional = positional
        self.help = help
    }
}

public struct AgentCommandSpec: Sendable, Hashable {
    public var name: String
    public var summary: String
    public var params: [AgentParam]
    public var example: String
    public var readOnly: Bool
    public var destructive: Bool

    public init(name: String, summary: String, params: [AgentParam] = [], example: String,
                readOnly: Bool = false, destructive: Bool = false) {
        self.name = name
        self.summary = summary
        self.params = params
        self.example = example
        self.readOnly = readOnly
        self.destructive = destructive
    }

    public var words: [String] { name.split(separator: " ").map(String.init) }
    /// MCP tool name: "shopping add" → "shopping_add".
    public var toolName: String { words.joined(separator: "_") }
}

public struct AgentError: Error, Sendable, Hashable {
    public var code: String
    public var message: String
    public var exit: Int32

    public init(code: String, message: String, exit: Int32) {
        self.code = code
        self.message = message
        self.exit = exit
    }

    public static func usage(_ m: String) -> AgentError { AgentError(code: "usage", message: m, exit: 2) }
    public static func notFound(_ m: String) -> AgentError { AgentError(code: "not_found", message: m, exit: 3) }
    public static func invalid(_ m: String) -> AgentError { AgentError(code: "invalid", message: m, exit: 1) }
    public static func unavailable(_ m: String) -> AgentError { AgentError(code: "app_unavailable", message: m, exit: 4) }

    public static func exitCode(for code: String) -> Int32 {
        ["usage": 2, "not_found": 3, "app_unavailable": 4][code] ?? 1
    }

    public var json: JSONValue { ["ok": false, "error": ["code": .string(code), "message": .string(message)]] }
}

/// Parsed values for one command, checked against its params.
public struct AgentArgs: Sendable, Hashable {
    public var values: [String: String]

    public init(_ values: [String: String] = [:]) { self.values = values }

    public func string(_ name: String) -> String? { values[name].flatMap { $0.isEmpty ? nil : $0 } }

    public func required(_ name: String) throws -> String {
        guard let value = string(name) else { throw AgentError.usage("missing --\(name)") }
        return value
    }

    public func int(_ name: String) throws -> Int? {
        guard let raw = values[name] else { return nil }
        guard let value = Int(raw) else { throw AgentError.usage("--\(name) must be a whole number, not \"\(raw)\"") }
        return value
    }

    public func double(_ name: String) throws -> Double? {
        guard let raw = values[name] else { return nil }
        guard let value = Double(raw), value.isFinite else { throw AgentError.usage("--\(name) must be a number, not \"\(raw)\"") }
        return value
    }

    public func bool(_ name: String) throws -> Bool? {
        guard let raw = values[name] else { return nil }
        switch raw.lowercased() {
        case "", "true", "yes", "1": return true
        case "false", "no", "0": return false
        default: throw AgentError.usage("--\(name) must be true or false, not \"\(raw)\"")
        }
    }

    public func day(_ name: String) throws -> CalendarDay? {
        guard let raw = string(name) else { return nil }
        guard let day = CalendarDay(raw) else { throw AgentError.usage("--\(name) must be a date like 2026-12-12, not \"\(raw)\"") }
        return day
    }

    public var confirmed: Bool { (try? bool("yes")) == true }
}

/// What the CLI was asked to do, before anything touches the socket.
public enum AgentInvocation: Sendable, Hashable {
    /// No subcommand: open the app.
    case openApp
    case help(topic: String?, json: Bool)
    case version(json: Bool)
    case mcp
    case selfTest
    case run(command: String, args: AgentArgs, json: Bool, launch: Bool)
    case commandHelp(command: String)
}

public enum AgentArgParser {
    /// Reads argv (without the binary). Throws `AgentError.usage` for bad input.
    public static func parse(_ argv: [String], catalog: [AgentCommandSpec]) throws -> AgentInvocation {
        var words = argv
        // macOS and Xcode pass flags like -NSDocumentRevisionsDebugMode YES; those are not ours.
        guard let first = words.first,
              !first.hasPrefix("-") || ["--help", "-h", "--version", "--selftest"].contains(first) else {
            return .openApp
        }
        let json = words.contains("--json")
        words.removeAll { $0 == "--json" }
        switch first {
        case "help", "--help", "-h":
            let topic = words.dropFirst().joined(separator: " ")
            return .help(topic: topic.isEmpty ? nil : topic, json: json)
        case "version", "--version":
            return .version(json: json)
        case "mcp":
            return .mcp
        case "--selftest", "selftest":
            return .selfTest
        default:
            break
        }
        guard let command = match(words, catalog: catalog) else {
            throw AgentError.usage("unknown command \"\(words.prefix(2).joined(separator: " "))\". Run `meal-companion help`")
        }
        var rest = Array(words.dropFirst(command.words.count))
        if rest.contains("--help") || rest.contains("-h") { return .commandHelp(command: command.name) }
        let launch = !rest.contains("--no-launch")
        rest.removeAll { $0 == "--no-launch" }
        return .run(command: command.name, args: try values(rest, for: command), json: json, launch: launch)
    }

    /// The longest command whose words start argv: "shopping list" before "shopping".
    public static func match(_ words: [String], catalog: [AgentCommandSpec]) -> AgentCommandSpec? {
        catalog.filter { words.starts(with: $0.words) }.max { $0.words.count < $1.words.count }
    }

    /// --name value, --flag, and positional values.
    public static func values(_ words: [String], for command: AgentCommandSpec) throws -> AgentArgs {
        var values: [String: String] = [:]
        var positional = command.params.filter(\.positional)
        var index = 0
        while index < words.count {
            let word = words[index]
            if word.hasPrefix("--") {
                var name = String(word.dropFirst(2))
                var inline: String?
                if let eq = name.firstIndex(of: "=") {
                    inline = String(name[name.index(after: eq)...])
                    name = String(name[..<eq])
                }
                if name == "yes", command.destructive { values["yes"] = "true"; index += 1; continue }
                guard let param = command.params.first(where: { $0.name == name }) else {
                    throw AgentError.usage("\(command.name) has no option --\(name). Run `meal-companion \(command.name) --help`")
                }
                if let inline {
                    values[name] = inline
                    index += 1
                    continue
                }
                let next = index + 1 < words.count ? words[index + 1] : nil
                if param.kind == .boolean {
                    if let next, ["true", "false", "yes", "no"].contains(next.lowercased()) {
                        values[name] = next
                        index += 2
                    } else {
                        values[name] = "true"
                        index += 1
                    }
                } else {
                    guard let next, !next.hasPrefix("--") else { throw AgentError.usage("--\(name) needs a value") }
                    values[name] = next
                    index += 2
                }
            } else {
                guard !positional.isEmpty else {
                    throw AgentError.usage("unexpected \"\(word)\". Run `meal-companion \(command.name) --help`")
                }
                values[positional.removeFirst().name] = word
                index += 1
            }
        }
        for param in command.params where param.required && values[param.name] == nil {
            throw AgentError.usage("missing \(param.positional ? "<\(param.name)>" : "--\(param.name)"). Example: \(command.example)")
        }
        // Type-check now, so a bad value is a usage error (exit 2), not an app error.
        let args = AgentArgs(values)
        for param in command.params where values[param.name] != nil {
            switch param.kind {
            case .integer: _ = try args.int(param.name)
            case .number: _ = try args.double(param.name)
            case .boolean: _ = try args.bool(param.name)
            case .string: break
            }
        }
        return args
    }

    /// The JSON schema for one command, as `help --json` and MCP `tools/list` show it.
    public static func schema(_ command: AgentCommandSpec) -> JSONValue {
        var properties: [String: JSONValue] = [:]
        for param in command.params {
            properties[param.name] = ["type": .string(param.kind.rawValue), "description": .string(param.help)]
        }
        if command.destructive {
            properties["yes"] = ["type": "boolean", "description": "Do it. Without yes it only shows what it would change."]
        }
        return [
            "name": .string(command.name),
            "description": .string(command.summary + " Example: " + command.example),
            "readOnly": .bool(command.readOnly),
            "destructive": .bool(command.destructive),
            "inputSchema": [
                "type": "object",
                "properties": .object(properties),
                "required": .array(command.params.filter(\.required).map { .string($0.name) }),
            ],
        ]
    }

    public static func helpJSON(_ catalog: [AgentCommandSpec]) -> JSONValue {
        ["commands": .array(catalog.map(schema)),
         "exitCodes": ["ok": 0, "error": 1, "usage": 2, "not_found": 3, "app_unavailable": 4]]
    }

    public static func usage(_ command: AgentCommandSpec) -> String {
        var head = "  meal-companion \(command.name)"
        for param in command.params {
            let shown = param.positional ? "<\(param.name)>"
                : param.kind == .boolean ? "--\(param.name)" : "--\(param.name) <\(param.kind.rawValue)>"
            head += " " + (param.required ? shown : "[\(shown)]")
        }
        if command.destructive { head += " [--yes]" }
        var lines = [command.summary, "", head]
        if !command.params.isEmpty { lines.append("") }
        for param in command.params {
            let label = param.positional ? param.name : "--" + param.name
            lines.append("  " + label.padding(toLength: 16, withPad: " ", startingAt: 0) + param.help)
        }
        if command.destructive { lines.append("  --yes           do it. Without --yes it only shows what it would change") }
        lines += ["", "Example: \(command.example)"]
        return lines.joined(separator: "\n")
    }

    public static func helpText(_ catalog: [AgentCommandSpec]) -> String {
        var lines = ["meal-companion: drive Meal Companion from the shell. Every command takes --json.", ""]
        let width = (catalog.map(\.name.count).max() ?? 0) + 2
        for command in catalog {
            lines.append("  " + command.name.padding(toLength: width, withPad: " ", startingAt: 0) + command.summary)
        }
        lines += ["", "More: meal-companion help <command>, meal-companion help --json (every command as a schema).",
                  "Also: meal-companion mcp (MCP server on stdin/stdout), meal-companion --selftest.",
                  "Exit codes: 0 ok, 1 error, 2 usage, 3 not found, 4 app not running."]
        return lines.joined(separator: "\n")
    }
}

/// The socket request and reply: one JSON line each way.
public struct AgentRequest: Sendable, Hashable, Codable {
    public var command: String
    public var args: [String: String]

    public init(command: String, args: [String: String]) {
        self.command = command
        self.args = args
    }
}

public enum AgentReply {
    public static func ok(_ result: JSONValue) -> JSONValue { ["ok": true, "result": result] }

    /// Splits a reply into its result or its error.
    public static func read(_ data: Data) -> Result<JSONValue, AgentError> {
        guard let object = try? JSONValue.parse(data) else { return .failure(.invalid("the app sent no answer")) }
        if object["ok"]?.boolValue == true { return .success(object["result"] ?? [:]) }
        let code = object["error"]?["code"]?.stringValue ?? "error"
        let message = object["error"]?["message"]?.stringValue ?? "unknown error"
        return .failure(AgentError(code: code, message: message, exit: AgentError.exitCode(for: code)))
    }
}

/// The command list the CLI, `help --json` and the MCP server all read.
public enum AgentCatalog {
    public static let all: [AgentCommandSpec] = [
        AgentCommandSpec(
            name: "today", summary: "Today's plan: targets, meals and water, from the server or the cache.",
            params: [AgentParam("date", help: "a day like 2026-12-12 (default: today on this Mac)")],
            example: "meal-companion today --json", readOnly: true),
        AgentCommandSpec(
            name: "shopping list", summary: "The shopping list for the period that holds a date, grouped by aisle.",
            params: [AgentParam("date", help: "a day inside the period (default: today)")],
            example: "meal-companion shopping list --json", readOnly: true),
        AgentCommandSpec(
            name: "shopping add", summary: "Add a manual line to the current shopping list.",
            params: [AgentParam("name", required: true, positional: true, help: "what to buy (1-160 characters)"),
                     AgentParam("grams", .number, help: "how much, in grams")],
            example: "meal-companion shopping add \"Rolled oats\" --grams 500"),
        AgentCommandSpec(
            name: "shopping check", summary: "Tick a shopping line off, or back on with --checked false.",
            params: [AgentParam("id", required: true, positional: true, help: "the line id from shopping list"),
                     AgentParam("checked", .boolean, help: "true to tick (default), false to untick")],
            example: "meal-companion shopping check 3f2a"),
        AgentCommandSpec(
            name: "workout log", summary: "Record a workout (queued offline until it syncs).",
            params: [AgentParam("modality", required: true, help: "strength, endurance, hiit, recovery or other"),
                     AgentParam("minutes", .integer, required: true, help: "how long"),
                     AgentParam("kcal", .number, help: "active kcal, if known"),
                     AgentParam("start", help: "ISO 8601 start time (default: now minus minutes)")],
            example: "meal-companion workout log --modality strength --minutes 45"),
        AgentCommandSpec(
            name: "dynamic status", summary: "Liquid Dynamic status for a date: held, insufficient or a preview.",
            params: [AgentParam("date", help: "a day like 2026-12-12 (default: today)")],
            example: "meal-companion dynamic status --json", readOnly: true),
        AgentCommandSpec(
            name: "health sync", summary: "Send new HealthKit data to the server now (iPhone and Watch only).",
            params: [], example: "meal-companion health sync"),
        AgentCommandSpec(
            name: "water log", summary: "Log water in millilitres (queued offline until it syncs).",
            params: [AgentParam("ml", .integer, required: true, positional: true, help: "millilitres")],
            example: "meal-companion water log 250"),
        AgentCommandSpec(
            name: "queue clear", summary: "Drop every unsent change in the offline queue.",
            params: [], example: "meal-companion queue clear --yes", destructive: true),
        AgentCommandSpec(
            name: "status", summary: "Account, server, sign-in and queue state (never prints a token).",
            params: [], example: "meal-companion status --json", readOnly: true),
    ]

    public static func spec(named name: String) -> AgentCommandSpec? { all.first { $0.name == name } }
    public static func spec(tool: String) -> AgentCommandSpec? { all.first { $0.toolName == tool } }
}

// MARK: - MCP (JSON-RPC 2.0, one message per line)

public enum JSONRPC {
    public static let parseError = -32700
    public static let invalidRequest = -32600
    public static let methodNotFound = -32601
    public static let invalidParams = -32602

    public static func result(id: JSONValue, _ result: JSONValue) -> JSONValue {
        ["jsonrpc": "2.0", "id": id, "result": result]
    }

    public static func error(id: JSONValue, code: Int, message: String) -> JSONValue {
        ["jsonrpc": "2.0", "id": id, "error": ["code": .number(Double(code)), "message": .string(message)]]
    }
}

/// The stdio MCP server's logic, transport-free. `callTool` runs one command (over the socket in the
/// app) and returns the socket's reply; tests inject a stub.
public struct MCPServerCore: Sendable {
    public static let defaultProtocolVersion = "2025-06-18"
    public var catalog: [AgentCommandSpec]
    public var serverVersion: String
    public var callTool: @Sendable (AgentRequest) -> Result<JSONValue, AgentError>

    public init(catalog: [AgentCommandSpec] = AgentCatalog.all, serverVersion: String = "1.0",
                callTool: @escaping @Sendable (AgentRequest) -> Result<JSONValue, AgentError>) {
        self.catalog = catalog
        self.serverVersion = serverVersion
        self.callTool = callTool
    }

    /// One line in, at most one line out (notifications get none).
    public func handle(line: String) -> String? {
        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        guard let message = try? JSONValue.parse(trimmed), message.objectValue != nil else {
            return JSONRPC.error(id: .null, code: JSONRPC.parseError, message: "parse error").string()
        }
        return handle(message: message)?.string()
    }

    public func handle(message: JSONValue) -> JSONValue? {
        // A message without an id is a notification (e.g. notifications/initialized).
        guard let id = message["id"], !id.isNull else { return nil }
        guard message["jsonrpc"]?.stringValue == "2.0", let method = message["method"]?.stringValue else {
            return JSONRPC.error(id: id, code: JSONRPC.invalidRequest, message: "invalid request")
        }
        let params = message["params"] ?? [:]
        switch method {
        case "initialize":
            return JSONRPC.result(id: id, [
                "protocolVersion": .string(params["protocolVersion"]?.stringValue ?? Self.defaultProtocolVersion),
                "capabilities": ["tools": ["listChanged": false]],
                "serverInfo": ["name": "meal-companion", "version": .string(serverVersion)],
                "instructions": "Tools that drive the Meal Companion app on this Mac. Targets come from the server; the tools never invent numbers. Destructive tools only report what they would change unless yes is true.",
            ])
        case "ping":
            return JSONRPC.result(id: id, [:])
        case "tools/list":
            return JSONRPC.result(id: id, ["tools": .array(catalog.map(tool))])
        case "tools/call":
            guard let name = params["name"]?.stringValue else {
                return JSONRPC.error(id: id, code: JSONRPC.invalidParams, message: "tools/call needs a name")
            }
            return JSONRPC.result(id: id, call(name: name, arguments: params["arguments"]?.objectValue ?? [:]))
        default:
            return JSONRPC.error(id: id, code: JSONRPC.methodNotFound, message: "unknown method \(method)")
        }
    }

    public func tool(_ command: AgentCommandSpec) -> JSONValue {
        let schema = AgentArgParser.schema(command)
        return [
            "name": .string(command.toolName),
            "description": schema["description"] ?? "",
            "inputSchema": schema["inputSchema"] ?? [:],
            "annotations": ["readOnlyHint": .bool(command.readOnly), "destructiveHint": .bool(command.destructive)],
        ]
    }

    func call(name: String, arguments: [String: JSONValue]) -> JSONValue {
        func reply(_ text: String, isError: Bool) -> JSONValue {
            ["content": [["type": "text", "text": .string(text)]], "isError": .bool(isError)]
        }
        guard let command = catalog.first(where: { $0.toolName == name }) else {
            return reply(AgentError.usage("unknown tool \(name)").json.string(), isError: true)
        }
        var args: [String: String] = [:]
        for (key, value) in arguments {
            switch value {
            case .string(let s): args[key] = s
            case .bool(let b): args[key] = b ? "true" : "false"
            case .number(let n): args[key] = n.rounded() == n && abs(n) < 1e15 ? String(Int64(n)) : String(n)
            case .null: continue
            default: args[key] = value.string()
            }
        }
        for param in command.params where param.required && args[param.name] == nil {
            return reply(AgentError.usage("missing \(param.name)").json.string(), isError: true)
        }
        switch callTool(AgentRequest(command: command.name, args: args)) {
        case .success(let result): return reply(result.string(), isError: false)
        case .failure(let error): return reply(error.json.string(), isError: true)
        }
    }
}
