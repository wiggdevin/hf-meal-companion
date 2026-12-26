import Foundation
import MealCore
public struct SSEEvent: Sendable, Hashable {
    public var event: String?
    public var data: String
    public var id: String? }
public struct SSEParser: Sendable {
    private var event: String?, dataLines: [String] = [], id: String?
    public init() {}
    public mutating func feed(_ line: String) -> SSEEvent? {
        if line.isEmpty { return flush() }
        if line.hasPrefix(":") { return nil }
        let (field, raw): (Substring, Substring) = line.firstIndex(of: ":")
            .map { (line[..<$0], line[line.index(after: $0)...]) } ?? (Substring(line), "")
        let val = raw.hasPrefix(" ") ? raw.dropFirst() : raw
        if field == "event" { event = String(val) }
        else if field == "data" { dataLines.append(String(val)) }
        else if field == "id" { id = String(val) }
        return nil }
    public mutating func finish() -> SSEEvent? { flush() }
    private mutating func flush() -> SSEEvent? {
        defer { event = nil; dataLines = [] }
        return dataLines.isEmpty ? nil : SSEEvent(event: event, data: dataLines.joined(separator: "\n"), id: id)
    }
    public static func frames(_ text: String) -> [SSEEvent] {
        var p = SSEParser(), out: [SSEEvent] = []
        let norm = text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        for raw in norm.split(separator: "\n", omittingEmptySubsequences: false) { if let f = p.feed(String(raw)) { out.append(f) } }
        if let f = p.finish() { out.append(f) }; return out }
}
public struct CoachActivityCard: Sendable, Hashable, Codable, Identifiable {
    public struct Item: Sendable, Hashable, Codable, Identifiable {
        public var id: String, label: String, detail: String?, verdict: String?
        public init(id: String = UUID().uuidString.lowercased(), label: String, detail: String? = nil, verdict: String? = nil) {
            (self.id, self.label, self.detail, self.verdict) = (id, label, detail, verdict)
        }
    }
    public var id: String, kind: String, title: String, subtitle: String?, badge: String?, macros: MacroTargets?
    public var items: [Item], quickReplies: [String], actionLabel: String?, raw: JSONValue
    public init(id: String = UUID().uuidString.lowercased(), kind: String, title: String, subtitle: String? = nil,
                badge: String? = nil, macros: MacroTargets? = nil, items: [Item] = [], quickReplies: [String] = [],
                actionLabel: String? = nil, raw: JSONValue = .null) {
        self.id = id; self.kind = kind; self.title = title; self.subtitle = subtitle; self.badge = badge
        self.macros = macros; self.items = items; self.quickReplies = quickReplies; self.actionLabel = actionLabel; self.raw = raw }
    public static func parseCards(from content: JSONValue, messageId: String) -> [CoachActivityCard] {
        let list = content["cards"]?.arrayValue ?? (content.objectValue != nil ? [content] : [])
        return list.enumerated().flatMap { parseOne($0.element, fallbackId: "\(messageId):\($0.offset)") }
    }
    private static func parseOne(_ j: JSONValue, fallbackId: String) -> [CoachActivityCard] {
        let cid = firstStr(j, ["id", "draftId"]) ?? fallbackId, kind = j["kind"]?.stringValue ?? inferKind(j)
        switch kind {
        case "quick_replies":
            let opts = strs(j, "options"); return opts.isEmpty ? [] : [card(cid, kind, "Quick replies", replies: opts, raw: j)]
        case "next_action_chip":
            let lbl = firstStr(j, ["label", "action"]) ?? "Next step"
            return [card(cid, kind, lbl, badge: j["action"]?.stringValue, replies: [lbl], action: lbl, raw: j)]
        case "food_ideas":
            return (j["ideas"]?.arrayValue ?? []).enumerated().compactMap { parseMeal($0.element, "\(cid):idea:\($0.offset)") }
        case "composed_meal": return [parseMeal(j, cid)].compactMap { $0 }
        case "food_search":
            let items = mapItems(j["results"]?.arrayValue) { i, r in
                let st = r["status"]?.stringValue, blk = r["blocked"]?.boolValue == true
                return Item(id: r["foodRefId"]?.stringValue ?? "\(cid):\(i)", label: r["name"]?.stringValue ?? "Food",
                            detail: join([r["kcalPer100g"]?.doubleValue.map { "\(Int($0.rounded())) kcal/100g" }, st]),
                            verdict: blk ? "blocked" : st)
            }
            return [card(cid, kind, "Results for “\(j["query"]?.stringValue ?? "Food search")”",
                         sub: j["intent"]?.stringValue, items: items, raw: j)]
        case "log_draft", "draft":
            let d = j["draft"] ?? j, slot = j["slot"]?.stringValue ?? d["slot"]?.stringValue
            let items = mapItems(d["items"]?.arrayValue) { i, r in
                Item(id: "\(cid):\(i)", label: firstStr(r, ["label", "name"]) ?? "Item",
                     detail: grams(r["grams"]), verdict: r["verdict"]?.stringValue ?? r["policy"]?["verdict"]?.stringValue)
            }
            let badge = j["policy"]?["blocked"]?.boolValue == true ? "Blocked" : (j["status"]?.stringValue ?? "Draft")
            return [card(cid, kind, slot.map { "Meal draft · \($0)" } ?? "Meal draft",
                         sub: j["policy"]?["reason"]?.stringValue ?? j["localDate"]?.stringValue, badge: badge, items: items, raw: j)]
        case "dietary_profile_proposal":
            let items = strs(j, "do").enumerated().map { Item(id: "\(cid):do:\($0)", label: $1, detail: "Include", verdict: "allowed") }
                + strs(j, "dont").enumerated().map { Item(id: "\(cid):dont:\($0)", label: $1, detail: "Avoid", verdict: "blocked") }
            return [card(cid, kind, j["label"]?.stringValue ?? "Dietary rules", sub: "Proposed food rules", items: items, raw: j)]
        case "taste_chips_proposal":
            let items = labeled(j, "dislikes", "Dislike", "\(cid):d") + labeled(j, "cuisines", "Cuisine", "\(cid):c")
            return [card(cid, kind, "Taste preferences", sub: "Tap in JADOS to confirm", items: items, raw: j)]
        case "chart":
            let unit = j["unit"]?.stringValue
            let items = mapItems(j["series"]?.arrayValue) { i, s in
                let detail = s["points"]?.arrayValue?.last?["y"]?.doubleValue.map { v in
                    let f = v.rounded() == v ? String(Int(v)) : String(format: "%.1f", v); return unit.map { "\(f) \($0)" } ?? f }
                return Item(id: "\(cid):\(i)", label: s["label"]?.stringValue ?? "Series", detail: detail)
            }
            let sub = j["start"]?.stringValue.flatMap { s in j["end"]?.stringValue.map { "\(s) – \($0)" } }
            return [card(cid, kind, firstStr(j, ["caption", "chart"]) ?? "Chart", sub: sub, items: items, raw: j)]
        case "ui":
            let root = j["root"] ?? j
            return [card(cid, kind, firstStr(root, ["title", "name"]) ?? "Coach card", items: uiItems(root, prefix: cid), raw: j)]
        case "suggestion":
            let name = j["name"]?.stringValue ?? "Suggestion", g = grams(j["grams"]), v = j["verdict"]?.stringValue
            return [card(cid, kind, name, sub: j["reason"]?.stringValue ?? g, badge: v?.capitalized,
                         items: g.map { [Item(id: "\(cid):0", label: name, detail: $0, verdict: v)] } ?? [], raw: j)]
        case "action":
            let lbl = firstStr(j, ["label", "title", "type"]) ?? "Action"
            return [card(cid, kind, lbl, sub: firstStr(j, ["description", "slot"]), action: lbl, raw: j)]
        default:
            let items = mapItems(j["items"]?.arrayValue) { i, e in
                if let t = e.stringValue { return Item(id: "\(cid):\(i)", label: t) }
                return firstStr(e, ["name", "label", "title"]).map {
                    Item(id: "\(cid):\(i)", label: $0, detail: firstStr(e, ["detail", "value"]), verdict: e["verdict"]?.stringValue)
                }
            }
            let title = firstStr(j, ["title", "label", "name", "wish"]) ?? kind.replacingOccurrences(of: "_", with: " ").capitalized
            return [card(cid, kind, title, sub: firstStr(j, ["subtitle", "summary", "caption", "description", "note"]),
                         badge: firstStr(j, ["badge", "status"]), macros: decodeMacros(j["totals"] ?? j["macros"]),
                         items: items, replies: strs(j, "options"), raw: j)] }
    }
    private static func card(_ id: String, _ kind: String, _ title: String, sub: String? = nil, badge: String? = nil,
                             macros: MacroTargets? = nil, items: [Item] = [], replies: [String] = [],
                             action: String? = nil, raw: JSONValue) -> CoachActivityCard {
        .init(id: id, kind: kind, title: title, subtitle: sub, badge: badge, macros: macros,
              items: items, quickReplies: replies, actionLabel: action, raw: raw)
    }
    private static func grams(_ v: JSONValue?) -> String? { v?.doubleValue.map { "\(Int($0.rounded())) g" } }
    private static func strs(_ j: JSONValue, _ key: String) -> [String] { j[key]?.arrayValue?.compactMap(\.stringValue) ?? [] }
    private static func firstStr(_ j: JSONValue, _ keys: [String]) -> String? { keys.lazy.compactMap { j[$0]?.stringValue }.first }
    private static func join(_ parts: [String?]) -> String { parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ") }
    private static func mapItems(_ arr: [JSONValue]?, _ f: (Int, JSONValue) -> Item?) -> [Item] {
        (arr ?? []).enumerated().compactMap { f($0.offset, $0.element) }
    }
    private static func labeled(_ j: JSONValue, _ key: String, _ detail: String, _ prefix: String) -> [Item] {
        (j[key]?.arrayValue ?? []).compactMap { $0["label"]?.stringValue }.enumerated()
            .map { Item(id: "\(prefix):\($0)", label: $1, detail: detail) }
    }
    private static func inferKind(_ j: JSONValue) -> String {
        if j["wish"] != nil, j["items"] != nil { return "composed_meal" }
        if j["ideas"] != nil { return "food_ideas" }; if j["options"] != nil { return "quick_replies" }
        if j["draftId"] != nil { return "draft" }; if j["foodRefId"] != nil, j["verdict"] != nil { return "suggestion" }
        return (j["type"] != nil && j["label"] != nil) ? "action" : "card" }
    private static func parseMeal(_ j: JSONValue, _ fallbackId: String) -> CoachActivityCard? {
        let sub = join([j["slot"]?.stringValue, j["fitNote"]?.stringValue ?? j["incomplete"]?["reason"]?.stringValue,
                        j["rankNote"]?.stringValue])
        let items = mapItems(j["items"]?.arrayValue) { i, r in
            let d = join([grams(r["grams"]), r["insteadOf"]?.stringValue.map { "instead of \($0)" }])
            return Item(id: r["foodRefId"]?.stringValue ?? "\(fallbackId):\(i)", label: r["name"]?.stringValue ?? "Food",
                        detail: d.isEmpty ? nil : d, verdict: r["verdict"]?.stringValue)
        }
        return card(fallbackId, "composed_meal", j["wish"]?.stringValue ?? "Composed meal", sub: sub.isEmpty ? nil : sub,
                    badge: j["fitsTarget"]?.boolValue == true ? "Fits target" : nil,
                    macros: decodeMacros(j["totals"]), items: items, raw: j)
    }
    private static func decodeMacros(_ j: JSONValue?) -> MacroTargets? {
        guard let j, let k = j["kcal"]?.doubleValue, let p = j["protein"]?.doubleValue,
              let c = j["carbs"]?.doubleValue, let f = j["fat"]?.doubleValue else { return nil }
        let m = MacroTargets(kcal: k, protein: p, carbs: c, fat: f); return m.isWellFormed ? m : nil }
    private static func uiItems(_ node: JSONValue, prefix: String) -> [Item] {
        if let kids = node["children"]?.arrayValue {
            return kids.enumerated().flatMap { uiItems($0.element, prefix: "\(prefix):\($0.offset)") } }
        switch node["type"]?.stringValue {
        case "text", "note":
            return node["text"]?.stringValue.map { [Item(id: prefix, label: $0, detail: node["eyebrow"]?.stringValue)] } ?? []
        case "meal":
            return node["name"]?.stringValue.map { [Item(id: prefix, label: $0,
                detail: node["kcal"]?.doubleValue.map { "\(Int($0.rounded())) kcal" })] } ?? []
        case "food_item":
            return node["name"]?.stringValue.map {
                [Item(id: prefix, label: $0, detail: node["detail"]?.stringValue ?? grams(node["grams"]))] } ?? []
        case "metric_row":
            return mapItems(node["items"]?.arrayValue) { i, it in
                guard let l = it["label"]?.stringValue, let v = it["value"]?.stringValue else { return nil }
                return Item(id: "\(prefix):\(i)", label: l, detail: v)
            }
        case "question":
            return (node["ask"]?.stringValue.map { [Item(id: prefix, label: $0)] } ?? [])
                + strs(node, "options").enumerated().map { Item(id: "\(prefix):\($0.offset)", label: $0.element) }
        case "list":
            return mapItems(node["rows"]?.arrayValue) { i, r in
                r["title"]?.stringValue.map { Item(id: "\(prefix):\(i)", label: $0, detail: firstStr(r, ["trailing", "meta"])) }
            }
        case "progress":
            return mapItems(node["items"]?.arrayValue) { i, it in
                guard let n = it["nutrient"]?.stringValue, let v = it["value"]?.doubleValue,
                      let t = it["target"]?.doubleValue else { return nil }
                return Item(id: "\(prefix):\(i)", label: n.capitalized, detail: "\(Int(v.rounded())) / \(Int(t.rounded()))")
            }
        default: return [] }
    }
}
public enum AGUIEvent: Sendable, Hashable {
    case runStarted(threadId: String, runId: String, protocolVersion: String?)
    case textMessageStart(messageId: String, role: String?), textMessageContent(messageId: String, delta: String)
    case textMessageEnd(messageId: String), stateSnapshot(JSONValue), stateDelta(JSONValue)
    case activitySnapshot(messageId: String, activityType: String, content: JSONValue, replace: Bool, cards: [CoachActivityCard])
    case toolCallStart(toolCallId: String, name: String), toolCallEnd(toolCallId: String)
    case runFinished(threadId: String, runId: String), runError(message: String, code: String?)
    case unknown(type: String, raw: JSONValue)
    public static func decode(_ data: String) -> AGUIEvent? {
        guard let j = try? JSONValue.parse(data), let type = j["type"]?.stringValue else { return nil }
        let s = { (k: String) in j[k]?.stringValue ?? "" }
        switch type {
        case "RUN_STARTED":
            return .runStarted(threadId: s("threadId"), runId: s("runId"), protocolVersion: j["protocolVersion"]?.stringValue)
        case "TEXT_MESSAGE_START": return .textMessageStart(messageId: s("messageId"), role: j["role"]?.stringValue)
        case "TEXT_MESSAGE_CONTENT": return .textMessageContent(messageId: s("messageId"), delta: s("delta"))
        case "TEXT_MESSAGE_END": return .textMessageEnd(messageId: s("messageId"))
        case "STATE_SNAPSHOT": return .stateSnapshot(j["snapshot"] ?? .null)
        case "STATE_DELTA": return .stateDelta(j["delta"] ?? .null)
        case "ACTIVITY_SNAPSHOT":
            let mid = s("messageId"), content = j["content"] ?? .null
            return .activitySnapshot(messageId: mid, activityType: s("activityType"), content: content,
                                     replace: j["replace"]?.boolValue ?? true,
                                     cards: CoachActivityCard.parseCards(from: content, messageId: mid.isEmpty ? "activity" : mid))
        case "TOOL_CALL_START": return .toolCallStart(toolCallId: s("toolCallId"), name: s("toolCallName"))
        case "TOOL_CALL_END": return .toolCallEnd(toolCallId: s("toolCallId"))
        case "RUN_FINISHED": return .runFinished(threadId: s("threadId"), runId: s("runId"))
        case "RUN_ERROR": return .runError(message: s("message"), code: j["code"]?.stringValue)
        default: return .unknown(type: type, raw: j)
        }
    }
    public var isTerminal: Bool { if case .runFinished = self { true } else if case .runError = self { true } else { false } }
}
public struct RunAgentInput: Sendable, Hashable, Codable {
    public struct Message: Sendable, Hashable, Codable {
        public var id: String, role: String, content: String
        public init(id: String = UUID().uuidString.lowercased(), role: String, content: String) {
            (self.id, self.role, self.content) = (id, role, content)
        }
    }
    public var threadId: String, runId: String, state: JSONValue, messages: [Message]
    public var tools: [JSONValue], context: [JSONValue], forwardedProps: JSONValue
    public init(threadId: String, runId: String = UUID().uuidString.lowercased(), state: JSONValue = [:],
                messages: [Message], tools: [JSONValue] = [], context: [JSONValue] = [], forwardedProps: JSONValue = [:]) {
        self.threadId = threadId; self.runId = runId; self.state = state; self.messages = messages
        self.tools = tools; self.context = context; self.forwardedProps = forwardedProps }
}
