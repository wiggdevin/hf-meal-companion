/** The feedback route with membership on, and the same route unchanged with it off. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { expectJson, jsonReq } from "../server/_helpers";
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
const { insert, from, rpc } = vi.hoisted(() => { const i = vi.fn(); return { insert: i, from: vi.fn(() => ({ insert: i })), rpc: vi.fn() }; });
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ from, rpc }) }));
const [{ requireUser }, { POST }] = await Promise.all([import("@/lib/server/auth"), import("@/app/api/feedback/route")]);

const USER = "6f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f11";
const MARKER = "marker-7f3a peanut allergy ada@example.test";
const post = (body: unknown) => POST(jsonReq("https://app.test/api/feedback", body));
const LEVELS = ["log", "info", "warn", "error", "debug"] as const;
let logged: () => string;
beforeEach(() => {
  resetRateLimits();
  insert.mockReset().mockResolvedValue({ error: null }); rpc.mockReset().mockResolvedValue({ error: null }); from.mockClear();
  vi.mocked(requireUser).mockResolvedValue({ userId: USER, client: {} as never });
  const spies = LEVELS.map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
  logged = () => spies.flatMap((s) => s.mock.calls.flat()).map((v) => (v instanceof Error ? `${v.stack} ${JSON.stringify(v)}` : JSON.stringify(v))).join("\n");
  vi.stubEnv("VERCEL_ENV", "development");
  vi.stubEnv("MEMBERSHIP_ENABLED", "1");
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("with membership on", () => {
  it("stores the message and its case in one call, and answers as before", async () => {
    const res = await post({ message: "  How do I cancel my membership? ", screen: "/foods", appBuild: "abc" });
    expect(await expectJson(res, 201)).toEqual({ status: "sent" });
    expect(rpc.mock.calls).toEqual([["support_receive", { p_user_id: USER, p_message: "How do I cancel my membership?", p_screen: "/foods",
      p_app_build: "abc", p_category: "cancellation", p_priority: "normal" }]]);
    expect(from).not.toHaveBeenCalled();
  });

  it("keeps the words, the account and the category out of the logs and the answer", async () => {
    const res = await post({ message: MARKER, screen: "/foods" });
    expect(JSON.stringify(await expectJson(res, 201))).toBe('{"status":"sent"}');
    expect(logged()).toContain("length");
    for (const secret of [MARKER, "marker-7f3a", "peanut", USER, "/foods", "restricted"]) expect(logged()).not.toContain(secret);
  });

  it("answers 503 without the words when the database refuses and quotes the row", async () => {
    rpc.mockResolvedValue({ error: { code: "23514", message: `row (${MARKER})`, details: `Failing row contains (${MARKER})`, hint: MARKER } });
    const body = JSON.stringify(await expectJson(await post({ message: MARKER }), 503));
    expect(body).toContain("feedback_unavailable");
    expect(logged()).toContain("23514");
    for (const secret of ["marker-7f3a", "peanut", USER]) expect(body + logged()).not.toContain(secret);
  });
});

it.each([["off", { MEMBERSHIP_ENABLED: "" }], ["in a preview", { VERCEL_ENV: "preview" }]])(
  "with membership %s only the feedback row is written", async (_, env) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    expect(await expectJson(await post({ message: MARKER, screen: "/foods" }), 201)).toEqual({ status: "sent" });
    expect(from.mock.calls).toEqual([["feedback"]]);
    expect(insert.mock.calls).toEqual([[{ user_id: USER, message: MARKER, screen: "/foods", app_build: null }]]);
    expect(rpc).not.toHaveBeenCalled();
  });

describe("one clear request per template", () => {
  it.each([
    "Please do not refund my payment.", "Do not cancel my subscription.", "I was not charged.",
    "Where can I see my invoices? Please refund my payment.", "Where is my invoice and how do I cancel my subscription?",
    "Where is my invoice? I need a lawyer.", "Where is my invoice? Please erase my data.",
    "Where is my invoice? I have an allergy.", "Where is my invoice? I am not safe.",
    "Where is my invoice?\u200b Do not refund my payment.", "Where is my invoice? I paid twice.",
  ])("leaves ambiguous or sensitive text for a person (case %#)", async message => {
    await expectJson(await post({ message }), 201);
    expect(["unknown", "restricted"]).toContain(rpc.mock.calls[0][1].p_category);
    expect(logged()).not.toContain(message);
  });

  it.each([
    ["Where is my invoice?", "billing"], ["Where can I see my invoices?", "billing"],
    ["How do I sign in?", "account_access"], ["The app crashes when I open it.", "technical"],
    ["How do I cancel my membership?", "cancellation"],
  ])("keeps one ordinary question answerable (case %#)", async (message, category) => {
    await expectJson(await post({ message }), 201);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_category: category, p_priority: "normal" });
  });
});
