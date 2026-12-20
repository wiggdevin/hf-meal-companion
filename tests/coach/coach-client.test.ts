import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderHttpError } from "@/lib/ai/call";
import { readOpenRouterStream } from "@/lib/ai/openrouter";
import { coachEnabled } from "@/lib/capabilities";
import { cacheKey, CoachError, draftToProposeResponse, postTurn, readCache, writeCache } from "@/lib/coach-client";
import { defaultSlot } from "@/components/CoachComposedCard";
import { composedButtons } from "@/lib/coach/composed-buttons";
import { EMPTY_COPY, EMPTY_MS, FINALISE_MS, NO_SPEECH_COPY, PERMISSION_COPY, SLOW_COPY,
  initialDictation, nextDictation, transcriptOf, type DictationEvent } from "@/lib/coach/dictation";
import { acceptsCoachStream, parseStreamEvent } from "@/lib/coach/stream-events";
import { unsupportedCopy } from "@/components/VoiceCapture";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { streamTurn } from "@/lib/server/coach-stream";
import { jsonRes, stubLocalStorage } from "@/tests/coach/_w4c1_helpers";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const REQ = { threadId: null, messageId: "m", text: "hi" };
let h: AccountHandle;
const toError = async () => ({ status: 503, body: { error: "coach_unavailable", message: "later" } });
const timedOut = () => ({ status: 503, body: { error: "timeout", message: "late" } });
const bytes = (chunks: string[]) => new ReadableStream<Uint8Array>({
  start(c) { const e = new TextEncoder(); chunks.forEach((s) => c.enqueue(e.encode(s))); c.close(); },
});
const ev = async (r: Response) => (await r.text()).split("\n").map(parseStreamEvent).filter((e) => e !== null);
const runS = (ms: number, run: (d: (t: string) => void) => Promise<unknown>) =>
  streamTurn({ deadlineAt: Date.now() + ms, toError, timedOut, run });
