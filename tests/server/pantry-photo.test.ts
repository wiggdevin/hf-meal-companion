import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AttestationRefused } from "@/lib/ai/attestation";
import { SchemaRejection } from "@/lib/ai/call";
import { confirmPantryPhoto, draftPantryPhoto, MAX_PANTRY_PHOTO_BYTES } from "@/lib/server/pantry-photo";
import { syntheticJpeg, syntheticJpegWithExif, syntheticPng } from "../helpers/synthetic-images";
import { type DbRow, makeFakeSupabase, repeatUuid } from "./_helpers";
const PATH = `media/${repeatUuid("a")}/${repeatUuid("b")}.jpg`;
const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const runDraft = (gen: ReturnType<typeof vi.fn>, bytes: Uint8Array = syntheticJpeg(), mimeType = "image/jpeg", user = "u1") =>
  draftPantryPhoto({} as never, user, PATH, { generate: gen as never, fetchObject: async () => ({ bytes, mimeType }) });
const reply = (kind = "ingredients", ingredients: string[] = []) => vi.fn().mockResolvedValue({ kind, title: null, ingredients });
const imgBuf = (gen: ReturnType<typeof vi.fn>) => Buffer.from(gen.mock.calls[0][0].payload.imageDataUrl.split(",")[1], "base64");
function pantryDb(failName?: string) {
  const inserted: DbRow[] = [];
  const client = makeFakeSupabase({}, { onQuery: (s) => {
    if (s.op !== "insert") return undefined;
    const row = s.payload as DbRow;
    inserted.push(row);
    return row.name === failName ? { data: null, error: { code: "23505", message: "duplicate" } }
      : { data: { ...row, id: `row-${inserted.length}`, confirmed_at: "2026-10-07T00:00:00Z", rev: 1 }, error: null };
  } });
  return { client, inserted };
}
beforeEach(() => { vi.stubEnv("OPENROUTER_ATTESTED", "1"); });
afterEach(() => { vi.unstubAllEnvs(); });
describe("draftPantryPhoto & confirmPantryPhoto", () => {
  it("cleans kind:ingredients, drops other kinds, pins prompt, strips EXIF/GPS, and logs byte size (W155)", async () => {
    expect(await runDraft(reply("ingredients", ["Eggs", "eggs", " Spinach "]))).toEqual({ items: ["Eggs", "Spinach"] });
    expect(await runDraft(reply("unknown", ["rice"]))).toEqual({ items: [] });
    const [info, gen] = [vi.spyOn(console, "info").mockImplementation(() => {}), reply()];
    await runDraft(gen, syntheticJpegWithExif());
    const { payload } = gen.mock.calls[0][0];
    expect([payload.purpose, Object.keys(payload), payload.text.includes("wants to cook from this photo"),
      /meant to be about \d+ kcal/i.test(payload.text), payload.text.includes("u1"),
      /^data:image\/jpeg;base64,/.test(payload.imageDataUrl)])
      .toEqual(["photoToIdeas", expect.arrayContaining(["purpose", "text", "imageDataUrl"]), true, false, false, true]);
    const buf = imgBuf(gen);
    expect(info.mock.calls.filter((c) => c[0] === "[media-telemetry]").map((c) => c[1]))
      .toEqual([{ purpose: "pantryPhoto", image_bytes: buf.byteLength }]);
    info.mockRestore();
    expect([buf.toString("latin1").includes("Exif"), buf.toString("latin1").includes("GPS_LAT_LONG")]).toEqual([false, false]);
  });
  it.each([["unparseable", new Uint8Array([0xff, 0xd8, 0xff, 0]), "image/jpeg", { status: 422, code: "unreadable_photo" }],
    ["non-image", syntheticJpeg(), "audio/mp4", { status: 415 }],
    ["oversized", new Uint8Array(MAX_PANTRY_PHOTO_BYTES + 1), "image/jpeg", { status: 413, code: "too_large" }],
  ])("refuses %s objects before provider call", async (kind, bytes, mime, expected) => {
    if (kind === "oversized") bytes.set(syntheticJpeg());
    const gen = vi.fn();
    await expect(runDraft(gen, bytes, mime)).rejects.toMatchObject(expected);
    expect(gen).not.toHaveBeenCalled();
  });
  it("answers 503 with 0 calls when OpenRouter unavailable and never falls back", async () => {
    vi.stubEnv("OPENROUTER_ATTESTED", "");
    const gen = vi.fn();
    await expect(runDraft(gen, syntheticPng(), "image/png")).rejects.toMatchObject({ status: 503 });
    expect(gen).not.toHaveBeenCalled();
    vi.stubEnv("OPENROUTER_ATTESTED", "1");
    await expect(runDraft(vi.fn().mockRejectedValue(new AttestationRefused()))).rejects.toMatchObject({ status: 503 });
    await expect(runDraft(vi.fn().mockRejectedValue(new SchemaRejection("bad reply")), syntheticJpeg(), "image/jpeg", "u2"))
      .rejects.toMatchObject({ status: 422, code: "schema_invalid" });
  });
  it("confirm writes photo rows with distinct valid UUIDs, deterministic retries, and continues past collisions", async () => {
    const { client, inserted } = pantryDb();
    const { written, failed } = await confirmPantryPhoto(client, "u1",
      [{ name: "Eggs", grams: null }, { name: "Milk", grams: 500 }], repeatUuid("1"));
    expect([written.length, failed, inserted.every((r) => r.source === "photo")]).toEqual([2, [], true]);
    expect(written.map((i) => [i.source, i.confirmedGrams])).toEqual([["photo", null], ["photo", 500]]);
    const ids = inserted.map((r) => r.request_id as string);
    expect([ids.every((id) => UUID4.test(id)), new Set(ids).size]).toEqual([true, ids.length]);
    const retry = pantryDb();
    await confirmPantryPhoto(retry.client, "u1", [{ name: "Eggs", grams: null }], repeatUuid("2"));
    await confirmPantryPhoto(retry.client, "u1", [{ name: "Eggs", grams: null }], repeatUuid("2"));
    expect(retry.inserted[0].request_id).toBe(retry.inserted[1].request_id);
    const hit = await confirmPantryPhoto(pantryDb("Milk").client, "u1",
      [{ name: "Eggs", grams: null }, { name: "Milk", grams: 500 }, { name: "Spinach", grams: 200 }], repeatUuid("1"));
    expect(hit.written.map((i) => i.name)).toEqual(["Eggs", "Spinach"]);
    expect(hit.failed).toEqual([{ name: "Milk", status: 409, code: "pantry_identity_exists",
      message: "This food is already in your pantry. Reload and edit its confirmed amount." }]);
  });
});
