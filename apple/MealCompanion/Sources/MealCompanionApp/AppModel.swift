import Foundation
import Observation
import MealCore
import MealAPI
import MealPersistence
import HealthKitBridge
import HarvestUI
@Observable
final class AppModel {
    let companion: CompanionModel
    private var listening = false
    init(environment env: [String: String] = ProcessInfo.processInfo.environment) {
        let secrets: any SecretStore = StoreLocation.isTestStore(environment: env) ? InMemorySecretStore() : KeychainStore()
        companion = CompanionModel(root: StoreLocation.root(environment: env), secrets: secrets, health: HealthProviders.platformDefault())
    }
    func start() async {
        if !listening {
            listening = true
            AgentSocket.listen { [weak self] data in
                guard let self else { return AgentError.unavailable("the app is closing").json.data() }
                return await self.reply(to: data)
            }
        }
        await companion.load(); if companion.isConfigured { await companion.refresh() }
    }
    func reply(to data: Data) async -> Data {
        guard let req = try? JSONDecoder().decode(AgentRequest.self, from: data) else {
            return AgentError.usage("send one JSON object: {\"command\": ..., \"args\": {...}}").json.data()
        }
        do { return AgentReply.ok(try await execute(req)).data() }
        catch let e as AgentError { return e.json.data() }
        catch { return AgentError.invalid(String(describing: error)).json.data() }
    }
    func execute(_ request: AgentRequest) async throws -> JSONValue {
        guard let spec = AgentCatalog.spec(named: request.command) else {
            throw AgentError.usage("unknown command \"\(request.command)\". Run `meal-companion help`")
        }
        let args = AgentArgs(request.args), m = companion
        for p in spec.params where p.required { _ = try args.required(p.name) }
        if ["shopping add", "shopping check", "workout log", "water log"].contains(spec.name), m.accountId == nil {
            throw AgentError.invalid("no account yet: set the server and account in Settings first")
        }
        switch spec.name {
        case "today":
            try await select(args)
            return withMessages([
                "date": .string(m.selectedDay.description), "configured": .bool(m.isConfigured),
                "needsProfile": .bool(m.snapshot.needsProfile || m.targetMacros == nil),
                "dayType": m.dayType.map { .string($0.rawValue) } ?? .null, "targets": try enc(m.targetMacros),
                "plan": try enc(m.snapshot.day?.date == m.selectedDay ? m.snapshot.day : nil), "waterMl": .number(m.waterMl),])
        case "shopping list":
            try await select(args); return withMessages(["list": try enc(m.snapshot.shopping)])
        case "shopping add":
            let name = try args.required("name"); await m.addShoppingItem(name: name, grams: try args.double("grams"))
            return try queued(m, ["name": .string(name)])
        case "shopping check":
            let id = try args.required("id")
            let hits = m.snapshot.shopping?.items.filter { $0.id == id || $0.id.hasPrefix(id) } ?? []
            guard hits.count == 1, let item = hits.first else {
                throw hits.isEmpty ? AgentError.notFound("no shopping line \(id). Run `meal-companion shopping list`")
                    : AgentError.usage("\(id) matches \(hits.count) lines; give more of the id")
            }
            let checked = try args.bool("checked") ?? true; await m.setChecked(item, checked)
            return ["id": .string(item.id), "checked": .bool(checked), "pending": .number(Double(m.pendingCount))]
        case "workout log":
            guard let mod = WorkoutModality(rawValue: try args.required("modality")) else {
                throw AgentError.usage("--modality is one of \(WorkoutModality.allCases.map(\.rawValue).joined(separator: ", "))")
            }
            guard let mins = try args.int("minutes"), (1...1440).contains(mins) else { throw AgentError.usage("--minutes is 1 to 1440") }
            let start = try args.string("start").map { t -> Date in
                guard let d = ISOInstant.date(t) else { throw AgentError.usage("--start is an ISO 8601 time") }; return d }
            let kcal = try args.double("kcal")
            if let kcal, WorkoutValidation.validActiveKcal(kcal) == nil { throw AgentError.usage("--kcal must be between 0 and 10000") }
            await m.logWorkout(modality: mod, minutes: mins, kcal: kcal, start: start)
            return try queued(m, ["modality": .string(mod.rawValue), "minutes": .number(Double(mins))])
        case "dynamic status":
            try await select(args); return withMessages(["dynamic": try enc(m.snapshot.dynamic)])
        case "health sync":
            guard let r = await m.syncHealth() else { throw AgentError.invalid(m.healthStatus ?? "Apple Health sync did not run") }
            return ["uploaded": .bool(r.uploaded), "samples": .number(Double(r.samples)),
                    "workouts": .number(Double(r.workouts)), "deleted": .number(Double(r.deleted))]
        case "water log":
            guard let ml = try args.int("ml"), (1...5000).contains(ml) else { throw AgentError.usage("<ml> is 1 to 5000") }
            await m.logWater(Double(ml)); return try queued(m, ["ml": .number(Double(ml))])
        case "queue clear":
            guard args.confirmed else {
                return ["wouldDrop": .number(Double(m.pendingCount)), "dropped": 0, "hint": "add --yes to drop them"] }
            return ["dropped": .number(Double(await m.clearQueue()))]
        case "status":
            await m.load()
            let signed = Dictionary(uniqueKeysWithValues: SecretKind.allCases.map { ($0.rawValue, JSONValue.bool(m.hasSecret($0))) })
            return ["configured": .bool(m.isConfigured), "server": m.settings.serverURL.map(JSONValue.string) ?? .null,
                    "account": m.accountId.map(JSONValue.string) ?? .null, "signedIn": .object(signed),
                    "pending": .number(Double(m.pendingCount)), "ingestMode": .string(m.ingestMode.rawValue),
                    "healthAvailable": .bool(m.health.isAvailable), "testStore": .bool(StoreLocation.isTestStore())]
        default: throw AgentError.usage("\(spec.name) is not handled by this build")
        }
    }
    private func queued(_ m: CompanionModel, _ extra: [String: JSONValue]) throws -> JSONValue {
        if let err = m.errorText { throw AgentError.invalid(err) }
        return .object(extra.merging(["queued": true, "pending": .number(Double(m.pendingCount))]) { $1 })
    }
    private func select(_ args: AgentArgs) async throws {
        companion.selectedDay = try args.day("date") ?? CalendarDay(Date(), in: .current)
        if companion.isConfigured { await companion.refresh() } else { await companion.load() }
    }
    private func withMessages(_ base: [String: JSONValue]) -> JSONValue {
        var out = base
        if let err = companion.errorText { out["error"] = .string(err) }
        if let note = companion.notice { out["notice"] = .string(note) }
        if !companion.isConfigured { out["notice"] = "Not configured: set the server and account in Settings." }
        return .object(out)
    }
    private func enc<T: Encodable>(_ value: T?) throws -> JSONValue {
        try value.map { try JSONValue.from($0, encoder: ISOInstant.encoder()) } ?? .null }
}
