import Foundation
import Observation
import MealCore
import MealAPI
import MealPersistence
import HealthKitBridge
import HarvestUI

/// Owns the shared `CompanionModel` and answers agent requests from the socket.
@Observable
final class AppModel {
    let companion: CompanionModel
    private var listening = false

    init(environment: [String: String] = ProcessInfo.processInfo.environment) {
        let root = StoreLocation.root(environment: environment)
        // A test store (APP_STORE) never reads or writes the real Keychain.
        let secrets: any SecretStore = StoreLocation.isTestStore(environment: environment)
            ? InMemorySecretStore() : KeychainStore()
        companion = CompanionModel(root: root, secrets: secrets, health: HealthProviders.platformDefault())
    }

    func start() async {
        if !listening {
            listening = true
            AgentSocket.listen { [weak self] data in
                guard let self else { return AgentError.unavailable("the app is closing").json.data() }
                return await self.reply(to: data)
            }
        }
        await companion.load()
        if companion.isConfigured { await companion.refresh() }
    }

    // MARK: Agent requests

    func reply(to data: Data) async -> Data {
        guard let request = try? JSONDecoder().decode(AgentRequest.self, from: data) else {
            return AgentError.usage("send one JSON object: {\"command\": ..., \"args\": {...}}").json.data()
        }
        do {
            return AgentReply.ok(try await execute(request)).data()
        } catch let error as AgentError {
            return error.json.data()
        } catch {
            return AgentError.invalid(String(describing: error)).json.data()
        }
    }

    func execute(_ request: AgentRequest) async throws -> JSONValue {
        guard let spec = AgentCatalog.spec(named: request.command) else {
            throw AgentError.usage("unknown command \"\(request.command)\". Run `meal-companion help`")
        }
        let args = AgentArgs(request.args)
        for param in spec.params where param.required { _ = try args.required(param.name) }
        let model = companion
        let writes: Set<String> = ["shopping add", "shopping check", "workout log", "water log"]
        if writes.contains(spec.name), model.accountId == nil {
            throw AgentError.invalid("no account yet: set the server and account in Settings first")
        }
        switch spec.name {
        case "today":
            try await select(args)
            var out: [String: JSONValue] = [:]
            out["date"] = .string(model.selectedDay.description)
            out["configured"] = .bool(model.isConfigured)
            out["needsProfile"] = .bool(model.snapshot.needsProfile || model.targetMacros == nil)
            out["dayType"] = model.dayType.map { .string($0.rawValue) } ?? .null
            out["targets"] = try encode(model.targetMacros)
            out["plan"] = try encode(model.snapshot.day?.date == model.selectedDay ? model.snapshot.day : nil)
            out["waterMl"] = .number(model.waterMl)
            return withMessages(out)
        case "shopping list":
            try await select(args)
            return withMessages(["list": try encode(model.snapshot.shopping)])
        case "shopping add":
            let name = try args.required("name")
            await model.addShoppingItem(name: name, grams: try args.double("grams"))
            if let error = model.errorText { throw AgentError.invalid(error) }
            return ["queued": true, "name": .string(name), "pending": .number(Double(model.pendingCount))]
        case "shopping check":
            let id = try args.required("id")
            let matches = model.snapshot.shopping?.items.filter { $0.id == id || $0.id.hasPrefix(id) } ?? []
            guard matches.count == 1, let item = matches.first else {
                throw matches.isEmpty ? AgentError.notFound("no shopping line \(id). Run `meal-companion shopping list`")
                    : AgentError.usage("\(id) matches \(matches.count) lines; give more of the id")
            }
            let checked = try args.bool("checked") ?? true
            await model.setChecked(item, checked)
            return ["id": .string(item.id), "checked": .bool(checked), "pending": .number(Double(model.pendingCount))]
        case "workout log":
            let raw = try args.required("modality")
            guard let modality = WorkoutModality(rawValue: raw) else {
                throw AgentError.usage("--modality is one of \(WorkoutModality.allCases.map(\.rawValue).joined(separator: ", "))")
            }
            guard let minutes = try args.int("minutes"), (1...1440).contains(minutes) else {
                throw AgentError.usage("--minutes is 1 to 1440")
            }
            var start: Date?
            if let text = args.string("start") {
                guard let date = ISOInstant.date(text) else { throw AgentError.usage("--start is an ISO 8601 time") }
                start = date
            }
            let kcal = try args.double("kcal")
            if let kcal, WorkoutValidation.validActiveKcal(kcal) == nil {
                throw AgentError.usage("--kcal must be between 0 and 10000")
            }
            await model.logWorkout(modality: modality, minutes: minutes, kcal: kcal, start: start)
            if let error = model.errorText { throw AgentError.invalid(error) }
            return ["queued": true, "modality": .string(modality.rawValue), "minutes": .number(Double(minutes)),
                    "pending": .number(Double(model.pendingCount))]
        case "dynamic status":
            try await select(args)
            return withMessages(["dynamic": try encode(model.snapshot.dynamic)])
        case "health sync":
            guard let report = await model.syncHealth() else {
                throw AgentError.invalid(model.healthStatus ?? "Apple Health sync did not run")
            }
            return ["uploaded": .bool(report.uploaded), "samples": .number(Double(report.samples)),
                    "workouts": .number(Double(report.workouts)), "deleted": .number(Double(report.deleted))]
        case "water log":
            guard let ml = try args.int("ml"), (1...5000).contains(ml) else { throw AgentError.usage("<ml> is 1 to 5000") }
            await model.logWater(Double(ml))
            return ["queued": true, "ml": .number(Double(ml)), "pending": .number(Double(model.pendingCount))]
        case "queue clear":
            guard args.confirmed else {
                return ["wouldDrop": .number(Double(model.pendingCount)), "dropped": 0,
                        "hint": "add --yes to drop them"]
            }
            return ["dropped": .number(Double(await model.clearQueue()))]
        case "status":
            await model.load()
            return [
                "configured": .bool(model.isConfigured),
                "server": model.settings.serverURL.map(JSONValue.string) ?? .null,
                "account": model.accountId.map(JSONValue.string) ?? .null,
                "signedIn": .object(Dictionary(uniqueKeysWithValues: SecretKind.allCases.map { ($0.rawValue, .bool(model.hasSecret($0))) })),
                "pending": .number(Double(model.pendingCount)),
                "ingestMode": .string(model.ingestMode.rawValue),
                "healthAvailable": .bool(model.health.isAvailable),
                "testStore": .bool(StoreLocation.isTestStore()),
            ]
        default:
            throw AgentError.usage("\(spec.name) is not handled by this build")
        }
    }

    private func select(_ args: AgentArgs) async throws {
        if let day = try args.day("date") { companion.selectedDay = day }
        else { companion.selectedDay = CalendarDay(Date(), in: .current) }
        if companion.isConfigured { await companion.refresh() } else { await companion.load() }
    }

    /// Adds the model's last error and notice, so an agent sees why data is missing.
    private func withMessages(_ base: [String: JSONValue]) -> JSONValue {
        var out = base
        if let error = companion.errorText { out["error"] = .string(error) }
        if let notice = companion.notice { out["notice"] = .string(notice) }
        if !companion.isConfigured { out["notice"] = "Not configured: set the server and account in Settings." }
        return .object(out)
    }

    private func encode<T: Encodable>(_ value: T?) throws -> JSONValue {
        guard let value else { return .null }
        return try JSONValue.from(value, encoder: ISOInstant.encoder())
    }
}
