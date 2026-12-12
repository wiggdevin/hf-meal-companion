import Foundation
import MealCore

/// A client for the server's streamable-HTTP MCP endpoint (`/api/mcp`, Bearer MCP token).
/// It accepts both a JSON reply and an SSE reply, and carries `Mcp-Session-Id` when the server sets one.
public actor MCPHTTPClient {
    public static let protocolVersion = "2025-06-18"
    private let baseURL: URL
    private let transport: any HTTPTransport
    private let token: @Sendable () throws -> String?
    private var sessionId: String?
    private var nextId = 1
    private var initialized = false

    public init(baseURL: URL, transport: any HTTPTransport, token: @escaping @Sendable () throws -> String?) {
        self.baseURL = baseURL
        self.transport = transport
        self.token = token
    }

    public func initialize() async throws -> JSONValue {
        let result = try await rpc("initialize", params: [
            "protocolVersion": .string(Self.protocolVersion),
            "capabilities": [:],
            "clientInfo": ["name": "meal-companion-native", "version": "1.0"],
        ])
        try await notify("notifications/initialized")
        initialized = true
        return result
    }

    public func listTools() async throws -> [JSONValue] {
        try await ensureInitialized()
        return try await rpc("tools/list", params: [:])["tools"]?.arrayValue ?? []
    }

    /// Calls a tool and returns its first text content parsed as JSON (or as a string).
    public func callTool(_ name: String, arguments: JSONValue = [:]) async throws -> JSONValue {
        try await ensureInitialized()
        let result = try await rpc("tools/call", params: ["name": .string(name), "arguments": arguments])
        let text = result["content"]?.arrayValue?.first { $0["type"]?.stringValue == "text" }?["text"]?.stringValue ?? ""
        if result["isError"]?.boolValue == true {
            if text.contains("not found") || text.contains("Unknown tool") { throw MealAPIError.notDeployed("MCP tool \(name)") }
            throw MealAPIError.http(status: 200, code: "tool_error", message: String(text.prefix(300)))
        }
        return (try? JSONValue.parse(text)) ?? .string(text)
    }

    private func ensureInitialized() async throws {
        if !initialized { _ = try await initialize() }
    }

    private func request(_ body: JSONValue) throws -> URLRequest {
        guard let token = try token(), !token.isEmpty else { throw MealAPIError.notSignedIn(.mcp) }
        var request = URLRequest(url: baseURL.appending(path: MealEndpoint.mcp.path))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json, text/event-stream", forHTTPHeaderField: "Accept")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue(Self.protocolVersion, forHTTPHeaderField: "MCP-Protocol-Version")
        if let sessionId { request.setValue(sessionId, forHTTPHeaderField: "Mcp-Session-Id") }
        request.httpBody = body.data()
        return request
    }

    private func notify(_ method: String) async throws {
        _ = try await transport.send(try request(["jsonrpc": "2.0", "method": .string(method)]))
    }

    private func rpc(_ method: String, params: JSONValue) async throws -> JSONValue {
        let id = nextId
        nextId += 1
        let response = try await transport.send(try request([
            "jsonrpc": "2.0", "id": .number(Double(id)), "method": .string(method), "params": params,
        ]))
        if let session = response.header("Mcp-Session-Id") { sessionId = session }
        guard (200..<300).contains(response.status) else {
            if response.status == 401 { throw MealAPIError.http(status: 401, code: "unauthorized", message: "MCP token rejected") }
            throw MealAPIError.http(status: response.status, code: "mcp_http", message: "MCP request failed")
        }
        let message = try Self.decodeReply(response, id: id)
        if let error = message["error"] {
            throw MealAPIError.http(status: 200, code: "jsonrpc_\(error["code"]?.intValue ?? 0)",
                                    message: error["message"]?.stringValue ?? "MCP error")
        }
        return message["result"] ?? .null
    }

    /// A reply is plain JSON or an SSE stream whose `data:` frames carry JSON-RPC messages.
    static func decodeReply(_ response: HTTPResponse, id: Int) throws -> JSONValue {
        let text = String(decoding: response.body, as: UTF8.self)
        let isSSE = (response.header("Content-Type") ?? "").contains("text/event-stream")
        let candidates: [JSONValue] = isSSE
            ? SSEParser.frames(text).compactMap { try? JSONValue.parse($0.data) }
            : [try JSONValue.parse(text)]
        guard let message = candidates.first(where: { $0["id"]?.intValue == id }) else {
            throw MealAPIError.decoding("no JSON-RPC reply for id \(id)")
        }
        return message
    }
}