const ndjson = (chunks: string[]) => vi.fn(async (_u: unknown, init?: RequestInit) => {
  expect(new Headers(init?.headers).get("accept")).toContain("application/x-ndjson");
  return new Response(bytes(chunks), { status: 200, headers: { "content-type": "application/x-ndjson; charset=utf-8" } });
});
const postErr = (opts?: Parameters<typeof postTurn>[1]) => postTurn(REQ, opts).catch((e) => e);
const srcFiles = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const f = path.join(dir, n);
  return statSync(f).isDirectory() ? srcFiles(f) : /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) ? [f] : [];
});
beforeEach(() => { vi.restoreAllMocks(); stubLocalStorage(); localStorage.clear(); unbindAccount(); h = bindAccount(A); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("coach client and streaming", () => {
  it("caches last 50 messages with actions, ignores corrupt JSON, and reads legacy arrays", () => {
    expect(cacheKey(h, "t1")).toBe(`smc:u:${A}:coach:t1`);
    const action = { actionId: "a1", kind: "move_slot" as const, date: "2026-09-16",
      slot: "meal-3" as const, time: "19:30", flagged: [] };
    const token = { kind: "move_slot" as const, date: "2026-09-16", slot: "meal-3" as const,
      baseMealId: "dinner", planned: [], previous: null };
    const messages = Array.from({ length: 60 }, (_, i) => ({ id: `m${i}`, role: "user" as const, content: `x${i}`, seq: i }));
    writeCache(h, "t1", { messages, actions: [{ action, status: "applied", token, messageId: "m59" }] });
    const c = readCache(h, "t1");
    expect([c.messages.length, c.messages[0].seq]).toEqual([50, 10]);
    expect(c.actions).toEqual([{ action, status: "applied", token, messageId: "m59" }]);
    localStorage.setItem(cacheKey(h, "t2"), "not json");
    expect(readCache(h, "t2")).toEqual({ messages: [], actions: [] });
    const legacy = [{ id: "m1", role: "user", content: "hello", seq: 1 }];
    localStorage.setItem(cacheKey(h, "t3"), JSON.stringify(legacy));
    expect(readCache(h, "t3")).toEqual({ messages: legacy, actions: [] });
  });

  it("raises CoachError on 429/503 and maps drafts with per-item verdicts", async () => {
    for (const [status, body, exp] of [
      [429, { error: "rate_limited", message: "slow down", retryAfterSeconds: 1800 },
        { code: "rate_limited", retryAfterSeconds: 1800 }],
      [503, { error: "nous_unconfirmed", message: "not yet" }, { status: 503, code: "nous_unconfirmed" }],
    ] as const) {
      vi.stubGlobal("fetch", vi.fn(async () => jsonRes(body, status)));
      const err = await postErr();
      expect([err instanceof CoachError, err]).toEqual([true, expect.objectContaining(exp)]);
    }
    const ref = "3f1b1a2c-0000-4000-8000-00000000002a";
    const ok = draftToProposeResponse({ draftId: "d1", slot: "meal-2",
      items: [{ foodRefId: ref, name: "white rice", grams: 150, catalogFoodRevisionId: 44 }] });
    expect(ok).toMatchObject({ draftId: "d1", method: "text", notes: [] });
    expect(ok.items[0]).toMatchObject({ seq: 0, label: "white rice", grams: 150, qty: 1, unit: "g",
      catalogFoodRevisionId: 44, autoResolved: true, policy: { verdict: "allowed" }, alternatives: [] });
    const unv = draftToProposeResponse({ draftId: "d2", slot: "meal-2",
      items: [{ foodRefId: ref, name: "mystery stew", grams: 200, catalogFoodRevisionId: null, verdict: "unverified" }] });
    expect(unv.items[0].policy).toEqual({ verdict: "unverified" });
  });

  it("streamTurn cancels timers, emits drafts/errors/timeout, and checks Accept", async () => {
    vi.useFakeTimers();
    try {
      const before = vi.getTimerCount();
      const res = runS(38_000, () => new Promise(() => {}));
      expect(vi.getTimerCount()).toBe(before + 1);
      await res.body!.cancel();
      expect(vi.getTimerCount()).toBe(before);
    } finally { vi.useRealTimers(); }
    const ok = runS(5_000, async (d) => { d("Oats"); d("Oats and berries"); return { threadId: "t1" }; });
    expect(ok.headers.get("content-type")).toContain("application/x-ndjson");
    expect(await ev(ok)).toEqual([{ t: "draft", text: "Oats" }, { t: "draft", text: "Oats and berries" },
      { t: "turn", body: { threadId: "t1" } }]);
    expect(await ev(runS(5_000, async () => { throw new Error("boom"); })))
      .toEqual([{ t: "error", status: 503, body: { error: "coach_unavailable", message: "later" } }]);
    let finish!: (v: unknown) => void;
    const read = ev(runS(20, () => new Promise((r) => { finish = r; })));
    await new Promise((r) => setTimeout(r, 40));
    finish({ threadId: "late" });
    expect(await read).toEqual([{ t: "error", status: 503, body: { error: "timeout", message: "late" } }]);
    expect(["application/x-ndjson, application/json", "application/json", null].map(acceptsCoachStream))
      .toEqual([true, false, false]);
  });

  it("postTurn reads split NDJSON drafts, errors, EOF timeouts, JSON fallbacks, and plain calls", async () => {
    const drafts: string[] = [];
    vi.stubGlobal("fetch", ndjson(["{\"t\":\"draft\",\"text\":\"Oa", "ts\"}\n{\"t\":\"draft\",\"text\":\"Oats!\"}\n",
      "{\"t\":\"turn\",\"body\":{\"threadId\":\"t1\",\"messages\":[]}}\n"]));
    expect((await postTurn(REQ, { onDraft: (t) => drafts.push(t) })).threadId).toBe("t1");
    expect(drafts).toEqual(["Oats", "Oats!"]);
    vi.stubGlobal("fetch", ndjson(["{\"t\":\"error\",\"status\":429,\"body\":{\"error\":\"rate_limited\","
      + "\"message\":\"slow\",\"retryAfterSeconds\":60}}\n"]));
    const e1 = await postErr({ onDraft: () => {} });
    expect([e1 instanceof CoachError, e1]).toEqual([true,
      expect.objectContaining({ status: 429, code: "rate_limited", retryAfterSeconds: 60 })]);
    vi.stubGlobal("fetch", ndjson(["{\"t\":\"draft\",\"text\":\"Oats\"}\n"]));
    expect(await postErr({ onDraft: () => {} })).toMatchObject({ status: 503, code: "timeout" });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ threadId: "t2", messages: [] })));
    expect((await postTurn(REQ, { onDraft: () => {} })).threadId).toBe("t2");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "unauthorized", message: "Sign in" }, { status: 401 })));
    expect(await postErr({ onDraft: () => {} })).toMatchObject({ status: 401 });
    const spy = vi.fn(async (_u: unknown, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("accept")).toBeNull();
      return Response.json({ threadId: "t3", messages: [] });
    });
    vi.stubGlobal("fetch", spy);
    await postTurn(REQ);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("readOpenRouterStream joins deltas and rejects mid-stream or truncated errors", async () => {
    const sse = (lines: string[]) => new Response(bytes(lines.map((l) => `${l}\n`)));
    const seen: string[] = [];
    const ok = await readOpenRouterStream(sse([
      ": OPENROUTER PROCESSING", "",
      "data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"kind\\\":\"}}]}",
      "data: {\"choices\":[{\"delta\":{\"content\":\"\\\"final\\\"}\"}}]}",
      "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}],"
        + "\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":4,\"cost\":0.002}}", "data: [DONE]",
    ]), (t) => seen.push(t));
    expect(ok).toEqual({ text: "{\"kind\":\"final\"}", inputTokens: 10, outputTokens: 4, costUsd: 0.002, finishReason: "stop" });
    expect(seen).toEqual(["", "{\"kind\":", "{\"kind\":\"final\"}"]);
    const mid = await readOpenRouterStream(sse(["data: {\"choices\":[{\"delta\":{\"content\":\"{\"}}]}",
      "data: {\"error\":{\"code\":503,\"message\":\"echo of the prompt\"}}"]), () => {}).catch((e) => e);
    expect([mid instanceof ProviderHttpError, mid.status, mid.message.includes("prompt")]).toEqual([true, 503, false]);
    for (const tail of ["{\\\"kind", "{\\\"kind\\\":\\\"final\\\"}"]) {
      const eof = await readOpenRouterStream(
        sse([`data: {"choices":[{"delta":{"content":"${tail}"}}]}`]), () => {}).catch((e) => e);
      expect([eof instanceof ProviderHttpError, eof.status]).toEqual([true, 502]);
    }
  });
});

