import Foundation
import Testing
@testable import MealAPI
@testable import MealCore

/// The Swift payload must match the backend's zod contract in `lib/health/contract.ts`.
@Suite("HealthKit ingest payload") struct HealthKitPayloadTests {
    static let contractText: String? = {
        let url = TestKit.packageRoot().deletingLastPathComponent().deletingLastPathComponent().appending(path: "lib/health/contract.ts")
        return try? String(contentsOf: url, encoding: .utf8)
    }()
    static func contractArray(_ name: String) -> [String]? {
        guard let text = contractText, let start = text.range(of: "export const \(name) = [") else { return nil }
        let tail = text[start.upperBound...]; guard let end = tail.firstIndex(of: "]") else { return nil }
        return tail[..<end].split(separator: ",").map {
            $0.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "\""))
        }.filter { !$0.isEmpty }
    }
    static func contractNumber(_ name: String) -> Double? {
        guard let text = contractText, let start = text.range(of: "export const \(name) = ") else { return nil }
        let expr = text[start.upperBound...].prefix { $0 != ";" }.replacingOccurrences(of: "_", with: "")
        return expr.split(separator: "*").reduce(1.0) { $0 * (Double($1.trimmingCharacters(in: .whitespaces)) ?? .nan) }
    }
    static let pinnedIngest = ["body_mass", "step_count", "active_energy", "sleep_asleep", "sleep_in_bed",
                               "resting_heart_rate", "hrv_sdnn"]
    static let pinnedUnits = ["kg", "lb", "count", "kcal", "min", "bpm", "ms"]
    let wake = TestKit.t2025
    func seg(_ id: String, _ s: Double, _ e: Double, _ stage: SleepStage) -> SleepSegment {
        .init(id: id, start: wake.addingTimeInterval(s * 3600), end: wake.addingTimeInterval(e * 3600), stage: stage)
    }
    func smp(_ type: HealthSampleType, _ value: Double, dur: Double = 0, id: String?) -> HealthIngestSample {
        .init(type: type, value: value, start: wake, end: wake.addingTimeInterval(dur), vendorSampleId: id)
    }
    func wkt(_ id: String, _ modality: WorkoutModality, dur: Double, kcal: Double, dist: Double? = nil) -> HealthIngestWorkout {
        .init(vendorWorkoutId: id, modality: modality, start: wake, end: wake.addingTimeInterval(dur), activeKcal: kcal, distanceM: dist)
    }

    @Test("v1 sample types match INGEST_SAMPLE_TYPES") func ingestTypesParity() {
        #expect(HealthSampleType.v1Ingest.map(\.rawValue) == (Self.contractArray("INGEST_SAMPLE_TYPES") ?? Self.pinnedIngest))
    }
    @Test("Every Swift sample type is a backend SAMPLE_TYPES value") func storageTypesParity() {
        guard let server = Self.contractArray("SAMPLE_TYPES") else { return }
        #expect(Set(HealthSampleType.allCases.map(\.rawValue)).isSubset(of: Set(server)))
    }
    @Test("Units match INGEST_UNITS") func unitsParity() {
        #expect(HealthUnit.allCases.map(\.rawValue) == (Self.contractArray("INGEST_UNITS") ?? Self.pinnedUnits))
    }
    @Test("Limits match the backend constants") func limitsParity() {
        for (name, actual): (String, Double) in [
            ("MAX_SAMPLES_PER_PAYLOAD", Double(HealthContract.maxSamplesPerPayload)),
            ("MAX_WORKOUTS_PER_PAYLOAD", Double(HealthContract.maxWorkoutsPerPayload)),
            ("MAX_DELETED_PER_PAYLOAD", Double(HealthContract.maxDeletedPerPayload)),
            ("MAX_WORKOUT_KCAL", HealthContract.maxWorkoutKcal), ("MAX_INGEST_BYTES", Double(HealthContract.maxIngestBytes)),
            ("REPLAY_WINDOW_MS", HealthContract.replayWindow * 1000),
        ] { if let expected = Self.contractNumber(name) { #expect(actual == expected, "\(name)") } }
    }
    @Test("The v1 envelope has exactly the zod keys and no basal energy") func v1Envelope() throws {
        let v2 = HealthIngestV2Payload(sentAt: wake, timeZone: TimeZone(identifier: "America/New_York")!,
                                       samples: [smp(.activeEnergy, 12.5, dur: 60, id: "a"), smp(.basalEnergy, 60, dur: 3600, id: "b")])
        let json = try JSONValue.from(v2.v1Envelope()), first = try #require(json["samples"]?.arrayValue?.first)
        #expect(Set(json.objectValue!.keys) == ["source_kind", "sent_at", "tz", "samples"])
        #expect(json["source_kind"]?.stringValue == "apple_health_shortcut" && json["tz"]?.stringValue == "America/New_York")
        #expect(json["samples"]?.arrayValue?.count == 1)
        #expect(Set(first.objectValue!.keys) == ["type", "value", "unit", "start_time", "end_time", "vendor_sample_id"])
        #expect(first["unit"]?.stringValue == "kcal" && ISOInstant.date(first["start_time"]!.stringValue!) == wake)
    }
    @Test("v2 adds workouts and typed sorted, unique deletions") func v2Payload() throws {
        let good = wkt("w", .hiit, dur: 1200, kcal: 250)
        let (d1, d2) = (DeletedHealthRecord(kind: .workout, vendorId: "w-del-1"), DeletedHealthRecord(kind: .sample, vendorId: "s-del-1"))
        let payload = HealthIngestV2Payload(
            sentAt: wake, timeZone: .gmt, samples: [],
            workouts: [good, wkt("x", .hiit, dur: 0, kcal: -5), wkt("", .strength, dur: 600, kcal: 100)],
            deleted: [d1, d2, .init(kind: .sample, vendorId: "s-del-1"), .init(kind: .sample, vendorId: "")])
        let json = try JSONValue.parse(payload.encoded()), del = try #require(json["deleted"]?.arrayValue)
        #expect(payload.workouts == [good] && payload.deleted == [d2, d1])
        #expect(json["version"]?.intValue == 2 && json["source_kind"]?.stringValue == "apple_healthkit")
        #expect(json["workouts"]?.arrayValue?.first?["modality"]?.stringValue == "hiit" && del.count == 2)
        #expect(del[0]["kind"]?.stringValue == "sample" && del[0]["vendor_id"]?.stringValue == "s-del-1")
        #expect(del[1]["kind"]?.stringValue == "workout" && del[1]["vendor_id"]?.stringValue == "w-del-1")
    }
    @Test("Invalid samples are rejected and empty vendorSampleId becomes nil") func invalidSample() {
        let (bad, rev, ok) = (smp(.stepCount, .infinity, id: nil), smp(.activeEnergy, 50, dur: -60, id: "rev"),
                              smp(.bodyMass, 72.5, id: ""))
        #expect(ok.vendorSampleId == nil && ok.isValid && !rev.isValid)
        #expect(HealthIngestV2Payload(sentAt: wake, timeZone: .gmt, samples: [bad, rev, ok]).samples == [ok])
    }
    @Test("HealthIngestResult decodes optional v2 workouts and deleted keys") func v2ResultDecoding() throws {
        let raw = #"{"event_id":"ev-1","status":"applied","accepted":10,"updated":2,"skipped":1,"#
            + #""rejected":[{"index":3,"reason":"bad_unit"}],"workouts":{"written":4,"skipped":1},"deleted":3}"#
        let d = try JSONDecoder().decode(HealthIngestResult.self, from: Data(raw.utf8))
        #expect(d.eventId == "ev-1" && d.workouts == .init(written: 4, skipped: 1) && d.deleted == 3)
        #expect(d.hasRejections && d.rejected.first?.index == 3)
    }
    @Test("Batches enforce sample cap, 500-workout cap, deleted cap, and byte budget") func batches() throws {
        let samples = (0..<12).map { smp(.stepCount, Double($0), id: "\($0)") }
        let workouts = (0..<650).map { wkt("w-\($0)", .endurance, dur: 1800, kcal: 200, dist: 3000) }
        let deleted = [DeletedHealthRecord(kind: .sample, vendorId: "d1"), DeletedHealthRecord(kind: .workout, vendorId: "d2")]
        let batches = HealthIngestV2Payload(sentAt: wake, timeZone: .gmt, samples: samples, workouts: workouts, deleted: deleted)
            .batches(maxSamples: 5, maxWorkouts: 500, maxDeleted: 5, maxBytes: HealthContract.safeIngestBatchBytes)
        #expect(batches.allSatisfy { $0.samples.count <= 5 && $0.workouts.count <= 500 })
        #expect(batches.flatMap(\.samples).count == 12 && batches.flatMap(\.workouts).count == 650)
        #expect(batches.flatMap(\.deleted) == deleted.sorted())
        let small = HealthIngestV2Payload(sentAt: wake, timeZone: .gmt, samples: samples).batches(maxBytes: 600)
        #expect(small.count > 1 && small.flatMap(\.samples).count == 12)
        for batch in small { #expect(try batch.encoded().count <= 600) }
    }
    @Test("Individual sleep stage samples preserve HealthKit UUID as vendor_sample_id") func sleepStageUUIDs() {
        let segs = [seg("UUID-CORE-1", -8, -5, .core), seg("UUID-AWAKE-1", -5, -4.5, .awake),
                    seg("UUID-DEEP-1", -4.5, -2, .deep), seg("UUID-INBED-1", -8.5, 0, .inBed)]
        let samples = SleepIntervalMerger.stageSamples(segs, deviceLabel: "Apple Watch")
        #expect(samples.map(\.vendorSampleId) == ["UUID-CORE-1", "UUID-DEEP-1", "UUID-INBED-1"])
        #expect(samples.map(\.type) == [.sleepAsleep, .sleepAsleep, .sleepInBed])
        #expect(samples[0].value == 180 && samples[1].value == 150 && samples.allSatisfy { $0.deviceLabel == "Apple Watch" })
    }
    @Test("Overlapping stages from two sources merge; awake time is cut out") func sleepMerge() {
        let asleep = SleepIntervalMerger.asleepIntervals([seg("core", -8, -4, .core), seg("watch", -6, -1, .asleepUnspecified),
                                                          seg("rem", -1, 0, .rem), seg("awake", -3, -2.5, .awake)])
        #expect(asleep.count == 2 && abs(asleep.reduce(0) { $0 + $1.minutes } - 450) < 1e-6)
    }
    @Test("Nightly samples: one per type per wake date with a stable vendor id") func nightlySamples() {
        let samples = SleepIntervalMerger.nightlySamples([seg("bed", -9, 0, .inBed), seg("deep", -8, -0.5, .deep)], timeZone: .gmt)
        #expect(samples.map(\.type) == [.sleepAsleep, .sleepInBed] && samples.first?.value == 450)
        #expect(samples.map(\.vendorSampleId) == ["hk:sleep_asleep:2025-12-12", "hk:sleep_in_bed:2025-12-12"])
        #expect(samples.allSatisfy { $0.unit == .min })
    }
    @Test("A night that crosses midnight is keyed by its local wake date") func wakeDateInZone() {
        let zone = TimeZone(identifier: "Pacific/Auckland")!
        #expect(SleepIntervalMerger.nightlySamples([seg("s", -6, 0, .core)], timeZone: zone).first?.vendorSampleId
            == "hk:sleep_asleep:\(CalendarDay(wake, in: zone))")
    }
    @Test("HealthKit activity names map to backend classes", arguments: [
        ("traditionalStrengthTraining", WorkoutModality.strength), ("running", .endurance), ("cycling", .endurance),
        ("highIntensityIntervalTraining", .hiit), ("yoga", .recovery), ("golf", .other), ("", .other),
    ]) func modalityMapping(name: String, modality: WorkoutModality) { #expect(WorkoutModality.classify(activityName: name) == modality) }
    @Test("Modality raw values are the backend's names") func modalityNames() {
        #expect(WorkoutModality.allCases.map(\.rawValue) == ["strength", "endurance", "hiit", "recovery", "other"])
    }
}

/// Synthetic fixtures only: these numbers belong to no account.
@Suite("Liquid Dynamic calculator") struct LiquidDynamicTests {
    let day = TestKit.day("2026-12-12")
    let baseline = MacroTargets(kcal: 2000, protein: 150, carbs: 200, fat: 67)
    let floors = MacroFloors(kcalMin: 1500, proteinGMin: 120, fatGMin: 40, carbGMin: 100)
    func workout(_ modality: WorkoutModality, kcal: Double?, minutes: Double = 60) -> WorkoutRecord {
        let start = day.start(in: .gmt).addingTimeInterval(8 * 3600)
        return .init(id: UUID().uuidString, modality: modality, start: start,
                     end: start.addingTimeInterval(minutes * 60), activeKcal: kcal, distanceM: nil, source: "test")
    }
    func makeInput(eligibility: DynamicEligibility = .eligible, baseline: MacroTargets?? = nil, floors: MacroFloors?? = nil,
                   active: Double? = 900, workouts: [WorkoutRecord]? = nil, priorWeek: Double = 0,
                   activityDays: Int = 7, sleep: SleepSummary? = nil) -> LiquidDynamicInput {
        .init(date: day, baseline: baseline ?? self.baseline, baselineRevision: 3, floors: floors ?? self.floors,
              eligibility: eligibility, activeEnergyKcal: active, expectedActiveKcal: 400, dayFraction: 1,
              workouts: workouts ?? [workout(.endurance, kcal: 600)], priorWeekAddedKcal: priorWeek,
              coverage: .init(activityDays: activityDays, sleepNights: 7, baselineDays: 14), sleep: sleep)
    }
    func eval(eligibility: DynamicEligibility = .eligible, baseline: MacroTargets?? = nil, floors: MacroFloors?? = nil,
              active: Double? = 900, workouts: [WorkoutRecord]? = nil, priorWeek: Double = 0,
              activityDays: Int = 7, sleep: SleepSummary? = nil) -> LiquidDynamicState {
        LiquidDynamicCalculator.evaluate(makeInput(eligibility: eligibility, baseline: baseline, floors: floors, active: active,
                                                   workouts: workouts, priorWeek: priorWeek, activityDays: activityDays, sleep: sleep),
                                         policy: .preview)
    }

    @Test("No revision means needs_profile and no numbers") func needsProfile() {
        let s = eval(baseline: .some(nil)); #expect(s.status == .needsProfile && s.suggested == nil && s.delta == nil)
    }
    @Test("A malformed revision is rejected, never read as 0") func malformedBaseline() {
        #expect(eval(baseline: .some(MacroTargets(kcal: .nan, protein: 150, carbs: 200, fat: 67))).status == .needsProfile)
    }
    @Test("Protein never moves", arguments: WorkoutModality.allCases) func proteinLock(modality: WorkoutModality) {
        let s = eval(workouts: [workout(modality, kcal: 700)])
        #expect(s.status == .preview && s.delta?.protein == 0 && s.suggested?.protein == baseline.protein)
    }
    @Test("A decoded server state that moves protein is cleared") func decodeRejectsProteinMove() throws {
        let json = """
        {"version":"x","date":"2026-12-12","status":"preview","baseline":{"kcal":2000,"protein":150,"carbs":200,"fat":67},
         "suggested":{"kcal":2100,"protein":160,"carbs":200,"fat":67},"delta":{"kcal":100,"protein":10,"carbs":0,"fat":0},
         "coverage":{"activityDays":7,"sleepNights":7,"baselineDays":14},"reasons":[],"asOf":"2026-12-12T12:00:00Z"}
        """
        let state = try JSONDecoder().decode(LiquidDynamicState.self, from: Data(json.utf8))
        #expect(state.delta == nil && state.suggested == nil)
    }
    @Test("Fat and carbs never end below their floors") func fatFloor() {
        let s = eval(baseline: .some(MacroTargets(kcal: 1600, protein: 150, carbs: 90, fat: 30)))
        #expect(s.status == .preview && (s.suggested?.fat ?? 0) >= floors.fatGMin && (s.suggested?.carbs ?? 0) >= floors.carbGMin)
        #expect(s.delta?.kcal == 4 * (s.delta?.carbs ?? 0) + 9 * (s.delta?.fat ?? 0))
    }
    @Test("Missing floors hold") func floorsMissing() { #expect(eval(floors: .some(nil)).status == .held) }
    @Test("A baseline below the kcal floor holds") func belowKcalFloor() {
        let s = eval(baseline: .some(MacroTargets(kcal: 1000, protein: 120, carbs: 100, fat: 40)))
        #expect(s.status == .held && s.reasons == ["below_kcal_floor"])
    }
    @Test("Medical hold, minors and unknown eligibility hold", arguments: [DynamicEligibility.medicalHold, .minor, .unknown])
    func holds(eligibility: DynamicEligibility) {
        let s = eval(eligibility: eligibility); #expect(s.status == .held && s.suggested == nil && s.delta == nil)
    }
    @Test("No activity data is insufficient, never a cut") func insufficient() {
        #expect(eval(active: nil, workouts: [], activityDays: 0).status == .insufficient)
    }
    @Test("Less activity than expected never cuts food") func noCut() {
        let s = eval(active: 100, workouts: []); #expect(s.delta?.kcal == 0 && s.suggested == baseline)
    }
    @Test("Short sleep is noted and never reduces food") func shortSleep() {
        let sleep = SleepSummary(wakeDate: day, asleepMinutes: 300, inBedMinutes: 360, restingHeartRate: nil, hrvSdnn: nil, readiness: nil)
        let s = eval(sleep: sleep); #expect(s.reasons.contains("short_sleep_no_reduction") && (s.delta?.kcal ?? -1) >= 0)
    }
    @Test("The default policy is disabled and changes nothing") func disabledByDefault() {
        let s = LiquidDynamicCalculator.evaluate(makeInput())
        #expect(s.status == .preview && s.delta?.kcal == 0 && s.reasons.contains("policy_disabled"))
    }
    @Test("Active energy and workout kcal are not double counted") func noDoubleCount() {
        let expected = min(500 * LiquidDynamicPolicy.preview.coefficient, LiquidDynamicPolicy.preview.dailyCapKcal)
        #expect(abs((eval().delta?.kcal ?? 0) - expected) <= 9)
    }
    @Test("Endurance adds carbs only; strength splits carbs and fat") func modalityAllocation() {
        let (e, st) = (eval(workouts: [workout(.endurance, kcal: 600)]), eval(workouts: [workout(.strength, kcal: 600)]))
        #expect(e.delta?.fat == 0 && (e.delta?.carbs ?? 0) > 0)
        #expect((st.delta?.fat ?? 0) > 0 && (st.delta?.carbs ?? 0) > (st.delta?.fat ?? 0))
    }
    @Test("Carb share is weighted by workout kcal") func carbShareWeighted() {
        let share = LiquidDynamicCalculator.carbShare([workout(.endurance, kcal: 300), workout(.recovery, kcal: 100)])
        #expect(abs(share - (1.0 * 300 + 0.5 * 100) / 400) < 1e-9)
        #expect(LiquidDynamicCalculator.carbShare([]) == WorkoutModality.other.carbShare)
    }
    @Test("The weekly cap limits what is left of the week") func weeklyRoll() {
        let cap = LiquidDynamicPolicy.preview.weeklyCapKcal, s = eval(priorWeek: cap - 100)
        #expect((s.delta?.kcal ?? .infinity) <= 100 + 9 && s.reasons.contains("weekly_cap") && eval(priorWeek: cap).delta?.kcal == 0)
    }
    @Test("The daily cap applies before the weekly roll") func dailyCap() {
        let s = eval(active: 3000, workouts: [])
        #expect((s.delta?.kcal ?? .infinity) <= LiquidDynamicPolicy.preview.dailyCapKcal + 9 && s.reasons.contains("daily_cap"))
    }
}

@Suite("Agent CLI, MCP and AG-UI")
struct AgentCLITests {
    let catalog = AgentCatalog.all
    let emptyServer = MCPServerCore { _ in .success([:]) }
    func parse(_ argv: [String]) throws -> AgentInvocation { try AgentArgParser.parse(argv, catalog: catalog) }
    func reply(_ server: MCPServerCore, _ line: String) throws -> JSONValue {
        try JSONValue.parse(try #require(server.handle(line: line)))
    }

    @Test("No command, or a system flag, opens the app") func openApp() throws {
        #expect(try parse([]) == .openApp && parse(["-NSDocumentRevisionsDebugMode", "YES"]) == .openApp)
    }
    @Test("Longest command match with positional and typed options") func shoppingAdd() throws {
        guard case .run(let cmd, let args, let json, let launch) = try parse(["shopping", "add", "Rolled oats", "--grams", "500", "--json"])
        else { Issue.record("not a run"); return }
        #expect(cmd == "shopping add" && args.values == ["name": "Rolled oats", "grams": "500"] && json && launch)
    }
    @Test("--name=value, boolean flags and --no-launch") func flags() throws {
        guard case .run(_, let args, _, let launch) = try parse(["shopping", "check", "abc", "--checked=false", "--no-launch"])
        else { Issue.record("not a run"); return }
        #expect(try args.bool("checked") == false && !launch)
    }
    @Test("Usage errors exit 2", arguments: [
        ["nope"], ["workout", "log", "--minutes", "x", "--modality", "hiit"], ["water", "log"],
        ["shopping", "add", "a", "b"], ["today", "--bogus", "1"],
    ]) func usageErrors(argv: [String]) {
        #expect(throws: AgentError.self) { try parse(argv) }
        do { _ = try parse(argv) } catch let error as AgentError { #expect(error.exit == 2) } catch {}
    }
    @Test("help, version, mcp and selftest") func meta() throws {
        for (argv, expected): ([String], AgentInvocation) in [
            (["help", "--json"], .help(topic: nil, json: true)), (["help", "shopping", "add"], .help(topic: "shopping add", json: false)),
            (["--version"], .version(json: false)), (["mcp"], .mcp),
            (["--selftest"], .selfTest), (["today", "--help"], .commandHelp(command: "today")),
        ] { #expect(try parse(argv) == expected) }
    }
    @Test("help --json lists every command with a schema and exit codes") func helpJSON() {
        let json = AgentArgParser.helpJSON(catalog)
        let cmds = json["commands"]?.arrayValue ?? []
        let dest = cmds.first { $0["name"]?.stringValue == "queue clear" }
        #expect(cmds.compactMap { $0["name"]?.stringValue } == catalog.map(\.name) && json["exitCodes"] != nil)
        #expect(dest?["destructive"]?.boolValue == true && dest?["inputSchema"]?["properties"]?["yes"] != nil)
    }
    @Test("The required commands exist") func requiredCommands() {
        for name in ["today", "shopping list", "shopping add", "shopping check", "workout log", "dynamic status", "health sync"] {
            #expect(AgentCatalog.spec(named: name) != nil, "missing \(name)")
        }
    }
    @Test("Destructive commands need --yes") func confirmed() {
        #expect(!AgentArgs([:]).confirmed && AgentArgs(["yes": "true"]).confirmed)
    }
    @Test("A reply splits into result or error with the right exit code") func replies() {
        if case .success(let value) = AgentReply.read(AgentReply.ok(["a": 1]).data()) { #expect(value["a"]?.intValue == 1) }
        else { Issue.record("expected success") }
        for (data, code) in [(AgentError.notFound("x").json.data(), 3), (Data(), 1)] {
            if case .failure(let error) = AgentReply.read(data) { #expect(error.exit == code) }
            else { Issue.record("expected failure") }
        }
    }
    @Test("initialize echoes the protocol version and names the server") func mcpInitialize() throws {
        let json = try reply(emptyServer, #"{"jsonrpc":"2.0","id":7,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}"#)
        #expect(json["jsonrpc"]?.stringValue == "2.0" && json["id"]?.intValue == 7)
        #expect(json["result"]?["protocolVersion"]?.stringValue == "2025-03-26")
        #expect(json["result"]?["serverInfo"]?["name"]?.stringValue == "meal-companion")
        #expect(json["result"]?["capabilities"]?["tools"] != nil)
        #expect(!(emptyServer.handle(line: #"{"jsonrpc":"2.0","id":1,"method":"ping"}"#) ?? "\n").contains("\n"))
    }
    @Test("tools/list has one tool per command with schemas and hints") func mcpToolsList() throws {
        let json = try reply(emptyServer, #"{"jsonrpc":"2.0","id":"a","method":"tools/list"}"#)
        let tools = try #require(json["result"]?["tools"]?.arrayValue)
        #expect(json["id"]?.stringValue == "a" && tools.compactMap { $0["name"]?.stringValue } == catalog.map(\.toolName))
        #expect(tools.allSatisfy { $0["inputSchema"]?["type"]?.stringValue == "object" })
        #expect(tools.first { $0["name"]?.stringValue == "today" }?["annotations"]?["readOnlyHint"]?.boolValue == true)
    }
    @Test("tools/call forwards stringified arguments and checks required ones") func mcpToolsCall() throws {
        let srv = MCPServerCore { .success(["command": .string($0.command), "args": .object($0.args.mapValues(JSONValue.string))]) }
        let ok = try reply(srv, #"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"water_log","arguments":{"ml":250}}}"#)
        let inner = try JSONValue.parse(try #require(ok["result"]?["content"]?.arrayValue?.first?["text"]?.stringValue))
        #expect(ok["result"]?["isError"]?.boolValue == false)
        #expect(inner["command"]?.stringValue == "water log" && inner["args"]?["ml"]?.stringValue == "250")
        let miss = try reply(srv, #"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"water_log","arguments":{}}}"#)
        #expect(miss["result"]?["isError"]?.boolValue == true)
    }
    @Test("Notifications get no reply; bad JSON and unknown methods get errors") func mcpErrors() throws {
        #expect(emptyServer.handle(line: #"{"jsonrpc":"2.0","method":"notifications/initialized"}"#) == nil)
        #expect(try reply(emptyServer, "{not json")["error"]?["code"]?.intValue == JSONRPC.parseError)
        #expect(try reply(emptyServer, #"{"jsonrpc":"2.0","id":9,"method":"nope"}"#)["error"]?["code"]?.intValue == JSONRPC.methodNotFound)
    }
    @Test("SSE frames: multi-line data, comments, CRLF and a final frame without a blank line") func sseFrames() {
        let frames = SSEParser.frames(": keep-alive\r\nevent: message\r\ndata: {\"a\":\r\ndata: 1}\r\nretry: 1000\r\n\r\ndata: last")
        #expect(frames.count == 2 && frames.first?.event == "message" && frames.first?.data == "{\"a\":\n1}" && frames.last?.data == "last")
    }
    @Test("AG-UI events decode; unknown types are kept, not dropped") func aguiDecode() {
        let lines = [
            #"{"type":"RUN_STARTED","threadId":"t","runId":"r"}"#, #"{"type":"TEXT_MESSAGE_START","messageId":"m","role":"assistant"}"#,
            #"{"type":"TEXT_MESSAGE_CONTENT","messageId":"m","delta":"Hi"}"#, #"{"type":"TEXT_MESSAGE_END","messageId":"m"}"#,
            #"{"type":"CUSTOM_THING","x":1}"#, #"{"type":"RUN_FINISHED","threadId":"t","runId":"r"}"#,
        ]
        let events = lines.compactMap(AGUIEvent.decode)
        #expect(events.count == 6 && events[2] == .textMessageContent(messageId: "m", delta: "Hi"))
        if case .unknown(let type, _) = events[4] { #expect(type == "CUSTOM_THING") } else { Issue.record("expected unknown") }
        #expect(events.last?.isTerminal == true && AGUIEvent.decode("not json") == nil)
    }
    @Test("An MCP reply can arrive as JSON or as SSE") func mcpReplyFormats() throws {
        let body = #"{"jsonrpc":"2.0","id":5,"result":{"ok":true}}"#
        let plain = TestKit.json(body)
        let sse = HTTPResponse(status: 200, headers: ["Content-Type": "text/event-stream"],
                               body: Data("event: message\ndata: \(body)\n\n".utf8))
        #expect(try MCPHTTPClient.decodeReply(plain, id: 5)["result"]?["ok"]?.boolValue == true)
        #expect(try MCPHTTPClient.decodeReply(sse, id: 5)["result"]?["ok"]?.boolValue == true)
        #expect(throws: MealAPIError.self) { try MCPHTTPClient.decodeReply(plain, id: 6) }
    }
}
