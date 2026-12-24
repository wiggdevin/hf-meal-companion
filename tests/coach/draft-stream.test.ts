import { describe, expect, it } from "vitest";
import { draftEatenAt, stampCapture } from "@/lib/capture/draft-eaten-at";
import { draftNamesBlocked, draftsHeldFor } from "@/lib/coach/draft-guard";
import { draftTextOf } from "@/lib/coach/draft-text";
import type { EvidenceByName } from "@/lib/coach/policy";
import { REPLY_MAX_CHARS } from "@/lib/coach/turn";
import { EMPTY_PROFILE, type ConstraintProfile } from "@/lib/policy/constraints";
import { DRAFT_INTERVAL_MS, draftStream } from "@/lib/server/coach-turn/draft";
import { deferred } from "@/tests/coach/_w4c1_helpers";

const raw = (text: string, kind = "final") =>
  `{"kind":"${kind}","calls":[],"actions":[],"suggestions":[],"text":"${text}`;
const avoidItem = { foodRefId: "f1", allergenTags: [], category: null, onEatsList: false, onAvoidList: true };
const tick = async () => { await Promise.resolve(); await Promise.resolve(); };
const D = DRAFT_INTERVAL_MS;
const TZ = "America/New_York";
type Step = string | number | "flush" | "reset" | "close" | ["raw", string];

function fakeClock() {
  let t = 0; let timers: { at: number; run: () => void }[] = [];
  return {
    now: () => t,
    setTimer: (run: () => void, ms: number) => {
      const timer = { at: t + ms, run }; timers.push(timer);
      return () => { timers = timers.filter((x) => x !== timer); };
    },
    advance(ms: number) {
      t += ms; const due = timers.filter((x) => x.at <= t);
      timers = timers.filter((x) => x.at > t); due.forEach((x) => x.run());
    },
  };
}
function drive(steps: Step[], profile: ConstraintProfile = EMPTY_PROFILE, ev: EvidenceByName = {}) {
  const sent: string[] = []; const clock = fakeClock();
  const s = draftStream((t) => sent.push(t), profile, () => ev, clock);
  for (const step of steps) {
    if (typeof step === "number") clock.advance(step);
    else if (step === "flush" || step === "reset" || step === "close") s[step]();
    else s.onText(Array.isArray(step) ? step[1] : raw(step));
  }
  return sent;
}

