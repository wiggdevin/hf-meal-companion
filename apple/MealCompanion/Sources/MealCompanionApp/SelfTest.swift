import Foundation
import Synchronization
import MealCore
import MealAPI
import MealPersistence
import HealthKitBridge
nonisolated enum SelfTest {
    private final class Results: Sendable {
        let lines = Mutex<[(String, Bool)]>([])
        func check(_ name: String, _ ok: Bool) { lines.withLock { $0.append((name, ok)) } }
    }
    static func run(environment env: [String: String] = ProcessInfo.processInfo.environment) -> Int32 {
        guard let store = env["APP_STORE"], !store.isEmpty else {
            FileHandle.standardError.write(Data("meal-companion: --selftest needs APP_STORE=<a throwaway folder>\n".utf8))
            return 2 }
        let root = URL(fileURLWithPath: store, isDirectory: true), results = Results(), done = DispatchSemaphore(value: 0)
        Task.detached { await checks(root: root, results); done.signal() }; done.wait()
        let lines = results.lines.withLock { $0 }
        for (name, ok) in lines { print("\(ok ? "PASS" : "FAIL")  \(name)") }
        let failed = lines.filter { !$0.1 }.count
        print("selftest: \(lines.count - failed)/\(lines.count) passed"); return failed == 0 ? 0 : 1 }
    private static func checks(root: URL, _ r: Results) async {
        let day = CalendarDay("2026-12-12")!, start = day.start(in: .gmt).addingTimeInterval(8 * 3600)
        let base = MacroTargets(kcal: 2000, protein: 150, carbs: 200, fat: 67)
        let floors = MacroFloors(kcalMin: 1500, proteinGMin: 120, fatGMin: 40, carbGMin: 100)
        let run = WorkoutRecord(id: "w1", modality: .endurance, start: start, end: start.addingTimeInterval(3600),
                                activeKcal: 600, distanceM: 10_000, source: "fixture")
        func inp(_ e: DynamicEligibility, _ b: MacroTargets? = base) -> LiquidDynamicInput {
            .init(date: day, baseline: b, baselineRevision: 1, floors: floors, eligibility: e, activeEnergyKcal: 900,
                  expectedActiveKcal: 400, dayFraction: 1, workouts: [run], priorWeekAddedKcal: 0,
                  coverage: .init(activityDays: 7, sleepNights: 7, baselineDays: 14))
        }
        let preview = LiquidDynamicCalculator.evaluate(inp(.eligible), policy: .preview)
        r.check("no revision -> needs_profile", LiquidDynamicCalculator.evaluate(inp(.eligible, nil)).status == .needsProfile)
        r.check("medical hold -> held", LiquidDynamicCalculator.evaluate(inp(.medicalHold), policy: .preview).status == .held)
        r.check("unknown eligibility -> held", LiquidDynamicCalculator.evaluate(inp(.unknown), policy: .preview).status == .held)
        r.check("preview keeps protein", preview.status == .preview && preview.delta?.protein == 0
                    && preview.suggested?.protein == base.protein)
        r.check("daily cap holds", (preview.delta?.kcal ?? .infinity) <= LiquidDynamicPolicy.preview.dailyCapKcal + 9)
        r.check("disabled policy changes nothing", LiquidDynamicCalculator.evaluate(inp(.eligible)).delta?.kcal ?? 0 == 0)
        let sample = HealthIngestSample(type: .activeEnergy, value: 12.5, start: start,
                                        end: start.addingTimeInterval(60), vendorSampleId: "hk:fixture:1")
        let v1 = try? JSONValue.from(HealthIngestV2Payload(sentAt: start, timeZone: .gmt, samples: [sample]).v1Envelope(),
                                     encoder: ISOInstant.encoder())
        let first = v1?["samples"]?.arrayValue?.first
        r.check("v1 envelope keys", v1?["source_kind"]?.stringValue == "apple_health_shortcut"
                    && first?["type"]?.stringValue == "active_energy" && first?["unit"]?.stringValue == "kcal")
        let hr: (Double) -> Date = { start.addingTimeInterval($0 * 3600) }
        let segs = [SleepSegment(id: "a", start: hr(-9), end: hr(-5), stage: .core),
                    SleepSegment(id: "b", start: hr(-5), end: hr(-1), stage: .deep),
                    SleepSegment(id: "c", start: hr(-6), end: hr(-5.5), stage: .awake)]
        r.check("sleep merge subtracts awake", abs(SleepIntervalMerger.asleepIntervals(segs).reduce(0) { $0 + $1.minutes } - 450) < 0.01)
        let store = LocalStore(account: "selftest", root: root); _ = try? await store.clearQueue()
        _ = try? await store.enqueue(.init(kind: .water, payload: ["ml": 250]))
        _ = try? await store.enqueue(.init(kind: .water, payload: ["ml": 500]))
        let calls = Mutex(0)
        let rep = try? await store.drain { _ in calls.withLock { $0 += 1 }; return calls.withLock { $0 } == 1 ? .sent : .retry("offline") }
        let left = await store.pending().count
        r.check("queue drains in order and keeps the rest", rep?.sent == 1 && left == 1)
        _ = try? await store.clearQueue(); try? await store.resetAnchors()
        let prov = FixtureHealthProvider(samples: [sample])
        _ = try? await HealthSyncCoordinator(provider: prov, store: store, mode: .v2) { _ in
            throw MealAPIError.transport("offline")
        }.sync(timeZone: .gmt, now: start)
        let anchorNil = await store.anchor(for: HealthAnchorKey.activeEnergy.rawValue, mode: .v2) == nil
        r.check("failed upload keeps anchors empty", anchorNil)
        let uploads = Mutex(0)
        let ok = HealthSyncCoordinator(provider: prov, store: store, mode: .v2) { b in
            uploads.withLock { $0 += 1 }; return HealthIngestResult(accepted: b.samples.count)
        }
        let s1 = try? await ok.sync(timeZone: .gmt, now: start), s2 = try? await ok.sync(timeZone: .gmt, now: start)
        r.check("anchored sync uploads once", s1?.uploaded == true && s2?.uploaded == false && uploads.withLock { $0 } == 1)
        try? await store.resetAnchors()
        let sec = InMemorySecretStore(), a = URL(string: "https://a.example.com")!, b = URL(string: "https://b.example.com")!
        try? sec.write("ingest-fixture", kind: .healthIngest, baseURL: a, account: "selftest")
        r.check("ingest token is not the MCP token", (try? sec.read(.mcp, baseURL: a, account: "selftest")) == nil)
        r.check("origin-scoped secrets stay apart", (try? sec.read(.healthIngest, baseURL: b, account: "selftest")) == nil)
        let mcp = MCPServerCore { _ in .success(["ok": true]) }
        let parse = { (line: String) in mcp.handle(line: line).flatMap { try? JSONValue.parse($0) } }
        let initReq = #"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}"#
        r.check("mcp initialize", parse(initReq)?["result"]?["serverInfo"]?["name"]?.stringValue == "meal-companion")
        let listReq = #"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#
        r.check("mcp tools/list", parse(listReq)?["result"]?["tools"]?.arrayValue?.count == AgentCatalog.all.count)
        r.check("mcp notification gets no reply", mcp.handle(line: #"{"jsonrpc":"2.0","method":"notifications/initialized"}"#) == nil)
    }
}
