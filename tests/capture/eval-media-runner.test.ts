import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inventoryCases, runLine, type EvalLine } from "@/scripts/ai-eval";

const b = vi.hoisted(() => ({ propose: vi.fn(), sign: vi.fn(), put: vi.fn(), remove: vi.fn() }));
vi.mock("@/lib/server/capture", () => ({ proposeDraft: b.propose }));
vi.mock("@/lib/server/media", () => ({ signUpload: b.sign, deleteMedia: b.remove }));
vi.mock("@/lib/capture/upload", () => ({ putSignedUpload: b.put }));
const db = {} as SupabaseClient;
const path = "media/test-user/77777777-7777-4777-8777-777777777777.png";
let dir: string;
const run = (client = db) => {
  const media = join(dir, "label.png");
  writeFileSync(media, Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2vXYAAAAASUVORK5CYII=", "base64"));
  const line: EvalLine = { method: "label", slot: "meal-1", localDate: "2026-11-14", media, expect: [] };
  return runLine(client, db, "test-user", line, inventoryCases([line])[0]);
};
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "capture-media-")); vi.resetAllMocks();
  b.sign.mockResolvedValue({ path, uploadUrl: "https://example.test/upload", expiresInSeconds: 60 });
  b.put.mockResolvedValue(null); b.remove.mockResolvedValue(undefined);
  b.propose.mockResolvedValue({ draftId: "draft", method: "label", items: [], notes: [], spend: { usedToday: 0, softCap: 0 } });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("live-only fixture boundary", () => {
  it("uploads, runs capture, cleans up, classifies errors, and separates setup/evaluation failures", async () => {
    expect((await run()).status).toBe("unlabelled");
    expect(b.propose).toHaveBeenCalledWith(db, db, "test-user",
      { method: "label", slot: "meal-1", localDate: "2026-11-14", tz: "UTC", mediaPath: path });
    expect(b.remove).toHaveBeenCalledWith(db, path);
    b.remove.mockRejectedValueOnce(new Error("storage unavailable"));
    expect(await run()).toMatchObject({ status: "unlabelled", cleanupError: expect.stringContaining("cleanup failed") });
    for (const [code, status] of [["provider_unavailable", "service_unavailable"], ["spend_cap", "capture_failure"]]) {
      b.propose.mockRejectedValueOnce(Object.assign(new Error(code), { code }));
      expect(await run()).toMatchObject({ status, errorCode: code });
      expect(b.remove).toHaveBeenCalledWith(db, path);
    }
    b.propose.mockClear(); b.put.mockResolvedValueOnce(503);
    expect(await run()).toMatchObject({ status: "setup_failure", captureInvoked: false });
    expect(b.propose).not.toHaveBeenCalled(); expect(b.remove).toHaveBeenCalledWith(db, path);
    b.propose.mockResolvedValueOnce({ draftId: "draft", method: "label", notes: [], spend: { usedToday: 0, softCap: 0 },
      items: [{ label: "milk", grams: 100, foodRefId: "ref-milk", autoResolved: true, alternatives: [] }] });
    const bad = { from: () => ({ select: () => ({ in: async () => ({ data: null, error: { message: "down" } }) }) }) };
    expect(await run(bad as unknown as SupabaseClient)).toMatchObject({ status: "evaluation_failure", captureInvoked: true });
    expect(b.remove).toHaveBeenCalledWith(db, path);
  });
});
