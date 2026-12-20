import Foundation
import MealCore
public actor MCPHTTPClient {
    public static let protocolVersion = "2025-06-18"
    private let baseURL: URL, transport: any HTTPTransport, token: @Sendable () throws -> String?
    private var sessionId: String?, nextId = 1, initialized = false
    public init(baseURL: URL, transport: any HTTPTransport, token: @escaping @Sendable () throws -> String?) {
        (self.baseURL, self.transport, self.token) = (baseURL, transport, token)
    }
    public func initialize() async throws -> JSONValue {
        let res = try await rpc("initialize", params: [
            "protocolVersion": .string(Self.protocolVersion), "capabilities": [:],
            "clientInfo": ["name": "meal-companion-native", "version": "1.0"],
        ])
        _ = try await transport.send(try request(["jsonrpc": "2.0", "method": "notifications/initialized"]))
        initialized = true; return res }
    public func listTools() async throws -> [JSONValue] {
        try await ensureInit(); return try await rpc("tools/list", params: [:])["tools"]?.arrayValue ?? [] }
    public func callTool(_ name: String, arguments: JSONValue = [:]) async throws -> JSONValue {
        try await ensureInit()
        let res = try await rpc("tools/call", params: ["name": .string(name), "arguments": arguments])
        let text = res["content"]?.arrayValue?.first { $0["type"]?.stringValue == "text" }?["text"]?.stringValue ?? ""
        if res["isError"]?.boolValue == true {
            if text.contains("not found") || text.contains("Unknown tool") { throw MealAPIError.notDeployed("MCP tool \(name)") }
            throw MealAPIError.http(status: 200, code: "tool_error", message: String(text.prefix(300)))
        }
        return (try? JSONValue.parse(text)) ?? .string(text)
    }
    private func ensureInit() async throws { if !initialized { _ = try await initialize() } }
    private func request(_ body: JSONValue) throws -> URLRequest {
        guard let tok = try token(), !tok.isEmpty else { throw MealAPIError.notSignedIn(.mcp) }
        var req = URLRequest(url: baseURL.appending(path: MealEndpoint.mcp.path)); req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("application/json, text/event-stream", forHTTPHeaderField: "Accept")
        req.setValue("Bearer \(tok)", forHTTPHeaderField: "Authorization")
        req.setValue(Self.protocolVersion, forHTTPHeaderField: "MCP-Protocol-Version")
        if let sessionId { req.setValue(sessionId, forHTTPHeaderField: "Mcp-Session-Id") }
        req.httpBody = body.data(); return req }
    private func rpc(_ method: String, params: JSONValue) async throws -> JSONValue {
        let id = nextId; nextId += 1
        let res = try await transport.send(try request([
            "jsonrpc": "2.0", "id": .number(Double(id)), "method": .string(method), "params": params,
        ]))
        if let sid = res.header("Mcp-Session-Id") { sessionId = sid }
        guard (200..<300).contains(res.status) else {
            throw MealAPIError.http(status: res.status, code: "mcp_http",
                                    message: res.status == 401 ? "MCP token rejected" : "MCP request failed")
        }
        let msg = try Self.decodeReply(res, id: id)
        if let err = msg["error"] {
            throw MealAPIError.http(status: 200, code: "jsonrpc_\(err["code"]?.intValue ?? 0)",
                                    message: err["message"]?.stringValue ?? "MCP error")
        }
        return msg["result"] ?? .null }
    static func decodeReply(_ res: HTTPResponse, id: Int) throws -> JSONValue {
        let text = String(decoding: res.body, as: UTF8.self)
        let list = (res.header("Content-Type") ?? "").contains("text/event-stream")
            ? SSEParser.frames(text).compactMap { try? JSONValue.parse($0.data) } : [try JSONValue.parse(text)]
        guard let msg = list.first(where: { $0["id"]?.intValue == id }) else {
            throw MealAPIError.decoding("no JSON-RPC reply for id \(id)")
        }
        return msg }
}