describe("draftStream and draft guard", () => {
  it.each<[string, Step[], string[]]>([
    ["throttles to interval", ["Oats, ", "Oats with ", "Oats with berries.", D], ["Oats,", "Oats with berries."]],
    ["flushes on step end", ["Oats, ", "Oats with berries.", "flush"], ["Oats,", "Oats with berries."]],
    ["sends whole words", ["Oats wi", D, "Oats with ber", D, "Oats with berries!", "flush"],
      ["Oats", "Oats with", "Oats with berries!"]],
    ["cleans tool names", ["I can build options using compose_meal for lunch."], ["I can build options for lunch."]],
    ["ignores tool steps and resets", [["raw", raw("looking ", "tool")], "I logged it.", D, "reset"], ["I logged it.", ""]],
    ["clears on retry", ["I logged it.", ["raw", ""], D], ["I logged it.", ""]],
    ["drops draft after close", ["A ", "A B ", "close", D, "A B C "], ["A"]],
  ])("%s", (_n, steps, exp) => { expect(drive(steps)).toEqual(exp); });

  it("stops a preview with no sentence end at the reply limit, on a whole word", () => {
    const words = (count: number) => Array.from({ length: count }, (_, i) => `food${i} `).join("");
    const whole = words(400).trim(), [capped] = drive([words(400)]);
    expect([capped.length <= REPLY_MAX_CHARS, capped.length > REPLY_MAX_CHARS - 10, whole.startsWith(`${capped} `)]).toEqual([true, true, true]);
    expect(drive([words(400), D, words(401), "flush"])).toEqual([capped]);
    expect(drive([words(100)])).toEqual([words(100).trim()]);
  });

  it("keeps a long preview that has almost no spaces", () => {
    const [chinese] = drive([`建议： ${"鸡肉和米饭，".repeat(200)}`]), [emoji] = drive([`Eat a ${"🍚".repeat(600)}`]);
    expect(chinese.length).toBeGreaterThan(REPLY_MAX_CHARS - 10);
    expect([emoji.length > REPLY_MAX_CHARS - 10, emoji.isWellFormed()]).toEqual([true, true]);
  });

  it("handles missing sink and holds blocked evidence, allergens, or conditions", () => {
    const sinkless = draftStream(undefined, EMPTY_PROFILE, () => ({}));
    expect(() => { sinkless.onText(raw("x")); sinkless.flush(); sinkless.close(); }).not.toThrow();
    const tofu = drive(["Try a ", D, "Try a tof", "Try a tofu", D, "reset", "Try oats.", "flush"],
      EMPTY_PROFILE, { Tofu: avoidItem });
    expect(tofu).toEqual(["Try a", ""]); expect(tofu.some((t) => t.includes("tof"))).toBe(false);
    expect(drive(["Try a ", D, "Try a peanu", "Try a peanut", "Try a peanut satay", D, "reset", "Try oats.", "flush"],
      { ...EMPTY_PROFILE, avoid_allergens: ["peanut"] })).toEqual([]);
    expect(drive(["Hello.", "flush"], { ...EMPTY_PROFILE, conditions: ["pregnant"] })).toEqual([]);
  });

  it("gates on the Avoid-list lookup (AI-6): sends on false, holds on true or rejection", async () => {
    const mk = (avoid: Promise<boolean>) => {
      const sent: string[] = [];
      return { sent, s: draftStream((t) => sent.push(t), EMPTY_PROFILE, () => ({}), fakeClock(), avoid) };
    };
    const open = deferred<boolean>(); const ok = mk(open.promise);
    ok.s.onText(raw("Oats with berries.")); ok.s.flush(); expect(ok.sent).toEqual([]);
    open.resolve(false); await tick(); expect(ok.sent).toEqual(["Oats with berries."]);
    const hit = mk(Promise.resolve(true)); await tick();
    hit.s.onText(raw("Oats with berries.")); hit.s.flush(); expect(hit.sent).toEqual([]);
    const err = mk(Promise.reject(new Error("unavailable")));
    err.s.onText(raw("Oats with berries.")); await tick();
    err.s.onText(raw("Oats with berries and nuts.")); err.s.flush(); expect(err.sent).toEqual([]);
  });

  it("enforces draftsHeldFor and draftNamesBlocked", () => {
    for (const [patch, exp] of [
      [{}, false], [{ conditions: ["  "] }, false], [{ conditions: ["kidney disease"] }, true],
      [{ profileRules: { items: [{}] as never, asOf: new Date() } }, true], [{ custom_rules: [{}] as never }, true],
      [{ avoid_food_ref_ids: ["r1"] }, true], [{ banned_categories: ["beans"] }, true],
      [{ avoid_allergens: ["peanut"] }, true], [{ avoid_allergens: [" "] }, false],
      [{ profileIds: ["pregnancy"] }, true],
    ] as [Partial<ConstraintProfile>, boolean][]) expect(draftsHeldFor({ ...EMPTY_PROFILE, ...patch })).toBe(exp);
    const dairy = { ...EMPTY_PROFILE, avoid_allergens: ["dairy"] };
    expect([draftNamesBlocked("Add some cheese on top", dairy, {}), draftNamesBlocked("Add some berries on top", dairy, {})])
      .toEqual([true, false]);
    expect([draftNamesBlocked("A granola bar works", EMPTY_PROFILE, { "Granola bar": avoidItem }),
      draftNamesBlocked("Oats work", EMPTY_PROFILE, { "Granola bar": avoidItem })]).toEqual([true, false]);
  });
});

describe("draftTextOf", () => {
  it("reads final prefixes monotonically, hides tool/abort steps, and parses edge strings", () => {
    const full = "Oats with berries.\nThen a walk — 20 min.";
    const json = JSON.stringify({ kind: "final", calls: [], suggestions: [], text: full, memory: [], reason: "",
      actions: [{ kind: "log_meal", items: [{ name: "a \"quoted\" {food}" }] }] });
    let last = "";
    for (let i = 0; i <= json.length; i += 1) {
      const text = draftTextOf(json.slice(0, i)); if (text === null) continue;
      expect(full.startsWith(text)).toBe(true); expect(text.length).toBeGreaterThanOrEqual(last.length); last = text;
    }
    expect(last).toBe(full);
    const tool = JSON.stringify({ kind: "tool", calls: [{ name: "get_day", args: "{}" }], actions: [],
      suggestions: [], text: "looking it up", memory: [], reason: "" });
    for (let i = 0; i <= tool.length; i += 1) expect(draftTextOf(tool.slice(0, i))).toBeNull();
    expect(draftTextOf(JSON.stringify({ kind: "abort", text: "x", reason: "y" }))).toBeNull();
    for (const [inp, exp] of [
      ["{\"text\":\"Hello there\",", null], ["{\"text\":\"Hello there\",\"kind\":\"final\"}", "Hello there"],
      ["{\"kind\":\"final\",\"text\":\"Tea \\", "Tea "], ["{\"kind\":\"final\",\"text\":\"Caf\\u00e", "Caf"],
      ["{\"kind\":\"final\",\"text\":\"Caf\\u00e9!", "Café!"], ["```json\n{\"kind\":\"final\",\"text\":\"Hi", "Hi"],
      ["{\"kind\":\"final\",\"actions\":[{\"text\":\"no\"}],\"text\":\"yes", "yes"], ["", null], ["Sure! Here is", null],
    ] as [string, string | null][]) expect(draftTextOf(inp), inp).toBe(exp);
  });
});

