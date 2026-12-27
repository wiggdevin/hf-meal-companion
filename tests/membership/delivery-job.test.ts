/** The billing job sends emails after the events, and nothing about an email changes how events are handled. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const HOLD = vi.hoisted(() => ({ order: [] as string[], emails: vi.fn(), sender: vi.fn(), drain: vi.fn(), replies: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({}) }));
vi.mock("@/lib/server/billing/stripe", () => ({ stripeProvider: () => ({}) }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: async () => undefined }));
vi.mock("@/lib/server/billing/drain-events", () => ({ drainEvents: HOLD.drain }));
vi.mock("@/lib/server/delivery/resend", () => ({ resendSender: HOLD.sender }));
vi.mock("@/lib/server/delivery/notices", () => ({ sendDueNotices: HOLD.emails }));
vi.mock("@/lib/server/support/reply", () => ({ endUnconfirmedReplies: HOLD.replies }));
const { POST } = await import("@/app/api/jobs/billing-events/route");

const DRAINED = { processed: 2, retried: 0, lost: 0 };
const SENT = { sent: 1, suppressed: 0, failed: 0, retried: 0 };
const run = async () => {
  const res = await POST(new Request("https://app.test/api/jobs/billing-events", { method: "POST", headers: { authorization: "Bearer job" } }));
  return [res.status, await res.json()];
};
beforeEach(() => {
  HOLD.order.length = 0;
  HOLD.drain.mockReset().mockImplementation(async () => { HOLD.order.push("events"); return DRAINED; });
  HOLD.emails.mockReset().mockImplementation(async () => { HOLD.order.push("emails"); return SENT; });
  HOLD.replies.mockReset().mockResolvedValue(0);
  HOLD.sender.mockReset().mockReturnValue({});
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  for (const [k, v] of [["MEMBERSHIP_ENABLED", "1"], ["VERCEL_ENV", "development"], ["CRON_SECRET", "job"]]) vi.stubEnv(k!, v!);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it("handles every event before the first email", async () => {
  expect([await run(), HOLD.order]).toEqual([[200, { ...DRAINED, emails: SENT }], ["events", "emails"]]);
});

it("sends nothing while events still wait, and does in the next run that handles them all", async () => {
  HOLD.drain.mockResolvedValueOnce({ ...DRAINED, incomplete: true });
  expect([await run(), HOLD.order]).toEqual([[200, { ...DRAINED, incomplete: true }], []]);
  expect([await run(), HOLD.order]).toEqual([[200, { ...DRAINED, emails: SENT }], ["events", "emails"]]);
});

it("sends nothing while email is not set up", async () => {
  HOLD.sender.mockReturnValue(null);
  expect([await run(), HOLD.order]).toEqual([[200, DRAINED], ["events"]]);
});

it.each([
  ["the email settings are malformed", () => HOLD.sender.mockImplementation(() => { throw new Error("RESEND_API_KEY is missing"); })],
  ["the email run fails", () => HOLD.emails.mockRejectedValue(new Error("down"))],
])("reports the events as handled, once, when %s", async (_name, arrange) => {
  arrange();
  expect([await run(), HOLD.drain.mock.calls.length]).toEqual([[200, { ...DRAINED, emails: "failed" }], 1]);
});

it("does not wait for an email run that hangs", async () => {
  vi.useFakeTimers();
  HOLD.emails.mockReturnValue(new Promise(() => undefined));
  const done = run();
  await vi.advanceTimersByTimeAsync(80_000);
  expect(await done).toEqual([200, { ...DRAINED, emails: "failed" }]);
});

it("ends unconfirmed support replies in every run, and handles the events also when that fails", async () => {
  expect([await run(), HOLD.replies.mock.calls.length]).toEqual([[200, { ...DRAINED, emails: SENT }], 1]);
  HOLD.replies.mockRejectedValueOnce(new Error("down"));
  expect([await run(), HOLD.order]).toEqual([[200, { ...DRAINED, emails: SENT }], ["events", "emails", "events", "emails"]]);
});
