import Foundation
import MealCore

// AG-UI 1.0 over Server-Sent Events: one JSON event per `data:` frame (Astra plan §5).

/// One SSE frame.
public struct SSEEvent: Sendable, Hashable {
    public var event: String?
    public var data: String
    public var id: String?
}

/// Incremental SSE decoder (WHATWG rules): feed it lines; a blank line ends a frame.
public struct SSEParser: Sendable {
    private var event: String?
    private var dataLines: [String] = []
    private var id: String?

    public init() {}

    /// Returns a frame when `line` completes one.
    public mutating func feed(_ line: String) -> SSEEvent? {
        if line.isEmpty { return flush() }
        if line.hasPrefix(":") { return nil } // comment / keep-alive
        let field: Substring
        var value: Substring
        if let colon = line.firstIndex(of: ":") {
            field = line[..<colon]
            value = line[line.index(after: colon)...]
            if value.hasPrefix(" ") { value = value.dropFirst() }
        } else {
            field = Substring(line)
            value = ""
        }
        switch field {
        case "event": event = String(value)
        case "data": dataLines.append(String(value))
        case "id": id = String(value)
        default: break // `retry` and unknown fields are ignored
        }
        return nil
    }

    /// Ends the stream: a final frame without a trailing blank line still counts.
    public mutating func finish() -> SSEEvent? { flush() }

    private mutating func flush() -> SSEEvent? {
        defer { event = nil; dataLines = [] }
        guard !dataLines.isEmpty else { return nil }
        return SSEEvent(event: event, data: dataLines.joined(separator: "\n"), id: id)
    }

    /// Splits a whole body into frames (for tests and buffered replies).
    public static func frames(_ text: String) -> [SSEEvent] {
        var parser = SSEParser()
        var out: [SSEEvent] = []
        // "\r\n" is one Character in Swift, so normalise line ends before splitting.
        let normalised = text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        for raw in normalised.split(separator: "\n", omittingEmptySubsequences: false) {
            let line = String(raw)
            if let frame = parser.feed(line) { out.append(frame) }
        }
        if let frame = parser.finish() { out.append(frame) }
        return out
    }
}

/// The AG-UI events the app reads. Anything else decodes as `.unknown` and never fails the run.
public enum AGUIEvent: Sendable, Hashable {
    case runStarted(threadId: String, runId: String, protocolVersion: String?)
    case textMessageStart(messageId: String, role: String?)
    case textMessageContent(messageId: String, delta: String)
    case textMessageEnd(messageId: String)
    case stateSnapshot(JSONValue)
    case stateDelta(JSONValue)
    case toolCallStart(toolCallId: String, name: String)
    case toolCallEnd(toolCallId: String)
    case runFinished(threadId: String, runId: String)
    case runError(message: String, code: String?)
    case unknown(type: String, raw: JSONValue)

    public static func decode(_ data: String) -> AGUIEvent? {
        guard let json = try? JSONValue.parse(data), let type = json["type"]?.stringValue else { return nil }
        let s = { (key: String) in json[key]?.stringValue ?? "" }
        switch type {
        case "RUN_STARTED": return .runStarted(threadId: s("threadId"), runId: s("runId"),
                                               protocolVersion: json["protocolVersion"]?.stringValue)
        case "TEXT_MESSAGE_START": return .textMessageStart(messageId: s("messageId"), role: json["role"]?.stringValue)
        case "TEXT_MESSAGE_CONTENT": return .textMessageContent(messageId: s("messageId"), delta: s("delta"))
        case "TEXT_MESSAGE_END": return .textMessageEnd(messageId: s("messageId"))
        case "STATE_SNAPSHOT": return .stateSnapshot(json["snapshot"] ?? .null)
        case "STATE_DELTA": return .stateDelta(json["delta"] ?? .null)
        case "TOOL_CALL_START": return .toolCallStart(toolCallId: s("toolCallId"), name: s("toolCallName"))
        case "TOOL_CALL_END": return .toolCallEnd(toolCallId: s("toolCallId"))
        case "RUN_FINISHED": return .runFinished(threadId: s("threadId"), runId: s("runId"))
        case "RUN_ERROR": return .runError(message: s("message"), code: json["code"]?.stringValue)
        default: return .unknown(type: type, raw: json)
        }
    }

    public var isTerminal: Bool {
        switch self {
        case .runFinished, .runError: true
        default: false
        }
    }
}

/// AG-UI `RunAgentInput`.
public struct RunAgentInput: Sendable, Hashable, Codable {
    public struct Message: Sendable, Hashable, Codable {
        public var id: String
        public var role: String
        public var content: String

        public init(id: String = UUID().uuidString.lowercased(), role: String, content: String) {
            self.id = id
            self.role = role
            self.content = content
        }
    }

    public var threadId: String
    public var runId: String
    public var state: JSONValue
    public var messages: [Message]
    public var tools: [JSONValue]
    public var context: [JSONValue]
    public var forwardedProps: JSONValue

    public init(threadId: String, runId: String = UUID().uuidString.lowercased(), state: JSONValue = [:],
                messages: [Message], tools: [JSONValue] = [], context: [JSONValue] = [], forwardedProps: JSONValue = [:]) {
        self.threadId = threadId
        self.runId = runId
        self.state = state
        self.messages = messages
        self.tools = tools
        self.context = context
        self.forwardedProps = forwardedProps
    }
}
