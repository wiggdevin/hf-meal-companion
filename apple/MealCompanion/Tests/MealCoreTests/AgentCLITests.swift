import Foundation
import Testing
@testable import MealCore
@testable import MealAPI

@Suite("Agent CLI, MCP and AG-UI")
struct AgentCLITests {
    let catalog = AgentCatalog.all

    // MARK: CLI parsing

    @Test("No command, or a system flag, opens the app")
    func openApp() throws {
        #expect(try AgentArgParser.parse([], catalog: catalog) == .openApp)
        #expect(try AgentArgParser.parse(["-NSDocumentRevisionsDebugMode", "YES"], catalog: catalog) == .openApp)
    }

    @Test("Longest command match with positional and typed options")
    func shoppingAdd() throws {
        let parsed = try AgentArgParser.parse(["shopping", "add", "Rolled oats", "--grams", "500", "--json"], catalog: catalog)
        guard case .run(let command, let args, let json, let launch) = parsed else { Issue.record("not a run: \(parsed)"); return }
        #expect(command == "shopping add")
        #expect(args.values == ["name": "Rolled oats", "grams": "500"])
        #expect(json && launch)
    }

    @Test("--name=value, boolean flags and --no-launch")
    func flags() throws {
        let parsed = try AgentArgParser.parse(["shopping", "check", "abc", "--checked=false", "--no-launch"], catalog: catalog)
        guard case .run(_, let args, _, let launch) = parsed else { Issue.record("not a run"); return }
        #expect(try args.bool("checked") == false)
        #expect(!launch)
    }

