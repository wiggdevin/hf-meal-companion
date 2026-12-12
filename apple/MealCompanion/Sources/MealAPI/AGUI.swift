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

/// A structured Coach card extracted from an AG-UI `ACTIVITY_SNAPSHOT` event.
public struct CoachActivityCard: Sendable, Hashable, Codable, Identifiable {
    public struct Item: Sendable, Hashable, Codable, Identifiable {
        public var id: String
        public var label: String
        public var detail: String?
        public var verdict: String?

        public init(id: String = UUID().uuidString.lowercased(), label: String, detail: String? = nil, verdict: String? = nil) {
            self.id = id
            self.label = label
            self.detail = detail
            self.verdict = verdict
        }
    }

    public var id: String
    public var kind: String
    public var title: String
    public var subtitle: String?
    public var badge: String?
    public var macros: MacroTargets?
    public var items: [Item]
    public var quickReplies: [String]
    public var actionLabel: String?
    public var raw: JSONValue

    public init(
        id: String = UUID().uuidString.lowercased(),
        kind: String,
        title: String,
        subtitle: String? = nil,
        badge: String? = nil,
        macros: MacroTargets? = nil,
        items: [Item] = [],
        quickReplies: [String] = [],
        actionLabel: String? = nil,
        raw: JSONValue = .null
    ) {
        self.id = id
        self.kind = kind
        self.title = title
        self.subtitle = subtitle
        self.badge = badge
        self.macros = macros
        self.items = items
        self.quickReplies = quickReplies
        self.actionLabel = actionLabel
        self.raw = raw
    }

    /// Parses `ACTIVITY_SNAPSHOT` `content` (either `{ cards: [...] }` or a single card object).
    public static func parseCards(from content: JSONValue, messageId: String) -> [CoachActivityCard] {
        let rawList: [JSONValue]
        if let cards = content["cards"]?.arrayValue {
            rawList = cards
        } else if content.objectValue != nil {
            rawList = [content]
        } else {
            return []
        }

        var out: [CoachActivityCard] = []
        for (index, card) in rawList.enumerated() {
            out.append(contentsOf: parseOne(card, fallbackId: "\(messageId):\(index)"))
        }
        return out
    }

