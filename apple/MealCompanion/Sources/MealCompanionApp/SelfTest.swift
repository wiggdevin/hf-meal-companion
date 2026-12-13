import Foundation
import Synchronization
import MealCore
import MealAPI
import MealPersistence
import HealthKitBridge

/// `meal-companion --selftest`: checks the calculator, the HealthKit payload, the offline queue,
/// health anchors and the MCP framing against a throwaway store. It refuses to run without
/// APP_STORE so it can never touch the real store or Keychain. Numbers are synthetic fixtures.
nonisolated enum SelfTest {
    private final class Results: Sendable {
        let lines = Mutex<[(String, Bool)]>([])
        func check(_ name: String, _ ok: Bool) { lines.withLock { $0.append((name, ok)) } }
    }

    static func run(environment: [String: String] = ProcessInfo.processInfo.environment) -> Int32 {
        guard let store = environment["APP_STORE"], !store.isEmpty else {
            FileHandle.standardError.write(Data("meal-companion: --selftest needs APP_STORE=<a throwaway folder>\n".utf8))
            return 2
        }
        let root = URL(fileURLWithPath: store, isDirectory: true)
        let results = Results()
        let done = DispatchSemaphore(value: 0)
        Task.detached {
            await checks(root: root, results)
            done.signal()
        }
        done.wait()
        let lines = results.lines.withLock { $0 }
        for (name, ok) in lines { print("\(ok ? "PASS" : "FAIL")  \(name)") }
        let failed = lines.filter { !$0.1 }.count
        print("selftest: \(lines.count - failed)/\(lines.count) passed")
        return failed == 0 ? 0 : 1
    }

    private static func checks(root: URL, _ r: Results) async {
        let day = CalendarDay("2026-12-12")!
        let baseline = MacroTargets(kcal: 2000, protein: 150, carbs: 200, fat: 67)
        let floors = MacroFloors(kcalMin: 1500, proteinGMin: 120, fatGMin: 40, carbGMin: 100)
        let start = day.start(in: .gmt).addingTimeInterval(8 * 3600)
        let run = WorkoutRecord(id: "w1", modality: .endurance, start: start, end: start.addingTimeInterval(3600),
                                activeKcal: 600, distanceM: 10_000, source: "fixture")
        func input(_ eligibility: DynamicEligibility, baseline: MacroTargets? = baseline) -> LiquidDynamicInput {
            LiquidDynamicInput(date: day, baseline: baseline, baselineRevision: 1, floors: floors, eligibility: eligibility,
                               activeEnergyKcal: 900, expectedActiveKcal: 400, dayFraction: 1, workouts: [run],
                               priorWeekAddedKcal: 0, coverage: .init(activityDays: 7, sleepNights: 7, baselineDays: 14))
        }

        // Calculator
        r.check("no revision -> needs_profile", LiquidDynamicCalculator.evaluate(input(.eligible, baseline: nil)).status == .needsProfile)
        r.check("medical hold -> held", LiquidDynamicCalculator.evaluate(input(.medicalHold), policy: .preview).status == .held)
        r.check("unknown eligibility -> held", LiquidDynamicCalculator.evaluate(input(.unknown), policy: .preview).status == .held)
        let preview = LiquidDynamicCalculator.evaluate(input(.eligible), policy: .preview)
        r.check("preview keeps protein", preview.status == .preview && preview.delta?.protein == 0
                    && preview.suggested?.protein == baseline.protein)
        r.check("daily cap holds", (preview.delta?.kcal ?? .infinity) <= LiquidDynamicPolicy.preview.dailyCapKcal + 9)
        r.check("disabled policy changes nothing", LiquidDynamicCalculator.evaluate(input(.eligible)).delta?.kcal ?? 0 == 0)

        // HealthKit payload
        let sample = HealthIngestSample(type: .activeEnergy, value: 12.5, start: start, end: start.addingTimeInterval(60),
                                        vendorSampleId: "hk:fixture:1")
        let payload = HealthIngestV2Payload(sentAt: start, timeZone: .gmt, samples: [sample], workouts: [], deleted: [])
        let v1 = try? JSONValue.from(payload.v1Envelope(), encoder: ISOInstant.encoder())
        r.check("v1 envelope keys", v1?["source_kind"]?.stringValue == "apple_health_shortcut"
                    && v1?["samples"]?.arrayValue?.first?["type"]?.stringValue == "active_energy"
                    && v1?["samples"]?.arrayValue?.first?["unit"]?.stringValue == "kcal")
        let segments = [SleepSegment(id: "a", start: start.addingTimeInterval(-9 * 3600), end: start.addingTimeInterval(-5 * 3600), stage: .core),
                        SleepSegment(id: "b", start: start.addingTimeInterval(-5 * 3600), end: start.addingTimeInterval(-1 * 3600), stage: .deep),
                        SleepSegment(id: "c", start: start.addingTimeInterval(-6 * 3600), end: start.addingTimeInterval(-5.5 * 3600), stage: .awake)]
        let asleep = SleepIntervalMerger.asleepIntervals(segments).reduce(0) { $0 + $1.minutes }
        r.check("sleep merge subtracts awake", abs(asleep - 450) < 0.01)

        // Offline queue
        let store = LocalStore(account: "selftest", root: root)
        _ = try? await store.clearQueue()
        _ = try? await store.enqueue(PendingMutation(kind: .water, payload: ["ml": 250]))
        _ = try? await store.enqueue(PendingMutation(kind: .water, payload: ["ml": 500]))
        let calls = Mutex(0)
        let report = try? await store.drain { _ in
            calls.withLock { $0 += 1 }
            return calls.withLock { $0 } == 1 ? .sent : .retry("offline")
        }
        let left = await store.pending().count
        r.check("queue drains in order and keeps the rest", report?.sent == 1 && left == 1)
        _ = try? await store.clearQueue()

        // Health anchors are saved only after an accepted upload
        try? await store.resetAnchors()
        let provider = FixtureHealthProvider(samples: [sample])
        let failing = HealthSyncCoordinator(provider: provider, store: store, mode: .v2) { _ in
            throw MealAPIError.transport("offline")
        }
        _ = try? await failing.sync(timeZone: .gmt, now: start)
        r.check("failed upload keeps anchors empty",
                await store.anchor(for: HealthAnchorKey.activeEnergy.rawValue, mode: .v2) == nil)
        let uploads = Mutex(0)
        let ok = HealthSyncCoordinator(provider: provider, store: store, mode: .v2) { batch in
            uploads.withLock { $0 += 1 }
            return HealthIngestResult(accepted: batch.samples.count)
        }
        let first = try? await ok.sync(timeZone: .gmt, now: start)
        let second = try? await ok.sync(timeZone: .gmt, now: start)
        r.check("anchored sync uploads once", first?.uploaded == true && second?.uploaded == false && uploads.withLock { $0 } == 1)
        try? await store.resetAnchors()

        // Secrets stay apart across kinds and server origins
        let secrets = InMemorySecretStore()
        let originA = URL(string: "https://a.example.com")!
        let originB = URL(string: "https://b.example.com")!
        try? secrets.write("ingest-fixture", kind: .healthIngest, baseURL: originA, account: "selftest")
        r.check("ingest token is not the MCP token",
                (try? secrets.read(.mcp, baseURL: originA, account: "selftest")) == nil)
        r.check("origin-scoped secrets stay apart",
                (try? secrets.read(.healthIngest, baseURL: originB, account: "selftest")) == nil)

        // MCP framing
        let mcp = MCPServerCore { _ in .success(["ok": true]) }
        let initialize = mcp.handle(line: #"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}"#)
        r.check("mcp initialize", initialize.flatMap { try? JSONValue.parse($0) }?["result"]?["serverInfo"]?["name"]?.stringValue == "meal-companion")
        let list = mcp.handle(line: #"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#)
        r.check("mcp tools/list", list.flatMap { try? JSONValue.parse($0) }?["result"]?["tools"]?.arrayValue?.count == AgentCatalog.all.count)
        r.check("mcp notification gets no reply", mcp.handle(line: #"{"jsonrpc":"2.0","method":"notifications/initialized"}"#) == nil)
    }
}