    @Test("Usage errors exit 2", arguments: [
        ["nope"], ["workout", "log", "--minutes", "x", "--modality", "hiit"], ["water", "log"],
        ["shopping", "add", "a", "b"], ["today", "--bogus", "1"],
    ])
    func usageErrors(argv: [String]) {
        #expect(throws: AgentError.self) { try AgentArgParser.parse(argv, catalog: catalog) }
        do { _ = try AgentArgParser.parse(argv, catalog: catalog) } catch let error as AgentError { #expect(error.exit == 2) } catch {}
    }

    @Test("help, version, mcp and selftest")
    func meta() throws {
        #expect(try AgentArgParser.parse(["help", "--json"], catalog: catalog) == .help(topic: nil, json: true))
        #expect(try AgentArgParser.parse(["help", "shopping", "add"], catalog: catalog) == .help(topic: "shopping add", json: false))
        #expect(try AgentArgParser.parse(["--version"], catalog: catalog) == .version(json: false))
        #expect(try AgentArgParser.parse(["mcp"], catalog: catalog) == .mcp)
        #expect(try AgentArgParser.parse(["--selftest"], catalog: catalog) == .selfTest)
        #expect(try AgentArgParser.parse(["today", "--help"], catalog: catalog) == .commandHelp(command: "today"))
    }

    @Test("help --json lists every command with a schema and exit codes")
    func helpJSON() {
        let json = AgentArgParser.helpJSON(catalog)
        let names = json["commands"]?.arrayValue?.compactMap { $0["name"]?.stringValue }
        #expect(names == catalog.map(\.name))
        #expect(json["exitCodes"] != nil)
        let destructive = json["commands"]?.arrayValue?.first { $0["name"]?.stringValue == "queue clear" }
        #expect(destructive?["destructive"]?.boolValue == true)
        #expect(destructive?["inputSchema"]?["properties"]?["yes"] != nil)
    }

    @Test("The required commands exist")
    func requiredCommands() {
        for name in ["today", "shopping list", "shopping add", "shopping check", "workout log", "dynamic status", "health sync"] {
            #expect(AgentCatalog.spec(named: name) != nil, "missing \(name)")
        }
    }

    @Test("Destructive commands need --yes")
    func confirmed() {
        #expect(!AgentArgs([:]).confirmed)
        #expect(AgentArgs(["yes": "true"]).confirmed)
    }

    @Test("A reply splits into result or error with the right exit code")
    func replies() {
        if case .success(let value) = AgentReply.read(AgentReply.ok(["a": 1]).data()) { #expect(value["a"]?.intValue == 1) }
        else { Issue.record("expected success") }
        if case .failure(let error) = AgentReply.read(AgentError.notFound("x").json.data()) { #expect(error.exit == 3) }
        else { Issue.record("expected failure") }
        if case .failure(let error) = AgentReply.read(Data()) { #expect(error.exit == 1) }
        else { Issue.record("expected failure") }
    }

    // MARK: MCP framing

    func reply(_ server: MCPServerCore, _ line: String) throws -> JSONValue {
        try JSONValue.parse(try #require(server.handle(line: line)))
    }

    @Test("initialize echoes the protocol version and names the server")
    func mcpInitialize() throws {
        let server = MCPServerCore { _ in .success([:]) }
        let json = try reply(server, #"{"jsonrpc":"2.0","id":7,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}"#)
        #expect(json["jsonrpc"]?.stringValue == "2.0")
        #expect(json["id"]?.intValue == 7)
        #expect(json["result"]?["protocolVersion"]?.stringValue == "2025-03-26")
        #expect(json["result"]?["serverInfo"]?["name"]?.stringValue == "meal-companion")
        #expect(json["result"]?["capabilities"]?["tools"] != nil)
        // One JSON-RPC message per line.
        #expect(!(server.handle(line: #"{"jsonrpc":"2.0","id":1,"method":"ping"}"#) ?? "\n").contains("\n"))
    }

    @Test("tools/list has one tool per command with schemas and hints")
    func mcpToolsList() throws {
        let server = MCPServerCore { _ in .success([:]) }
        let json = try reply(server, #"{"jsonrpc":"2.0","id":"a","method":"tools/list"}"#)
        let tools = try #require(json["result"]?["tools"]?.arrayValue)
        #expect(json["id"]?.stringValue == "a")
        #expect(tools.compactMap { $0["name"]?.stringValue } == catalog.map(\.toolName))
        #expect(tools.allSatisfy { $0["inputSchema"]?["type"]?.stringValue == "object" })
        let today = tools.first { $0["name"]?.stringValue == "today" }
        #expect(today?["annotations"]?["readOnlyHint"]?.boolValue == true)
    }

    @Test("tools/call forwards stringified arguments and checks required ones")
    func mcpToolsCall() throws {
        let server = MCPServerCore { request in
            .success(["command": .string(request.command), "args": .object(request.args.mapValues(JSONValue.string))])
        }
        let ok = try reply(server, #"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"water_log","arguments":{"ml":250}}}"#)
        #expect(ok["result"]?["isError"]?.boolValue == false)
        let text = try #require(ok["result"]?["content"]?.arrayValue?.first?["text"]?.stringValue)
        let inner = try JSONValue.parse(text)
        #expect(inner["command"]?.stringValue == "water log")
        #expect(inner["args"]?["ml"]?.stringValue == "250")
        let missing = try reply(server, #"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"water_log","arguments":{}}}"#)
        #expect(missing["result"]?["isError"]?.boolValue == true)
    }

    @Test("Notifications get no reply; bad JSON and unknown methods get errors")
    func mcpErrors() throws {
        let server = MCPServerCore { _ in .success([:]) }
        #expect(server.handle(line: #"{"jsonrpc":"2.0","method":"notifications/initialized"}"#) == nil)
        #expect(try reply(server, "{not json")["error"]?["code"]?.intValue == JSONRPC.parseError)
        #expect(try reply(server, #"{"jsonrpc":"2.0","id":9,"method":"nope"}"#)["error"]?["code"]?.intValue == JSONRPC.methodNotFound)
    }

    // MARK: AG-UI SSE

    @Test("SSE frames: multi-line data, comments, CRLF and a final frame without a blank line")
    func sseFrames() {
        let body = ": keep-alive\r\nevent: message\r\ndata: {\"a\":\r\ndata: 1}\r\nretry: 1000\r\n\r\ndata: last"
        let frames = SSEParser.frames(body)
        #expect(frames.count == 2)
        #expect(frames.first?.event == "message")
        #expect(frames.first?.data == "{\"a\":\n1}")
        #expect(frames.last?.data == "last")
    }

    @Test("AG-UI events decode; unknown types are kept, not dropped")
    func aguiDecode() {
        let lines = [
            #"{"type":"RUN_STARTED","threadId":"t","runId":"r"}"#,
            #"{"type":"TEXT_MESSAGE_START","messageId":"m","role":"assistant"}"#,
            #"{"type":"TEXT_MESSAGE_CONTENT","messageId":"m","delta":"Hi"}"#,
            #"{"type":"TEXT_MESSAGE_END","messageId":"m"}"#,
            #"{"type":"CUSTOM_THING","x":1}"#,
            #"{"type":"RUN_FINISHED","threadId":"t","runId":"r"}"#,
        ]
        let events = lines.compactMap(AGUIEvent.decode)
        #expect(events.count == 6)
        #expect(events[2] == .textMessageContent(messageId: "m", delta: "Hi"))
        if case .unknown(let type, _) = events[4] { #expect(type == "CUSTOM_THING") } else { Issue.record("expected unknown") }
        #expect(events.last?.isTerminal == true)
        #expect(AGUIEvent.decode("not json") == nil)
    }

    @Test("An MCP reply can arrive as JSON or as SSE")
    func mcpReplyFormats() throws {
        let body = #"{"jsonrpc":"2.0","id":5,"result":{"ok":true}}"#
        let plain = HTTPResponse(status: 200, headers: ["content-type": "application/json"], body: Data(body.utf8))
        #expect(try MCPHTTPClient.decodeReply(plain, id: 5)["result"]?["ok"]?.boolValue == true)
        let sse = HTTPResponse(status: 200, headers: ["Content-Type": "text/event-stream"],
                               body: Data("event: message\ndata: \(body)\n\n".utf8))
        #expect(try MCPHTTPClient.decodeReply(sse, id: 5)["result"]?["ok"]?.boolValue == true)
        #expect(throws: MealAPIError.self) { try MCPHTTPClient.decodeReply(plain, id: 6) }
    }
}
