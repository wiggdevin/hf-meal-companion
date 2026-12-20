import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_DOCUMENT_BODY } from "@/lib/plan/document-types";
import { HttpError } from "@/lib/server/auth";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { MEDIA_PATH, postJson } from "./_doc";

vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ admin: true }) }));
vi.mock("@/lib/server/plan-document", () => ({ readDocument: vi.fn(async () => ({ kind: "other" })) }));
vi.mock("@/lib/server/plan-inspire", () => ({ inspire: vi.fn(async () => ({ kind: "unknown", title: null, ingredients: [] })) }));

const { requireUser } = await import("@/lib/server/auth");
const { readDocument } = await import("@/lib/server/plan-document");
const { inspire } = await import("@/lib/server/plan-inspire");
const { POST: documentPOST } = await import("@/app/api/plan/document/route");
const { POST: inspirePOST } = await import("@/app/api/plan/inspire/route");
const userClient = { user: true };
const docBody = { kind: "text", text: "Lunch: chicken 150 g", localDate: "2026-10-05", slot: "meal-2", slotTime: "12:30" };
const photoBody = { kind: "photo", localDate: "2026-10-05", mediaPath: MEDIA_PATH };
beforeEach(() => {
  resetRateLimits();
  vi.mocked(readDocument).mockClear();
  vi.mocked(inspire).mockClear();
  vi.mocked(requireUser).mockResolvedValue({ userId: "u1", client: userClient } as never);
});
describe.each([
  { path: "/api/plan/document", handler: documentPOST, reader: readDocument, body: docBody, cap: 8, ip: "10.0.0",
    bigBody: { ...docBody, text: "x".repeat(MAX_DOCUMENT_BODY) } },
  { path: "/api/plan/inspire", handler: inspirePOST, reader: inspire, body: photoBody, cap: 20, ip: "10.0.1",
    bigBody: { ...photoBody, pad: "x".repeat(4 * 1024) } },
])("$path", ({ path, handler, reader, body, cap, ip, bigBody }) => {
  it("enforces auth, client forwarding, per-user burst cap and body size limit", async () => {
    vi.mocked(requireUser).mockRejectedValueOnce(new HttpError(401, "unauthorized", "Sign in."));
    expect((await handler(postJson(path, body))).status).toBe(401);
    expect(reader).not.toHaveBeenCalled();
    expect((await handler(postJson(path, body))).status).toBe(200);
    expect(vi.mocked(reader).mock.calls[0].slice(0, 3)).toEqual([{ admin: true }, userClient, "u1"]);
    resetRateLimits(); vi.mocked(reader).mockClear();
    for (let i = 0; i < cap; i += 1) expect((await handler(postJson(path, body, `${ip}.${i}`))).status).toBe(200);
    expect((await handler(postJson(path, body, `${ip}.99`))).status).toBe(429);
    resetRateLimits();
    expect((await handler(postJson(path, bigBody))).status).toBe(413);
    expect(reader).toHaveBeenCalledTimes(cap);
  });
});
it("/api/plan/document refuses reads failing phone schema (re-audit r1 #5)", async () => {
  vi.mocked(readDocument).mockResolvedValueOnce({ kind: "menu", title: null, ingredients: [], menu: [
    { name: "Bowl", kcal: 500, protein: 30, carbs: 50, fat: 15, tip: null, check: "x".repeat(200) }] } as never);
  const res = await documentPOST(postJson("/api/plan/document", docBody));
  expect([res.status, (await res.json()).message]).toEqual([502, expect.stringMatching(/Couldn.t read that file/)]);
});