it("coachEnabled matches only 1/true and is the sole reader of COACH_ENABLED", () => {
  expect([coachEnabled({ COACH_ENABLED: "1" }), coachEnabled({ COACH_ENABLED: "true" })]).toEqual([true, true]);
  for (const v of ["0", "false", "", "maybe", undefined]) expect(coachEnabled({ COACH_ENABLED: v }), String(v)).toBe(false);
  const root = process.cwd();
  const hits = ["app", "lib", "components"].flatMap((d) => srcFiles(path.join(root, d)))
    .filter((f) => !f.endsWith(path.join("lib", "capabilities.ts")))
    .filter((f) => /process\.env\.COACH_ENABLED/.test(readFileSync(f, "utf8")));
  expect(hits.map((f) => path.relative(root, f))).toEqual([]);
});

describe("composedButtons and dictation state machine", () => {
  const items = [{ foodRefId: "egg", grams: 100 }];
  const cards = [
    { items, slot: null }, { items, slot: "meal-3" },
    { items, slot: null, pendingSlots: [{ slot: "meal-2", label: "Meal 2" }] },
    { items, slot: "meal-1", pendingSlots: [{ slot: "meal-2", label: "Meal 2" }, { slot: "meal-4", label: "Meal 4" }] },
  ];
  it("matches defaultSlot, gates Put it in, handles empty foods, and lists pending meals", () => {
    for (const card of cards) {
      const o = composedButtons(card);
      const first = defaultSlot(card as never);
      expect([o.slots[0] ?? null, o.kinds.includes("set_slot_meal")]).toEqual([first, first !== null]);
      expect(o.kinds).toEqual(expect.arrayContaining(["log_meal", "save_recipe"]));
    }
    expect(composedButtons({ items: [], slot: "meal-3" })).toEqual({ kinds: [], slots: [] });
    expect([composedButtons(cards[3]).slots, composedButtons(cards[2]).slots])
      .toEqual([["meal-1", "meal-2", "meal-4"], ["meal-2"]]);
  });

  it("keeps dictation copy, timings, transitions, and error mappings aligned with spec", () => {
    const run = (es: DictationEvent[]) => es.reduce(nextDictation, initialDictation());
    const [P, R, F]: DictationEvent[] = [{ type: "press" }, { type: "release" }, { type: "finalised" }];
    const seg = (text: string, final: boolean): DictationEvent => ({ type: "segment", text, final });
    expect(PERMISSION_COPY).toBe(unsupportedCopy("permission-denied"));
    for (const c of [EMPTY_COPY, NO_SPEECH_COPY, PERMISSION_COPY, SLOW_COPY]) expect(c).not.toContain("!");
    expect([EMPTY_COPY, NO_SPEECH_COPY, SLOW_COPY, FINALISE_MS, EMPTY_MS]).toEqual([
      "I did not catch that. Tap Record to try again.", "I did not hear anything. Tap Record to try again.",
      "Transcribing is slow right now. Type it, or try again.", 800, 3_000]);
    const live = run([P, seg("add watermelon", true), seg("to my avoid", false)]);
    expect([live.phase, transcriptOf(live)]).toEqual(["listening", "add watermelon to my avoid"]);
    expect(run([P, seg("add watermelon to my avoid list", true), R]))
      .toMatchObject({ phase: "sent", text: "add watermelon to my avoid list" });
    const held = run([P, seg("add watermelon", false), R]);
    expect(held.phase).toBe("finalising");
    expect(nextDictation(held, seg("add watermelon", true))).toMatchObject({ phase: "sent", text: "add watermelon" });
    expect(nextDictation(held, F)).toMatchObject({ phase: "sent", text: "add watermelon" });
    expect(run([P, R]).phase).toBe("finalising");
    const empty = run([P, R, F]);
    expect(empty).toMatchObject({ phase: "empty", text: "", notice: { text: EMPTY_COPY, ms: EMPTY_MS } });
    expect([run([P, seg("   ", true), R, F]).phase, nextDictation(empty, { type: "notice_expired" }).notice,
      nextDictation(empty, P).notice]).toEqual(["empty", null, null]);
    const listening = run([P]);
    expect(nextDictation(listening, { type: "error", code: "aborted" })).toEqual(listening);
    expect(nextDictation(run([P, { type: "error", code: "network" }]), P).fallback).toBe(true);
    const idle = nextDictation(run([P, seg("hello", true), R]), { type: "settled" });
    expect([idle.phase, idle.text, transcriptOf(idle), nextDictation(initialDictation(), R).phase])
      .toEqual(["idle", "", "", "idle"]);
    for (const [code, phase, text, fallback] of [
      ["not-allowed", "error", PERMISSION_COPY, false], ["NotAllowedError", "error", PERMISSION_COPY, false],
      ["no-speech", "error", NO_SPEECH_COPY, false], ["network", "idle", null, true],
      ["service-not-allowed", "idle", null, true], ["audio-capture", "idle", null, true],
      ["language-not-supported", "idle", null, true],
    ] as const) {
      const s = run([P, { type: "error", code }]);
      expect([s.phase, s.notice?.text ?? null, s.fallback], code).toEqual([phase, text, fallback]);
    }
  });
});
