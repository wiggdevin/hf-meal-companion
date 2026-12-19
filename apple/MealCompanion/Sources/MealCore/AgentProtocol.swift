import Foundation

// Pure core for the agent CLI and stdio MCP server (commands, parsing, schemas, JSON-RPC 2.0).
public struct AgentParam: Sendable, Hashable {
    public enum Kind: String, Sendable { case string, integer, number, boolean }
    public var name, help: String
    public var kind: Kind
    public var required, positional: Bool
    public init(_ name: String, _ kind: Kind = .string, required: Bool = false, positional: Bool = false, help: String) {
        (self.name, self.kind, self.required, self.positional, self.help) = (name, kind, required, positional, help)
    }
}

public struct AgentCommandSpec: Sendable, Hashable {
    public var name, summary, example: String
    public var params: [AgentParam]
    public var readOnly, destructive: Bool
    public init(name: String, summary: String, params: [AgentParam] = [], example: String,
                readOnly: Bool = false, destructive: Bool = false) {
        (self.name, self.summary, self.params, self.example) = (name, summary, params, example)
        (self.readOnly, self.destructive) = (readOnly, destructive)
    }
    public var words: [String] { name.split(separator: " ").map(String.init) }
    public var toolName: String { words.joined(separator: "_") }
}
public struct AgentError: Error, Sendable, Hashable {
    public var code, message: String
    public var exit: Int32
    public init(code: String, message: String, exit: Int32) { (self.code, self.message, self.exit) = (code, message, exit) }
    public static func usage(_ m: String) -> Self { Self(code: "usage", message: m, exit: 2) }
    public static func notFound(_ m: String) -> Self { Self(code: "not_found", message: m, exit: 3) }
    public static func invalid(_ m: String) -> Self { Self(code: "invalid", message: m, exit: 1) }
    public static func unavailable(_ m: String) -> Self { Self(code: "app_unavailable", message: m, exit: 4) }
    public static func exitCode(for code: String) -> Int32 { ["usage": 2, "not_found": 3, "app_unavailable": 4][code] ?? 1 }
    public var json: JSONValue { ["ok": false, "error": ["code": .string(code), "message": .string(message)]] }
}
public struct AgentArgs: Sendable, Hashable {
    public var values: [String: String]
    public init(_ values: [String: String] = [:]) { self.values = values }
    public func string(_ name: String) -> String? { values[name].flatMap(\.nilIfEmpty) }
    public func required(_ name: String) throws -> String {
        guard let v = string(name) else { throw AgentError.usage("missing --\(name)") }
        return v
    }
    public func int(_ name: String) throws -> Int? {
        guard let raw = values[name] else { return nil }
        guard let v = Int(raw) else { throw AgentError.usage("--\(name) must be a whole number, not \"\(raw)\"") }
        return v
    }
    public func double(_ name: String) throws -> Double? {
        guard let raw = values[name] else { return nil }
        guard let v = Double(raw), v.isFinite else { throw AgentError.usage("--\(name) must be a number, not \"\(raw)\"") }
        return v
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
        guard let d = CalendarDay(raw) else { throw AgentError.usage("--\(name) must be a date like 2026-12-12, not \"\(raw)\"") }
        return d
    }
    public var confirmed: Bool { (try? bool("yes")) == true }
}
public enum AgentInvocation: Sendable, Hashable {
    case openApp, mcp, selfTest
    case help(topic: String?, json: Bool), version(json: Bool), commandHelp(command: String)
    case run(command: String, args: AgentArgs, json: Bool, launch: Bool)
}
public enum AgentArgParser {
    public static func parse(_ argv: [String], catalog: [AgentCommandSpec]) throws -> AgentInvocation {
        guard let first = argv.first,
              !first.hasPrefix("-") || ["--help", "-h", "--version", "--selftest"].contains(first) else { return .openApp }
        let json = argv.contains("--json")
        let words = argv.filter { $0 != "--json" }
        switch first {
        case "help", "--help", "-h": return .help(topic: words.dropFirst().joined(separator: " ").nilIfEmpty, json: json)
        case "version", "--version": return .version(json: json)
        case "mcp": return .mcp
        case "--selftest", "selftest": return .selfTest
        default: break
        }
        guard let cmd = match(words, catalog: catalog) else {
            throw AgentError.usage("unknown command \"\(words.prefix(2).joined(separator: " "))\". Run `meal-companion help`")
        }
        var rest = Array(words.dropFirst(cmd.words.count))
        if rest.contains("--help") || rest.contains("-h") { return .commandHelp(command: cmd.name) }
        let launch = !rest.contains("--no-launch")
        rest.removeAll { $0 == "--no-launch" }
        return .run(command: cmd.name, args: try values(rest, for: cmd), json: json, launch: launch)
    }
    public static func match(_ words: [String], catalog: [AgentCommandSpec]) -> AgentCommandSpec? {
        catalog.filter { words.starts(with: $0.words) }.max { $0.words.count < $1.words.count }
    }
    public static func values(_ words: [String], for command: AgentCommandSpec) throws -> AgentArgs {
        var (values, positional, i): ([String: String], [AgentParam], Int) = ([:], command.params.filter(\.positional), 0)
        while i < words.count {
            let word = words[i]
            if word.hasPrefix("--") {
                let raw = word.dropFirst(2)
                let eq = raw.firstIndex(of: "=")
                let name = String(eq.map { raw[..<$0] } ?? raw)
                if name == "yes", command.destructive { values["yes"] = "true"; i += 1; continue }
                guard let param = command.params.first(where: { $0.name == name }) else {
                    throw AgentError.usage("\(command.name) has no option --\(name). Run `meal-companion \(command.name) --help`")
                }
                if let eq { values[name] = String(raw[raw.index(after: eq)...]); i += 1; continue }
                let next = i + 1 < words.count ? words[i + 1] : nil
                if param.kind == .boolean {
                    let hasLit = next.map { ["true", "false", "yes", "no"].contains($0.lowercased()) } ?? false
                    values[name] = hasLit ? next! : "true"
                    i += hasLit ? 2 : 1
                } else {
                    guard let next, !next.hasPrefix("--") else { throw AgentError.usage("--\(name) needs a value") }
                    values[name] = next
                    i += 2
                }
            } else {
                guard !positional.isEmpty else {
                    throw AgentError.usage("unexpected \"\(word)\". Run `meal-companion \(command.name) --help`")
                }
                values[positional.removeFirst().name] = word
                i += 1
            }
        }
        for p in command.params where p.required && values[p.name] == nil {
            throw AgentError.usage("missing \(p.positional ? "<\(p.name)>" : "--\(p.name)"). Example: \(command.example)")
        }
        let args = AgentArgs(values)
        for p in command.params where values[p.name] != nil {
            switch p.kind {
            case .integer: _ = try args.int(p.name); case .number: _ = try args.double(p.name)
            case .boolean: _ = try args.bool(p.name); case .string: break
            }
        }
        return args
    }
    public static func schema(_ command: AgentCommandSpec) -> JSONValue {
        var props = Dictionary(uniqueKeysWithValues: command.params.map {
            ($0.name, ["type": .string($0.kind.rawValue), "description": .string($0.help)] as JSONValue)
        })
        if command.destructive {
            props["yes"] = ["type": "boolean", "description": "Do it. Without yes it only shows what it would change."]
        }
        return ["name": .string(command.name), "description": .string(command.summary + " Example: " + command.example),
                "readOnly": .bool(command.readOnly), "destructive": .bool(command.destructive),
                "inputSchema": ["type": "object", "properties": .object(props),
                                "required": .array(command.params.filter(\.required).map { .string($0.name) })]]
    }
    public static func helpJSON(_ catalog: [AgentCommandSpec]) -> JSONValue {
        ["commands": .array(catalog.map(schema)),
         "exitCodes": ["ok": 0, "error": 1, "usage": 2, "not_found": 3, "app_unavailable": 4]]
    }
    public static func usage(_ command: AgentCommandSpec) -> String {
        let opts = command.params.map { p in
            let s = p.positional ? "<\(p.name)>" : p.kind == .boolean ? "--\(p.name)" : "--\(p.name) <\(p.kind.rawValue)>"
            return p.required ? s : "[\(s)]"
        } + (command.destructive ? ["[--yes]"] : [])
        var lines = [command.summary, "", (["  meal-companion \(command.name)"] + opts).joined(separator: " ")]
        if !command.params.isEmpty { lines.append("") }
        for p in command.params {
            lines.append("  " + (p.positional ? p.name : "--" + p.name).padding(toLength: 16, withPad: " ", startingAt: 0) + p.help)
        }
        if command.destructive { lines.append("  --yes           do it. Without --yes it only shows what it would change") }
        return (lines + ["", "Example: \(command.example)"]).joined(separator: "\n")
    }
    public static func helpText(_ catalog: [AgentCommandSpec]) -> String {
        let width = (catalog.map(\.name.count).max() ?? 0) + 2
        let rows = catalog.map { "  " + $0.name.padding(toLength: width, withPad: " ", startingAt: 0) + $0.summary }
        return (["meal-companion: drive Meal Companion from the shell. Every command takes --json.", ""] + rows + [
            "", "More: meal-companion help <command>, meal-companion help --json (every command as a schema).",
            "Also: meal-companion mcp (MCP server on stdin/stdout), meal-companion --selftest.",
            "Exit codes: 0 ok, 1 error, 2 usage, 3 not found, 4 app not running.",
        ]).joined(separator: "\n")
    }
}

