import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FEEDBACK_DAILY_LIMIT, FEEDBACK_LOG_PREFIX, FEEDBACK_MAX_CHARS } from "@/lib/feedback";
import { HttpError } from "@/lib/server/auth";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { expectJson, jsonReq } from "./_helpers";
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
const { insert, from } = vi.hoisted(() => { const i = vi.fn(); return { insert: i, from: vi.fn(() => ({ insert: i })) }; });
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ from }) }));
vi.mock("server-only", () => ({}));
const [{ requireUser }, { POST }] = await Promise.all([import("@/lib/server/auth"), import("@/app/api/feedback/route")]);
const USER = "6f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f11";
const post = (body: unknown, headers?: Record<string, string>) => POST(jsonReq("https://app.test/api/feedback", body, { headers }));
let info: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  resetRateLimits(); insert.mockReset().mockResolvedValue({ error: null }); from.mockClear();
  const deny = () => { throw new Error("the session client must not write feedback"); };
  vi.mocked(requireUser).mockResolvedValue({ userId: USER, client: { from: deny } as never });
  info = vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); });
it.each<[string, unknown]>([
  ["empty message", { message: "" }], ["whitespace message", { message: "   \n " }],
  ["over 2,000 chars", { message: "x".repeat(FEEDBACK_MAX_CHARS + 1) }], ["missing message", { screen: "/foods" }],
  ["screen query", { message: "hi", screen: "/foods?email=a@b.c" }], ["URL screen", { message: "hi", screen: "https://evil.test/" }],
  ["malformed build", { message: "hi", appBuild: "abc def" }], ["unknown field", { message: "hi", email: "a@b.c" }],
  ["non-object", ["hi"]], ["non-JSON", "not json"],
])("refuses %s with 400 and writes nothing", async (_, body) => {
  expect(await expectJson(await post(body), 400)).toMatchObject({ error: "bad_request" });
  expect(insert).not.toHaveBeenCalled();
});
it("refuses oversize with 413, accepts 2,000 chars, and requires auth", async () => {
  expect((await post({ message: "hi" }, { "content-length": "100000" })).status).toBe(413);
  expect(insert).not.toHaveBeenCalled();
  expect((await post({ message: "y".repeat(FEEDBACK_MAX_CHARS) })).status).toBe(201);
  insert.mockClear();
  vi.mocked(requireUser).mockRejectedValueOnce(new HttpError(401, "unauthorized", "Sign in to continue."));
  const res = await post({ message: "hello" });
  expect([res.status, res.headers.get("cache-control")]).toEqual([401, "private, no-store"]);
  expect(insert).not.toHaveBeenCalled();
});
it("inserts via admin client with redacted log and defaults null optional fields", async () => {
  const message = "  The swap sheet closed on its own when I tapped rice.  ";
  const res = await post({ message, screen: "/foods", appBuild: "abc123" });
  expect([await expectJson(res, 201), res.headers.get("cache-control")]).toEqual([{ status: "sent" }, "private, no-store"]);
  expect(from).toHaveBeenCalledWith("feedback");
  expect(insert).toHaveBeenCalledWith({ user_id: USER, message: message.trim(), screen: "/foods", app_build: "abc123" });
  const [prefix, line] = info.mock.calls[0] as [string, string];
  expect([info.mock.calls.length, prefix, JSON.parse(line)])
    .toEqual([1, FEEDBACK_LOG_PREFIX, { length: message.trim().length }]);
  for (const secret of [USER, "userId", "/foods", "screen", "swap sheet"]) expect(line).not.toContain(secret);
  await post({ message: "hello", screen: null });
  expect(insert).toHaveBeenLastCalledWith({ user_id: USER, message: "hello", screen: null, app_build: null });
});
it("returns 503 without leaking text on error and limits to daily cap", async () => {
  const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
  insert.mockResolvedValueOnce({ error: { code: "42P01", message: "relation \"feedback\" does not exist" } });
  expect(await expectJson(await post({ message: "secret words" }), 503)).toMatchObject({ error: "feedback_unavailable" });
  for (const call of err.mock.calls) expect(JSON.stringify(call)).not.toContain("secret words");
  insert.mockClear();
  resetRateLimits();
  for (let i = 0; i < FEEDBACK_DAILY_LIMIT + 2; i += 1) await post({ message: "" });
  for (let i = 0; i < FEEDBACK_DAILY_LIMIT; i += 1) expect((await post({ message: `note ${i}` })).status).toBe(201);
  expect((await post({ message: "one more" })).status).toBe(429);
  expect(insert).toHaveBeenCalledTimes(FEEDBACK_DAILY_LIMIT);
});