    private static func parseOne(_ json: JSONValue, fallbackId: String) -> [CoachActivityCard] {
        let cardId = json["id"]?.stringValue ?? json["draftId"]?.stringValue ?? fallbackId
        let kind = json["kind"]?.stringValue ?? inferKind(json)

        switch kind {
        case "quick_replies":
            let options = json["options"]?.arrayValue?.compactMap(\.stringValue) ?? []
            guard !options.isEmpty else { return [] }
            return [CoachActivityCard(
                id: cardId,
                kind: kind,
                title: "Quick replies",
                quickReplies: options,
                raw: json
            )]

        case "next_action_chip":
            let label = json["label"]?.stringValue ?? json["action"]?.stringValue ?? "Next step"
            return [CoachActivityCard(
                id: cardId,
                kind: kind,
                title: label,
                badge: json["action"]?.stringValue,
                quickReplies: [label],
                actionLabel: label,
                raw: json
            )]

        case "food_ideas":
            let ideas = json["ideas"]?.arrayValue ?? []
            return ideas.enumerated().compactMap { idx, idea in
                parseComposedMeal(idea, fallbackId: "\(cardId):idea:\(idx)")
            }

        case "composed_meal":
            return [parseComposedMeal(json, fallbackId: cardId)].compactMap { $0 }

        case "food_search":
            let query = json["query"]?.stringValue ?? "Food search"
            let results = (json["results"]?.arrayValue ?? []).enumerated().map { idx, row -> Item in
                let name = row["name"]?.stringValue ?? "Food"
                let kcalText = row["kcalPer100g"]?.doubleValue.map { "\(Int($0.rounded())) kcal/100g" }
                let status = row["status"]?.stringValue
                let blocked = row["blocked"]?.boolValue == true
                return Item(
                    id: row["foodRefId"]?.stringValue ?? "\(cardId):\(idx)",
                    label: name,
                    detail: [kcalText, status].compactMap { $0 }.joined(separator: " · "),
                    verdict: blocked ? "blocked" : status
                )
            }
            return [CoachActivityCard(
                id: cardId,
                kind: kind,
                title: "Results for “\(query)”",
                subtitle: json["intent"]?.stringValue,
                items: results,
                raw: json
            )]

        case "log_draft", "draft":
            let draftObj = json["draft"] ?? json
            let slot = json["slot"]?.stringValue ?? draftObj["slot"]?.stringValue
            let rawItems = draftObj["items"]?.arrayValue ?? []
            let items = rawItems.enumerated().map { idx, row -> Item in
                let name = row["label"]?.stringValue ?? row["name"]?.stringValue ?? "Item"
                let grams = row["grams"]?.doubleValue.map { "\(Int($0.rounded())) g" }
                let verdict = row["verdict"]?.stringValue ?? row["policy"]?["verdict"]?.stringValue
                return Item(id: "\(cardId):\(idx)", label: name, detail: grams, verdict: verdict)
            }
            let blocked = json["policy"]?["blocked"]?.boolValue == true
            return [CoachActivityCard(
                id: cardId,
                kind: kind,
                title: slot.map { "Meal draft · \($0)" } ?? "Meal draft",
                subtitle: json["policy"]?["reason"]?.stringValue ?? json["localDate"]?.stringValue,
                badge: blocked ? "Blocked" : (json["status"]?.stringValue ?? "Draft"),
                items: items,
                raw: json
            )]

        case "dietary_profile_proposal":
            let label = json["label"]?.stringValue ?? "Dietary rules"
            let dos = (json["do"]?.arrayValue?.compactMap(\.stringValue) ?? []).enumerated().map {
                Item(id: "\(cardId):do:\($0)", label: $1, detail: "Include", verdict: "allowed")
            }
            let donts = (json["dont"]?.arrayValue?.compactMap(\.stringValue) ?? []).enumerated().map {
                Item(id: "\(cardId):dont:\($0)", label: $1, detail: "Avoid", verdict: "blocked")
            }
            return [CoachActivityCard(
                id: cardId,
                kind: kind,
                title: label,
                subtitle: "Proposed food rules",
                items: dos + donts,
                raw: json
            )]

        case "taste_chips_proposal":
            let dislikes = (json["dislikes"]?.arrayValue ?? []).compactMap { $0["label"]?.stringValue }
            let cuisines = (json["cuisines"]?.arrayValue ?? []).compactMap { $0["label"]?.stringValue }
            let items = dislikes.enumerated().map { Item(id: "\(cardId):d:\($0)", label: $1, detail: "Dislike") }
                + cuisines.enumerated().map { Item(id: "\(cardId):c:\($0)", label: $1, detail: "Cuisine") }
            return [CoachActivityCard(
                id: cardId,
                kind: kind,
                title: "Taste preferences",
                subtitle: "Tap in JADAS to confirm",
                items: items,
                raw: json
            )]

        case "chart":
            let title = json["caption"]?.stringValue ?? json["chart"]?.stringValue ?? "Chart"
            let unit = json["unit"]?.stringValue
            let seriesItems = (json["series"]?.arrayValue ?? []).enumerated().map { idx, s -> Item in
                let label = s["label"]?.stringValue ?? "Series"
                let latestY = s["points"]?.arrayValue?.last?["y"]?.doubleValue
                let detail = latestY.map { val in
                    let formatted = val.rounded() == val ? String(Int(val)) : String(format: "%.1f", val)
                    return unit.map { "\(formatted) \($0)" } ?? formatted
                }
                return Item(id: "\(cardId):\(idx)", label: label, detail: detail)
            }
            return [CoachActivityCard(
                id: cardId,
                kind: kind,
                title: title,
                subtitle: json["start"]?.stringValue.flatMap { start in
                    json["end"]?.stringValue.map { "\(start) – \($0)" }
                },
                items: seriesItems,
                raw: json
            )]

        case "ui":
            let root = json["root"] ?? json
            let title = root["title"]?.stringValue ?? root["name"]?.stringValue ?? "Coach card"
            let items = extractUINodeItems(root, prefix: cardId)
            return [CoachActivityCard(
                id: cardId,
                kind: kind,
                title: title,
                items: items,
                raw: json
            )]

        case "suggestion":
            let name = json["name"]?.stringValue ?? "Suggestion"
            let grams = json["grams"]?.doubleValue.map { "\(Int($0.rounded())) g" }
            let verdict = json["verdict"]?.stringValue
            return [CoachActivityCard(
                id: cardId,
                kind: kind,
                title: name,
                subtitle: json["reason"]?.stringValue ?? grams,
                badge: verdict?.capitalized,
                items: grams.map { [Item(id: "\(cardId):0", label: name, detail: $0, verdict: verdict)] } ?? [],
                raw: json
            )]

        case "action":
            let label = json["label"]?.stringValue ?? json["title"]?.stringValue ?? json["type"]?.stringValue ?? "Action"
            return [CoachActivityCard(
                id: cardId,
                kind: kind,
                title: label,
                subtitle: json["description"]?.stringValue ?? json["slot"]?.stringValue,
                actionLabel: label,
                raw: json
            )]

        default:
            let title = json["title"]?.stringValue
                ?? json["label"]?.stringValue
                ?? json["name"]?.stringValue
                ?? json["wish"]?.stringValue
                ?? kind.replacingOccurrences(of: "_", with: " ").capitalized
            let subtitle = json["subtitle"]?.stringValue
                ?? json["summary"]?.stringValue
                ?? json["caption"]?.stringValue
                ?? json["description"]?.stringValue
                ?? json["note"]?.stringValue
            let items = (json["items"]?.arrayValue ?? []).enumerated().compactMap { idx, entry -> Item? in
                if let text = entry.stringValue {
                    return Item(id: "\(cardId):\(idx)", label: text)
                }
                if let label = entry["name"]?.stringValue ?? entry["label"]?.stringValue ?? entry["title"]?.stringValue {
                    return Item(
                        id: "\(cardId):\(idx)",
                        label: label,
                        detail: entry["detail"]?.stringValue ?? entry["value"]?.stringValue,
                        verdict: entry["verdict"]?.stringValue
                    )
                }
                return nil
            }
            return [CoachActivityCard(
                id: cardId,
                kind: kind,
                title: title,
                subtitle: subtitle,
                badge: json["badge"]?.stringValue ?? json["status"]?.stringValue,
                macros: decodeMacros(json["totals"] ?? json["macros"]),
                items: items,
                quickReplies: json["options"]?.arrayValue?.compactMap(\.stringValue) ?? [],
                raw: json
            )]
        }
    }

