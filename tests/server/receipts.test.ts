/** Receipts on the server: the photo is always deleted, only the person's own, and only checked lines are saved. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderHttpError, SchemaRejection } from "@/lib/ai/call";
import { RECEIPT_PROMPT, receiptSchema } from "@/lib/ai/receipt";
import { HttpError } from "@/lib/server/auth";
import { syntheticJpeg, syntheticJpegWithExif } from "../helpers/synthetic-images";
import { expectJson, jsonReq, repeatUuid } from "./_helpers";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), signedIn: vi.fn(), limit: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: mocks.limit }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: mocks.auth }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: mocks.signedIn }));
const { dayOf, draftReceipt, listReceipts, receiptScanEnabled, saveReceipt } = await import("@/lib/server/receipts");
const { GET, POST, PUT } = await import("@/app/api/shopping/receipts/route");
const { DELETE } = await import("@/app/api/shopping/receipts/[id]/route");

const [ME, OTHER, ID] = [repeatUuid("a"), repeatUuid("b"), repeatUuid("1")], PATH = `media/${ME}/${repeatUuid("c")}.jpg`, TODAY = "2026-12-31", NOW = new Date("2026-12-31T18:00:00Z");
const row = (name: string, paid: number, size: number | null, unit: string | null, more = {}) => ({ name, paid, count: 1, size, unit, weighed: false, ...more });
const READ = { kind: "receipt", store: "ALDI", state: "IL", date: "2026-12-30", currency: "USD", lines: [row("Bananas", 1.1, 2.5, "lb", { weighed: true }), row("Large eggs", 2.5, null, null)] };
const draft = (over: { read?: unknown; path?: string; bytes?: Uint8Array; admit?: () => Promise<void>; removeFails?: boolean; gone?: boolean } = {}) => {
  const generate = over.read instanceof Error ? vi.fn().mockRejectedValue(over.read) : vi.fn().mockResolvedValue(over.read ?? READ);
  const removePhoto = over.removeFails ? vi.fn().mockRejectedValue(new Error(`media object delete failed: ${PATH}`)) : vi.fn().mockResolvedValue(undefined);
  const fetchObject = vi.fn(async () => { if (over.gone) throw new HttpError(404, "not_found", "That file is no longer there."); return { bytes: over.bytes ?? syntheticJpeg(), mimeType: "image/jpeg" }; });
  return { generate, removePhoto, fetchObject, answer: draftReceipt({} as never, ME, { mediaPath: over.path ?? PATH, today: TODAY, admit: over.admit ?? (async () => {}) },
    { generate: generate as never, removePhoto: removePhoto as never, fetchObject: fetchObject as never }) };
};
const body = (more: Record<string, unknown> = {}) => ({ receiptId: ID, store: "Aldi", state: "IL", date: "2026-12-30", today: TODAY, lines: [
  row("Bananas", 1.1, 2.5, "lb", { weighed: true }), row("Large eggs", 2.5, 12, "each"), row("Whole milk", 2.9, 128, "fl_oz"), row("Granola", 3.2, 12, "oz")], ...more });
const sent = () => mocks.rpc.mock.calls[0][1];

beforeEach(() => {
  vi.clearAllMocks(); vi.stubEnv("OPENROUTER_ATTESTED", "1"); vi.stubEnv("RECEIPT_SCAN_ENABLED", "1");
  vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "info").mockImplementation(() => {});
  mocks.auth.mockResolvedValue({ userId: ME, client: {} }); mocks.signedIn.mockResolvedValue({ userId: ME, client: {} }); mocks.limit.mockResolvedValue(undefined);
  mocks.rpc.mockResolvedValue({ data: { status: "created", saved: 4, removed: false }, error: null });
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("reading a receipt", () => {
  it("answers with lines to check and deletes the photo", async () => {
    const { answer, removePhoto, generate } = draft();
    expect(await answer).toMatchObject({ store: "Aldi", chain: "Aldi", state: "IL", date: "2026-12-30", lines: [{ name: "Bananas", size: 2.5 }, { name: "Large eggs", size: null, common: { size: 12, unit: "each" } }] });
    expect(removePhoto.mock.calls).toEqual([[{}, PATH]]); expect(removePhoto.mock.invocationCallOrder[0]).toBeGreaterThan(generate.mock.invocationCallOrder[0]);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("sends the photo without its hidden data, and nothing of the account", async () => {
    const { answer, generate } = draft({ bytes: syntheticJpegWithExif() });
    await answer;
    const { payload } = generate.mock.calls[0][0], sentBytes = Buffer.from(payload.imageDataUrl.split(",")[1], "base64").toString("latin1");
    expect([payload.purpose, payload.text]).toEqual(["receiptToPrices", RECEIPT_PROMPT]);
    expect([sentBytes.includes("Exif"), sentBytes.includes("GPS_LAT_LONG"), JSON.stringify(payload).includes(ME)]).toEqual([false, false, false]);
  });
  it("has no place in the answer for a name, a card or a loyalty number", () => {
    const parsed = receiptSchema.parse({ ...READ, cashier: "Ann", card: "4111", lines: [{ ...READ.lines[0], card: "4111" }] });
    expect(JSON.stringify(parsed)).not.toMatch(/Ann|4111/);
  });
  it.each<[string, Parameters<typeof draft>[0], object]>([
    ["the model fails", { read: new ProviderHttpError(503, "openrouter 503") }, { status: 503, code: "provider_unavailable" }],
    ["the answer makes no sense", { read: new SchemaRejection("bad") }, { status: 422, code: "schema_invalid" }],
    ["the photo cannot be read", { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0]) }, { status: 422, code: "unreadable_photo" }],
    ["it was one photo too many", { admit: async () => { throw new HttpError(429, "rate_limited", "Slow down."); } }, { status: 429 }],
    ["it is no receipt", { read: { ...READ, kind: "other", lines: [] } }, { status: 422, code: "not_a_receipt" }],
    ["it is from another country", { read: { ...READ, currency: "CAD" } }, { status: 422, code: "receipt_us_only" }],
    ["it is from Canada", { read: { ...READ, state: "ON" } }, { status: 422, code: "receipt_us_only" }],
    ["nothing says where it is from", { read: { ...READ, store: "Loblaws", state: null, currency: null } }, { status: 422, code: "receipt_us_only" }],
    ["there is no food on it", { read: { ...READ, lines: [row("Shampoo", 4, 12, "fl_oz")] } }, { status: 422, code: "receipt_empty" }],
  ])("deletes the photo also when %s", async (_, over, error) => {
    const { answer, removePhoto } = draft(over);
    await expect(answer).rejects.toMatchObject(error);
    expect(removePhoto).toHaveBeenCalledTimes(1);
  });
  it("needs no currency from a store that is known to be in the United States", async () => {
    for (const read of [{ ...READ, currency: null, state: null }, { ...READ, currency: null, store: "Corner Market" }]) expect((await draft({ read }).answer).lines).toHaveLength(2);
  });
  it("leaves a photo that has not arrived yet to the sweep", async () => {
    const { answer, removePhoto } = draft({ gone: true });
    await expect(answer).rejects.toMatchObject({ status: 404 }); expect(removePhoto).not.toHaveBeenCalled();
  });
  it("says when a receipt can have more lines than one photo gives", async () => {
    const answer = await draft({ read: receiptSchema.parse({ ...READ, lines: Array.from({ length: 90 }, () => row("Bananas", 1, 1, "lb")) }) }).answer;
    expect([answer.lines.length, answer.full]).toEqual([60, true]); expect((await draft().answer).full).toBe(false);
  });
  it("never touches the photo of somebody else", async () => {
    for (const path of [`media/${OTHER}/${repeatUuid("c")}.jpg`, `media/${ME}/../${OTHER}/${repeatUuid("c")}.jpg`]) {
      const { answer, removePhoto, fetchObject, generate } = draft({ path });
      await expect(answer).rejects.toMatchObject({ status: 403 });
      expect([removePhoto, fetchObject, generate].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
    }
  });
  it("still answers when the photo cannot be deleted at once: the sweep has it", async () => {
    expect((await draft({ removeFails: true }).answer).lines).toHaveLength(2);
    expect(vi.mocked(console.error).mock.calls).toEqual([["receipt photo stays for the sweep"]]);
  });
  it("asks no provider without the owner's word for it", async () => {
    vi.stubEnv("OPENROUTER_ATTESTED", "");
    const { answer, generate, removePhoto } = draft();
    await expect(answer).rejects.toMatchObject({ status: 503 });
    expect([generate.mock.calls.length, removePhoto.mock.calls.length]).toEqual([0, 1]);
  });
});

describe("saving a receipt", () => {
  it("saves the checked lines, and says how the store stands", async () => {
    const { created, receipt } = await saveReceipt(ME, body() as never, NOW);
    expect(created).toBe(true); expect(receipt).toMatchObject({ receiptId: ID, saved: 4, removed: false, level: { foods: 3 } });
    expect(receipt.level!.percent).toBeLessThan(0);
    expect(mocks.rpc.mock.calls[0][0]).toBe("shopping_receipt_save");
    expect(sent()).toMatchObject({ p_user_id: ME, p_receipt_id: ID, p_store_name: "Aldi", p_chain: "Aldi", p_region: "IL", p_currency: "USD", p_observed_at: "2026-12-30T12:00:00Z" });
    expect(sent().p_lines).toEqual([
      { food_key: "name:bananas", name: "Bananas", basis: "per_weight", amount: 0.44, quantity: 1, unit: "lb", grams_per_unit: 453.59237, average_key: "APU0000711211", average_ratio: expect.any(Number) },
      { food_key: "name:large eggs", name: "Large eggs", basis: "each", amount: 0.208333, quantity: 1, unit: "each", grams_per_unit: null, average_key: "APU0000708111", average_ratio: expect.any(Number) },
      { food_key: "name:whole milk", name: "Whole milk", basis: "package", amount: 2.9, quantity: 128, unit: "fl_oz", grams_per_unit: null, average_key: "APU0000709112", average_ratio: expect.any(Number) },
      { food_key: "name:granola", name: "Granola", basis: "package", amount: 3.2, quantity: 12, unit: "oz", grams_per_unit: expect.any(Number), average_key: null, average_ratio: null }]);
  });
  it("looks again at a name the person typed, and knows no chain for a shop of its own", async () => {
    await saveReceipt(ME, body({ store: "Corner Market 5550102233", lines: [row("Rice 4111 1111 1111 1111", 2, 1, "lb"), row("My insulin", 30, 1, "each")] }) as never, NOW);
    expect(sent()).toMatchObject({ p_store_name: "Corner Market", p_chain: null }); expect(sent().p_lines.map((l: { name: string }) => l.name)).toEqual(["Rice"]);
  });
  it("saves nothing that is not made of food words, and no street", async () => {
    const typed = ["Zyrtec", "Truvada", "Member John Smith", "VISA 1234", "Bud Light", "Gift card", "Chobani Greek yogurt"];
    await saveReceipt(ME, body({ store: "Walmart 123 Main Street Springfield", lines: typed.map((name) => row(name, 3, 1, "lb")) }) as never, NOW);
    expect(sent()).toMatchObject({ p_store_name: "Walmart", p_chain: "Walmart" }); expect(sent().p_lines.map((l: { name: string }) => l.name)).toEqual(["Greek yogurt"]);
  });
  it("sends the same mark for the same receipt, whatever the day it is sent on", async () => {
    await saveReceipt(ME, body() as never, NOW); await saveReceipt(ME, body({ today: "2027-01-01" }) as never, NOW); await saveReceipt(ME, body({ store: "Lidl" }) as never, NOW);
    const [a, b, c] = mocks.rpc.mock.calls.map((call) => call[1].p_fingerprint);
    expect(b).toBe(a); expect(c).not.toBe(a);
  });
  it.each([["a day to come", { date: "2027-01-05" }], ["no store", { store: "#" }], ["no food", { lines: [row("Shampoo", 4, 12, "fl_oz")] }]])("refuses %s", async (_, more) => {
    await expect(saveReceipt(ME, body(more) as never, NOW)).rejects.toMatchObject({ status: 400 }); expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("tells a repeat from a clash and from a failure", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { status: "existing", saved: 4, removed: true }, error: null });
    expect(await saveReceipt(ME, body() as never, NOW)).toMatchObject({ created: false, receipt: { removed: true } });
    mocks.rpc.mockResolvedValueOnce({ data: { status: "idempotency_conflict" }, error: null });
    await expect(saveReceipt(ME, body() as never, NOW)).rejects.toMatchObject({ status: 409 });
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: "function does not exist" } });
    await expect(saveReceipt(ME, body() as never, NOW)).rejects.toMatchObject({ status: 503 });
  });
  it("takes the phone's day only when it can be right", () => {
    expect(["2026-12-30", "2027-01-01", "2027-01-02", "soon", undefined].map((d) => dayOf(d, NOW))).toEqual(["2026-12-30", "2027-01-01", TODAY, TODAY, TODAY]);
  });
});

describe("the routes", () => {
  const url = "http://test/api/shopping/receipts", put = (b: unknown) => PUT(jsonReq(url, b)), post = (b: unknown) => POST(jsonReq(url, b));
  const remove = (id: string) => DELETE(new Request(`${url}/${id}`, { method: "DELETE" }), { params: Promise.resolve({ id }) });
  it("are off until the flag is set, but a receipt can always be removed, also without Shopping", async () => {
    vi.stubEnv("RECEIPT_SCAN_ENABLED", "");
    expect([(await post({ mediaPath: PATH, agreed: true })).status, (await put(body())).status]).toEqual([404, 404]);
    mocks.rpc.mockResolvedValueOnce({ data: 4, error: null }); mocks.auth.mockRejectedValue(new HttpError(404, "recipe_pilot_unavailable", "Soon."));
    expect((await remove(ID)).status).toBe(200); expect(mocks.rpc.mock.calls).toEqual([["shopping_receipt_remove", { p_user_id: ME, p_receipt_id: ID }]]);
    expect(["", "0", "off", "1", "true", "ON"].map((v) => receiptScanEnabled({ RECEIPT_SCAN_ENABLED: v }))).toEqual([false, false, false, true, true, true]);
  });
  it("read no photo without a yes, and none from another place", async () => {
    for (const b of [{ mediaPath: PATH }, { mediaPath: PATH, agreed: false }, { mediaPath: "media/u/x.jpg", agreed: true }, { mediaPath: PATH, agreed: true, userId: OTHER }]) expect((await post(b)).status).toBe(400);
    expect((await post({ mediaPath: `media/${OTHER}/${repeatUuid("c")}.jpg`, agreed: true })).status).toBe(403);
  });
  it("save once, and say so on a repeat", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    expect(await expectJson(await put(body()), 201)).toMatchObject({ receiptId: ID, saved: 4 });
    mocks.rpc.mockResolvedValueOnce({ data: { status: "existing", saved: 4, removed: false }, error: null });
    expect((await put(body())).status).toBe(200);
  });
  it.each([["an owner", { userId: OTHER }], ["another source", { source: "crowd" }], ["no lines", { lines: [] }], ["a price of nothing", { lines: [row("Rice", 0, 1, "lb")] }], ["a weighed dozen", { lines: [row("Eggs", 3, 12, "each", { weighed: true })] }]])("refuse %s in the body", async (_, more) => {
    expect((await put(body(more))).status).toBe(400); expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("list what the account has, newest first, also while the flag is off", async () => {
    vi.stubEnv("RECEIPT_SCAN_ENABLED", "");
    const other = repeatUuid("2"), saved = (receipt_id: string, store_name: string, day: string) => ({ receipt_id, store_name, observed_at: `${day}T12:00:00+00:00`, shared: store_name === "Lidl" });
    const rows = [saved(ID, "Aldi", "2026-12-01"), saved(other, "Lidl", "2026-12-30"), saved(ID, "Aldi", "2026-12-01")], asked = vi.fn();
    const query: Record<string, unknown> = { range: async () => ({ data: rows, error: null }) };
    for (const op of ["select", "eq", "is", "order"]) query[op] = (...args: unknown[]) => { asked(op, ...args); return query; };
    mocks.signedIn.mockResolvedValue({ userId: ME, client: { from: () => query } });
    expect(await expectJson(await GET(new Request(url)), 200)).toEqual({ receipts: [{ receiptId: other, store: "Lidl", date: "2026-12-30", foods: 1, shared: true }, { receiptId: ID, store: "Aldi", date: "2026-12-01", foods: 2, shared: false }] });
    expect(asked.mock.calls).toEqual(expect.arrayContaining([["eq", "user_id", ME], ["eq", "source", "receipt"], ["is", "deleted_at", null]]));
    query.range = async () => ({ data: null, error: { message: "no such column" } });
    await expect(listReceipts({ from: () => query } as never, ME)).rejects.toMatchObject({ status: 503 });
  });
  it("answer 404 for a receipt that is not there, and 400 for what is no id", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: 0, error: null });
    expect([(await remove(ID)).status, (await remove("x")).status]).toEqual([404, 400]);
  });
});