describe("draftEatenAt, stampCapture, and schema", () => {
  it.each<[string, Parameters<typeof draftEatenAt>[0], string, string, string | undefined, string | null]>([
    ["same date", { localDate: "2026-11-21", capturedAt: "2026-11-21T23:10:00.000Z" }, TZ,
      "2026-11-22T01:00:00Z", undefined, "2026-11-21T23:10:00.000Z"],
    ["23:30 local", { localDate: "2026-11-21", capturedAt: "2026-11-22T04:30:00.000Z" }, TZ,
      "2026-11-22T05:00:00Z", undefined, "2026-11-22T04:30:00.000Z"],
    ["DST 2nd pass", { localDate: "2026-11-01", capturedAt: "2026-11-01T06:30:00.000Z" }, TZ,
      "2026-11-01T07:00:00Z", undefined, "2026-11-01T06:30:00.000Z"],
    ["same day now", { localDate: "2026-11-21" }, TZ, "2026-11-21T18:42:00.000Z", undefined, "2026-11-21T18:42:00.000Z"],
    ["old midday", { localDate: "2026-11-19" }, TZ, "2026-11-21T18:00:00Z", undefined, "2026-11-19T17:00:00.000Z"],
    ["off-date", { localDate: "2026-11-21", capturedAt: "2026-11-19T12:00:00.000Z" }, TZ,
      "2026-11-21T18:42:00.000Z", undefined, "2026-11-21T18:42:00.000Z"],
    ["bad time", { localDate: "2026-11-21", capturedAt: "not a time" }, TZ,
      "2026-11-21T18:42:00.000Z", undefined, "2026-11-21T18:42:00.000Z"],
    ["unknown tz", { localDate: "2026-11-21" }, "Not/AZone", "2026-11-21T12:00:00Z", undefined, null],
    ["DST EDT", { localDate: "2026-11-01", capturedAt: "2026-11-01T01:30:00-04:00" }, TZ,
      "2026-11-01T12:00:00Z", undefined, "2026-11-01T05:30:00.000Z"],
    ["DST EST", { localDate: "2026-11-01", capturedAt: "2026-11-01T01:30:00-05:00" }, TZ,
      "2026-11-01T12:00:00Z", undefined, "2026-11-01T06:30:00.000Z"],
    ["capturedTz", { localDate: "2026-11-21", capturedAt: "2026-11-22T06:30:00.000Z", capturedTz: "America/Denver" }, TZ,
      "2026-11-22T15:00:00Z", undefined, "2026-11-22T06:30:00.000Z"],
    ["legacy msg time", { localDate: "2026-11-21" }, TZ, "2026-11-23T15:00:00Z",
      "2026-11-21T23:15:00.000Z", "2026-11-21T23:15:00.000Z"],
    ["off-date legacy", { localDate: "2026-11-21" }, TZ, "2026-11-23T15:00:00Z",
      "1970-01-01T00:00:00.000Z", "2026-11-21T17:00:00.000Z"],
  ])("%s", (_n, b, tz, now, msgAt, exp) => {
    expect(draftEatenAt(b, tz, new Date(now), msgAt)?.toISOString() ?? null).toBe(exp);
  });

  it("stamps captures and validates schema fields", async () => {
    const NOW = Date.parse("2026-11-22T05:00:00Z");
    for (const [inp, clientAt, accTz, exp] of [
      [{ localDate: "2026-11-21", tz: TZ }, "2026-11-21T23:50:00-05:00", "UTC",
        { capturedAt: "2026-11-22T04:50:00.000Z", capturedTz: TZ }],
      [{ localDate: "2026-11-22", tz: TZ }, "2026-11-22T09:00:00Z", "UTC",
        { capturedAt: "2026-11-22T05:00:00.000Z", capturedTz: TZ }],
      [{ localDate: "2026-11-22", tz: TZ }, "2026-11-20T12:00:00Z", "UTC",
        { capturedAt: "2026-11-22T05:00:00.000Z", capturedTz: TZ }],
      [{ localDate: "2026-11-19" }, undefined, TZ, { capturedTz: TZ }],
      [{ localDate: "2026-11-22", tz: "Not/AZone" }, undefined, TZ,
        { capturedAt: "2026-11-22T05:00:00.000Z", capturedTz: TZ }],
    ] as const) expect(stampCapture(inp, clientAt, accTz, NOW)).toEqual(exp);
    const { capturedAt, capturedTz } = (await import("@/lib/coach/ui-blocks")).logDraftBlockV1Schema.shape;
    expect([capturedAt.safeParse("2026-11-01T01:30:00-05:00").success,
      capturedAt.safeParse("2026-11-01T06:30:00.000Z").success, capturedAt.safeParse("yesterday").success,
      capturedTz.safeParse("America/Denver").success]).toEqual([true, true, false, true]);
  });
});