public struct AgentRequest: Sendable, Hashable, Codable {
    public var command: String
    public var args: [String: String]
    public init(command: String, args: [String: String]) { (self.command, self.args) = (command, args) }
}
public enum AgentReply {
    public static func ok(_ result: JSONValue) -> JSONValue { ["ok": true, "result": result] }
    public static func read(_ data: Data) -> Result<JSONValue, AgentError> {
        guard let obj = try? JSONValue.parse(data) else { return .failure(.invalid("the app sent no answer")) }
        if obj["ok"]?.boolValue == true { return .success(obj["result"] ?? [:]) }
        let code = obj["error"]?["code"]?.stringValue ?? "error"
        return .failure(AgentError(code: code, message: obj["error"]?["message"]?.stringValue ?? "unknown error",
                                   exit: AgentError.exitCode(for: code)))
    }
}
public enum AgentCatalog {
    public static let all: [AgentCommandSpec] = [
        .init(name: "today", summary: "Today's plan: targets, meals and water, from the server or the cache.",
              params: [AgentParam("date", help: "a day like 2026-12-12 (default: today on this Mac)")],
              example: "meal-companion today --json", readOnly: true),
        .init(name: "shopping list", summary: "The shopping list for the period that holds a date, grouped by aisle.",
              params: [AgentParam("date", help: "a day inside the period (default: today)")],
              example: "meal-companion shopping list --json", readOnly: true),
        .init(name: "shopping add", summary: "Add a manual line to the current shopping list.",
              params: [AgentParam("name", required: true, positional: true, help: "what to buy (1-160 characters)"),
                       AgentParam("grams", .number, help: "how much, in grams")],
              example: "meal-companion shopping add \"Rolled oats\" --grams 500"),
        .init(name: "shopping check", summary: "Tick a shopping line off, or back on with --checked false.",
              params: [AgentParam("id", required: true, positional: true, help: "the line id from shopping list"),
                       AgentParam("checked", .boolean, help: "true to tick (default), false to untick")],
              example: "meal-companion shopping check 3f2a"),
        .init(name: "workout log", summary: "Record a workout (queued offline until it syncs).",
              params: [AgentParam("modality", required: true, help: "strength, endurance, hiit, recovery or other"),
                       AgentParam("minutes", .integer, required: true, help: "how long"),
                       AgentParam("kcal", .number, help: "active kcal, if known"),
                       AgentParam("start", help: "ISO 8601 start time (default: now minus minutes)")],
              example: "meal-companion workout log --modality strength --minutes 45"),
        .init(name: "dynamic status", summary: "Liquid Dynamic status for a date: held, insufficient or a preview.",
              params: [AgentParam("date", help: "a day like 2026-12-12 (default: today)")],
              example: "meal-companion dynamic status --json", readOnly: true),
        .init(name: "health sync", summary: "Send new HealthKit data to the server now (iPhone and Watch only).",
              example: "meal-companion health sync"),
        .init(name: "water log", summary: "Log water in millilitres (queued offline until it syncs).",
              params: [AgentParam("ml", .integer, required: true, positional: true, help: "millilitres")],
              example: "meal-companion water log 250"),
        .init(name: "queue clear", summary: "Drop every unsent change in the offline queue.",
              example: "meal-companion queue clear --yes", destructive: true),
        .init(name: "status", summary: "Account, server, sign-in and queue state (never prints a token).",
              example: "meal-companion status --json", readOnly: true),
    ]
    public static func spec(named name: String) -> AgentCommandSpec? { all.first { $0.name == name } }
    public static func spec(tool: String) -> AgentCommandSpec? { all.first { $0.toolName == tool } }
}
public enum JSONRPC {
    public static let parseError = -32700, invalidRequest = -32600, methodNotFound = -32601, invalidParams = -32602
    public static func result(id: JSONValue, _ result: JSONValue) -> JSONValue { ["jsonrpc": "2.0", "id": id, "result": result] }
    public static func error(id: JSONValue, code: Int, message: String) -> JSONValue {
        ["jsonrpc": "2.0", "id": id, "error": ["code": .number(Double(code)), "message": .string(message)]]
    }
}
public struct MCPServerCore: Sendable {
    public static let defaultProtocolVersion = "2025-06-18"
    public var catalog: [AgentCommandSpec]
    public var serverVersion: String
    public var callTool: @Sendable (AgentRequest) -> Result<JSONValue, AgentError>
    public init(catalog: [AgentCommandSpec] = AgentCatalog.all, serverVersion: String = "1.0",
                callTool: @escaping @Sendable (AgentRequest) -> Result<JSONValue, AgentError>) {
        (self.catalog, self.serverVersion, self.callTool) = (catalog, serverVersion, callTool)
    }
    public func handle(line: String) -> String? {
        let trimmed = line.trimmed()
        guard !trimmed.isEmpty else { return nil }
        guard let msg = try? JSONValue.parse(trimmed), msg.objectValue != nil else {
            return JSONRPC.error(id: .null, code: JSONRPC.parseError, message: "parse error").string()
        }
        return handle(message: msg)?.string()
    }
    public func handle(message: JSONValue) -> JSONValue? {
        guard let id = message["id"], !id.isNull else { return nil }
        guard message["jsonrpc"]?.stringValue == "2.0", let method = message["method"]?.stringValue else {
            return JSONRPC.error(id: id, code: JSONRPC.invalidRequest, message: "invalid request")
        }
        let params = message["params"] ?? [:]
        switch method {
        case "initialize":
            let info = "Tools that drive the Meal Companion app on this Mac. Targets come from the server; "
                + "the tools never invent numbers. Destructive tools only report what they would change unless yes is true."
            return JSONRPC.result(id: id, [
                "protocolVersion": .string(params["protocolVersion"]?.stringValue ?? Self.defaultProtocolVersion),
                "capabilities": ["tools": ["listChanged": false]],
                "serverInfo": ["name": "meal-companion", "version": .string(serverVersion)],
                "instructions": .string(info),
            ])
        case "ping": return JSONRPC.result(id: id, [:])
        case "tools/list": return JSONRPC.result(id: id, ["tools": .array(catalog.map(tool))])
        case "tools/call":
            guard let name = params["name"]?.stringValue else {
                return JSONRPC.error(id: id, code: JSONRPC.invalidParams, message: "tools/call needs a name")
            }
            return JSONRPC.result(id: id, call(name: name, arguments: params["arguments"]?.objectValue ?? [:]))
        default: return JSONRPC.error(id: id, code: JSONRPC.methodNotFound, message: "unknown method \(method)")
        }
    }
    public func tool(_ command: AgentCommandSpec) -> JSONValue {
        let s = AgentArgParser.schema(command)
        return ["name": .string(command.toolName), "description": s["description"] ?? "", "inputSchema": s["inputSchema"] ?? [:],
                "annotations": ["readOnlyHint": .bool(command.readOnly), "destructiveHint": .bool(command.destructive)]]
    }
    func call(name: String, arguments: [String: JSONValue]) -> JSONValue {
        func reply(_ text: String, isError: Bool) -> JSONValue {
            ["content": [["type": "text", "text": .string(text)]], "isError": .bool(isError)]
        }
        guard let cmd = catalog.first(where: { $0.toolName == name }) else {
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
        for p in cmd.params where p.required && args[p.name] == nil {
            return reply(AgentError.usage("missing \(p.name)").json.string(), isError: true)
        }
        switch callTool(AgentRequest(command: cmd.name, args: args)) {
        case .success(let result): return reply(result.string(), isError: false)
        case .failure(let error): return reply(error.json.string(), isError: true)
        }
    }
}