    private static func inferKind(_ json: JSONValue) -> String {
        if json["wish"] != nil, json["items"] != nil { return "composed_meal" }
        if json["ideas"] != nil { return "food_ideas" }
        if json["options"] != nil { return "quick_replies" }
        if json["draftId"] != nil { return "draft" }
        if json["foodRefId"] != nil, json["verdict"] != nil { return "suggestion" }
        if json["type"] != nil, json["label"] != nil { return "action" }
        return "card"
    }

    private static func parseComposedMeal(_ json: JSONValue, fallbackId: String) -> CoachActivityCard? {
        let wish = json["wish"]?.stringValue ?? "Composed meal"
        let slot = json["slot"]?.stringValue
        let fits = json["fitsTarget"]?.boolValue ?? false
        let fitNote = json["fitNote"]?.stringValue ?? json["incomplete"]?["reason"]?.stringValue
        let rankNote = json["rankNote"]?.stringValue
        let subtitle = [slot, fitNote, rankNote].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
        let items = (json["items"]?.arrayValue ?? []).enumerated().map { idx, row -> Item in
            let name = row["name"]?.stringValue ?? "Food"
            let grams = row["grams"]?.doubleValue.map { "\(Int($0.rounded())) g" }
            let verdict = row["verdict"]?.stringValue
            let swapped = row["insteadOf"]?.stringValue.map { "instead of \($0)" }
            let detail = [grams, swapped].compactMap { $0 }.joined(separator: " · ")
            return Item(id: row["foodRefId"]?.stringValue ?? "\(fallbackId):\(idx)", label: name, detail: detail.isEmpty ? nil : detail, verdict: verdict)
        }
        return CoachActivityCard(
            id: fallbackId,
            kind: "composed_meal",
            title: wish,
            subtitle: subtitle.isEmpty ? nil : subtitle,
            badge: fits ? "Fits target" : nil,
            macros: decodeMacros(json["totals"]),
            items: items,
            raw: json
        )
    }

