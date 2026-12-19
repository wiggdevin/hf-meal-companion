import { describe, expect, it, vi } from "vitest";
import { deleteMedia, draftIdFromPath, fetchOwnedObject, signUpload } from "@/lib/server/media";

function fakeStorage(overrides: Record<string, unknown> = {}, tombstoneErr: unknown = null) {
  const rows: Record<string, unknown>[] = [];
  const bucket = {
    createSignedUploadUrl: vi.fn().mockResolvedValue({ data: { signedUrl: "https://s.test/upload?token=t", path: "u1/x.jpg" },
      error: null }),
    download: vi.fn().mockResolvedValue({ data: new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }), error: null }),
    remove: vi.fn().mockResolvedValue({ error: null }),
    ...overrides,
  };
  const table = {
    insert: vi.fn(async (row: Record<string, unknown>) => { rows.push(row); return { error: null }; }),
    update: vi.fn(() => ({ eq: vi.fn(async () => ({ error: tombstoneErr })) })),
  };
  return { rows, bucket, table, client: { storage: { from: () => bucket }, from: () => table } };
}
const OWN = "media/u1/3f1b1a2c-0000-4000-8000-000000000030.jpg";

describe("media server helpers", () => {
  it("signUpload, fetchOwnedObject, deleteMedia, and draftIdFromPath enforce ownership and error contracts", async () => {
    const ok = fakeStorage();
    const out = await signUpload(ok.client as never, "u1", { kind: "image", contentType: "image/jpeg", bytes: 400_000 });
    expect(out.path).toMatch(/^media\/u1\/[0-9a-f-]{36}\.jpg$/);
    expect(out.expiresInSeconds).toBe(7_200);
    expect(ok.bucket.createSignedUploadUrl).toHaveBeenCalledWith(out.path.replace("media/", ""));
    expect(ok.rows[0]).toMatchObject({ user_id: "u1", kind: "image", bytes: 400_000, path: out.path });
    await expect(signUpload(fakeStorage().client as never, "u1", { kind: "image", contentType: "image/jpeg", bytes: 9_000_000 }))
      .rejects.toMatchObject({ status: 413, code: "too_large" });
    await expect(signUpload(fakeStorage().client as never, "u1", { kind: "image", contentType: "image/heic", bytes: 10 }))
      .rejects.toMatchObject({ status: 415, code: "unsupported_media" });
    const bad = fakeStorage({ createSignedUploadUrl: vi.fn().mockResolvedValue({ data: null, error: { message: "boom" } }) });
    await expect(signUpload(bad.client as never, "u1", { kind: "image", contentType: "image/jpeg", bytes: 400_000 }))
      .rejects.toMatchObject({ status: 500, code: "internal" });
    expect(bad.rows).toHaveLength(1);
    expect(bad.table.update).toHaveBeenCalledWith(expect.objectContaining({ deleted_at: expect.any(String) }));
    const other = fakeStorage();
    await expect(fetchOwnedObject(other.client as never, "u1", "media/u2/a.jpg"))
      .rejects.toMatchObject({ status: 403, code: "media_not_owned" });
    expect(other.bucket.download).not.toHaveBeenCalled();
    const got = await fetchOwnedObject(ok.client as never, "u1", OWN);
    expect(ok.bucket.download).toHaveBeenCalledWith("u1/3f1b1a2c-0000-4000-8000-000000000030.jpg");
    expect([Array.from(got.bytes), got.mimeType]).toEqual([[1, 2, 3], "image/jpeg"]);
    const gone = fakeStorage({ download: vi.fn().mockResolvedValue({ data: null, error: { message: "not found" } }) });
    await expect(fetchOwnedObject(gone.client as never, "u1", OWN)).rejects.toMatchObject({ status: 404, code: "not_found" });
    await deleteMedia(ok.client as never, "media/u1/a.jpg");
    expect(ok.bucket.remove).toHaveBeenCalledWith(["u1/a.jpg"]);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const failDel = fakeStorage({ remove: vi.fn().mockResolvedValue({ error: { message: "storage 503" } }) });
    await expect(deleteMedia(failDel.client as never, "media/u1/a.jpg")).rejects.toThrow(/delete failed/);
    expect(failDel.table.update).not.toHaveBeenCalled();
    spy.mockClear();
    await expect(deleteMedia(fakeStorage({}, { message: "boom" }).client as never, "media/u1/a.jpg")).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalledTimes(1); spy.mockRestore();
    expect([draftIdFromPath("media/u1/11111111-1111-4111-8111-111111111111.m4a"), draftIdFromPath("media/u1/not-a-uuid.jpg")])
      .toEqual(["11111111-1111-4111-8111-111111111111", null]);
  });
});