    private static func decodeMacros(_ json: JSONValue?) -> MacroTargets? {
        guard let json,
              let kcal = json["kcal"]?.doubleValue,
              let protein = json["protein"]?.doubleValue,
              let carbs = json["carbs"]?.doubleValue,
              let fat = json["fat"]?.doubleValue else { return nil }
        let m = MacroTargets(kcal: kcal, protein: protein, carbs: carbs, fat: fat)
        return m.isWellFormed ? m : nil
    }

    private static func extractUINodeItems(_ node: JSONValue, prefix: String) -> [Item] {
        var out: [Item] = []
        if let children = node["children"]?.arrayValue {
            for (idx, child) in children.enumerated() {
                out.append(contentsOf: extractUINodeItems(child, prefix: "\(prefix):\(idx)"))
            }
            return out
        }
        switch node["type"]?.stringValue {
        case "text", "note":
            if let text = node["text"]?.stringValue {
                out.append(Item(id: prefix, label: text, detail: node["eyebrow"]?.stringValue))
            }
        case "meal":
            if let name = node["name"]?.stringValue {
                let kcal = node["kcal"]?.doubleValue.map { "\(Int($0.rounded())) kcal" }
                out.append(Item(id: prefix, label: name, detail: kcal))
            }
        case "food_item":
            if let name = node["name"]?.stringValue {
                let grams = node["grams"]?.doubleValue.map { "\(Int($0.rounded())) g" }
                out.append(Item(id: prefix, label: name, detail: node["detail"]?.stringValue ?? grams))
            }
        case "metric_row":
            for (idx, item) in (node["items"]?.arrayValue ?? []).enumerated() {
                if let label = item["label"]?.stringValue, let val = item["value"]?.stringValue {
                    out.append(Item(id: "\(prefix):\(idx)", label: label, detail: val))
                }
            }
        case "list":
            for (idx, row) in (node["rows"]?.arrayValue ?? []).enumerated() {
                if let title = row["title"]?.stringValue {
                    out.append(Item(id: "\(prefix):\(idx)", label: title, detail: row["trailing"]?.stringValue ?? row["meta"]?.stringValue))
                }
            }
        case "progress":
            for (idx, item) in (node["items"]?.arrayValue ?? []).enumerated() {
                if let nutrient = item["nutrient"]?.stringValue,
                   let val = item["value"]?.doubleValue,
                   let target = item["target"]?.doubleValue {
                    out.append(Item(id: "\(prefix):\(idx)", label: nutrient.capitalized, detail: "\(Int(val.rounded())) / \(Int(target.rounded()))"))
                }
            }
        default:
            break
        }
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
    case activitySnapshot(messageId: String, activityType: String, content: JSONValue, replace: Bool, cards: [CoachActivityCard])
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
        case "ACTIVITY_SNAPSHOT":
            let messageId = s("messageId")
            let activityType = s("activityType")
            let content = json["content"] ?? .null
            let replace = json["replace"]?.boolValue ?? true
            let cards = CoachActivityCard.parseCards(from: content, messageId: messageId.isEmpty ? "activity" : messageId)
            return .activitySnapshot(messageId: messageId, activityType: activityType,
                                     content: content, replace: replace, cards: cards)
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
