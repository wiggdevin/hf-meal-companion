// @vitest-environment jsdom
/** The coach changed the shopping list or the kitchen on one phone, and another phone takes it back. Both read them from the server, which is one in memory here, behind the real routes' schemas. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";
import { NOT_READ_REASON } from "@/lib/coach/undo-newest";
import { UNDO_INVERSE_MAX_BYTES } from "@/lib/coach/undo-types";
import { toUndoView } from "@/lib/server/coach-undo";
import { readStock } from "@/lib/shopping/kitchen-typed";
import type { PantryItem, ShoppingLine } from "@/lib/shopping/types";
import { lineDraft, linePatch, pantryDraft } from "@/lib/shopping/validation";
import type { WeekKnown } from "@/lib/shopping/week/load";
import { TEST_USER } from "@/tests/helpers/account";
import { DATE, freshPhone } from "./fixtures/jados-phone";
import { STAMP } from "./fixtures/rules-stamp";

const mocks = vi.hoisted(() => ({ syncOnce: vi.fn(), readWeek: vi.fn() }));
vi.mock("@/lib/sync/client", async (o) => ({ ...(await o<object>()), syncOnce: mocks.syncOnce, flushOutboxNow: async () => true }));
vi.mock("@/lib/shopping/week/load", async (o) => ({ ...(await o<object>()), readWeek: mocks.readWeek }));

const NOW = new Date(`${DATE}T08:00:00Z`), idOf = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`;
const MILK = idOf(1), BREAD = idOf(2), RICE = idOf(3), EGGS = idOf(4);
const line = (id: string, name: string, over: Partial<ShoppingLine> = {}): ShoppingLine => ({ id, periodId: "p1", origin: "manual", name, identity: null, category: "manual", needGrams: null, confirmedStockGrams: null,
  buyGrams: null, packageGrams: null, purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null, revision: 1, ...over });
const identity = (name: string) => ({ foodRefId: null, foodDbId: null, catalogFoodRevisionId: null, purchaseState: "as_purchased" as const, variantKey: name.toLowerCase() });
const stock = (id: string, name: string, confirmedGrams: number | null): PantryItem => ({ id, userId: "u", name, identity: identity(name), confirmedGrams, confirmedAt: NOW.toISOString(), revision: 1, source: "manual" });
const shop = { lines: [] as ShoppingLine[], pantry: [] as PantryItem[], made: 0 };
/** What the person sees, without ids and revisions: a line that comes back is a new row. */
const seen = () => ({ list: shop.lines.map(({ name, checked, note }) => [name, checked, note]).sort(), kitchen: shop.pantry.map(({ name, confirmedGrams }) => [name, confirmedGrams]).sort() });

type Body = Record<string, unknown>;
function change<T extends { id: string; revision: number }>(rows: T[], id: string, body: Body, next: ((row: T) => T) | null): { rows: T[]; row: T } | null {
  const row = rows.find((r) => r.id === id); if (!row || row.revision !== body.expectedRevision) return null;
  const after = next && { ...next(row), revision: row.revision + 1 };
  return { rows: rows.flatMap((r) => (r !== row ? [r] : after ? [after] : [])), row: after ?? row };
}
const newId = () => idOf(100 + (shop.made += 1)), stale = () => Response.json({ error: "stale_revision" }, { status: 409 });
function answer(url: string, method: string, body: Body): Response {
  if (url === "/api/recipes/access") return Response.json({ enabled: true });
  const period = { id: "p1", startDate: DATE, endDate: "2026-10-18", people: 1, revision: 1, status: "active" }, id = url.split("/").pop()!;
  if (url.startsWith("/api/shopping/pantry")) {
    if (method === "GET") return Response.json({ items: shop.pantry });
    if (method === "POST") {
      const items = readStock(body.typed as string[]).foods.map((food) => {
        const held = shop.pantry.find((r) => r.name === food.name), row = held ? { ...held, confirmedGrams: food.grams, revision: held.revision + 1 } : stock(newId(), food.name, food.grams);
        shop.pantry = [...shop.pantry.filter((r) => r !== held), row]; return row;
      });
      return Response.json({ items, failed: [] });
    }
    if (method === "PUT") {
      const draft = pantryDraft.parse(body.item) as Pick<PantryItem, "name" | "confirmedGrams"> & { id?: string };
      if (!draft.id) { const row = stock(newId(), draft.name, draft.confirmedGrams); shop.pantry = [...shop.pantry, row]; return Response.json({ item: row }); }
      const put = change(shop.pantry, draft.id, body, (row) => ({ ...row, name: draft.name, confirmedGrams: draft.confirmedGrams })); if (!put) return stale();
      shop.pantry = put.rows; return Response.json({ item: put.row });
    }
    const gone = change(shop.pantry, id, body, null); if (!gone) return stale();
    shop.pantry = gone.rows; return Response.json({ deleted: true });
  }
  if (method === "GET") return Response.json(url.startsWith("/api/shopping/periods?") || url === "/api/shopping/periods" ? { periods: [period] } : { period, lines: shop.lines, purchaseWindows: [], readComplete: true });
  if (method === "POST") { const row = line(newId(), "", lineDraft.parse(body.line) as Partial<ShoppingLine>); shop.lines = [...shop.lines, row]; return Response.json({ created: true, line: row }, { status: 201 }); }
  const done = change(shop.lines, id, body, method === "DELETE" ? null : (row) => ({ ...row, ...linePatch.parse(body.patch) } as ShoppingLine)); if (!done) return stale();
  shop.lines = done.rows; return Response.json(method === "DELETE" ? { deleted: true } : { line: done.row });
}

type Kept = Parameters<typeof toUndoView>[0];
let kept: Kept | null;
/** The server's record of the change: what the first phone posts, and what the other one reads. */
const records = (async (input: string, init: RequestInit = {}) => {
  if (init.method === "POST") {
    const said = JSON.parse(String(init.body)) as { actionId: string; kind: string; token: Body; undone?: true };
    kept ??= { id: "u1", action_id: said.actionId, kind: said.kind, inverse: said.token, thread_id: null, message_id: null, record_mode: "legacy", source_check: null, expected_rev: null,
      created_at: NOW.toISOString(), expires_at: "2099-01-01T00:00:00Z", undone_at: null } as unknown as Kept;
    if (said.undone) kept.undone_at ??= NOW.toISOString();
    return Response.json({ undo: toUndoView(kept, NOW) });
  }
  const view = kept && toUndoView(kept, NOW);
  return Response.json({ undos: view ? [{ ...view, ...(view.phoneUndoable ? { token: kept!.inverse } : {}) }] : [], next: null });
}) as unknown as typeof fetch;
const ctx = { owner: TEST_USER, now: NOW, fetchImpl: records };
let n = 0;
const act = (kind: string, rest: object) => ({ kind, actionId: `shop-${n += 1}`, flagged: [], ...rest }) as unknown as CoachAction;
/** One phone makes the change. Then this is another phone: nothing that the first one kept for itself is here. */
async function onTheFirstPhone(a: CoachAction): Promise<CoachAction> {
  const done = await applyCoachAction(a, { ...ctx, rules: STAMP, tz: "UTC", confirmed: true }); if (done.status !== "applied" || !done.token) throw new Error(`not applied: ${JSON.stringify(done)}`);
  await vi.waitFor(() => expect(kept).not.toBeNull()); resetApplyState(); localStorage.clear(); return a;
}
const undo = (a: CoachAction) => undoCoachAction(a.actionId, null, ctx);

const part = (name: string) => ({ mealKey: `${DATE}:meal-1`, name, qty: 4, unit: "oz", role: null, mark: null });
beforeEach(async () => {
  await freshPhone(); kept = null; mocks.syncOnce.mockReset().mockResolvedValue({ pull: { hasMore: false, projectionError: null } });
  Object.assign(shop, { made: 0, lines: [line(MILK, "Whole milk"), line(BREAD, "Bread", { note: "sliced", checked: true })], pantry: [stock(RICE, "Rice", 1000), stock(EGGS, "Egg, whole, large", null)] });
  mocks.readWeek.mockReset().mockImplementation(async (): Promise<Omit<WeekKnown, "today" | "propose">> => ({ parts: async () => ["Chicken breast", "Oats"].map(part), liked: [], avoid: [], pantry: [], metric: false, holds: async () => true, stamp: () => "s1" }) as never);
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => answer(url, init.method ?? "GET", init.body ? JSON.parse(String(init.body)) as Body : {})));
});

const list = () => act("change_shopping_list", { periodId: "p1", lines: [{ lineId: MILK, name: "Whole milk", checked: true, note: "2 cartons" }, { lineId: BREAD, name: "Bread", remove: true }] });
const build = () => act("build_shopping_list", { days: 7 });
const kitchen = () => act("change_kitchen", { typed: ["500 g rice", "oats"], have: readStock(["500 g rice", "oats"]).foods.map(({ name, grams }) => ({ name, grams })), gone: [{ itemId: EGGS, name: "Egg, whole, large" }] });

describe("Undo on another phone", () => {
  it.each([["the lines of the list", list], ["the list from the plan", build], ["the kitchen", kitchen]])("gives back %s", async (_what, make) => {
    const was = seen(), a = await onTheFirstPhone(make()); expect(seen()).not.toEqual(was);
    expect(await undo(a)).toBeUndefined(); expect(seen()).toEqual(was); await vi.waitFor(() => expect(kept!.undone_at).not.toBeNull());
    expect(await undo(a), "a second tap").toEqual({ already: true }); expect(seen()).toEqual(was);
  });
  it("leaves alone what changed since, and says so", async () => {
    const a = await onTheFirstPhone(list()); shop.lines = shop.lines.map((l) => ({ ...l, note: "1 carton", revision: 9 }));
    expect(await undo(a)).toEqual({ note: "Whole milk changed since, so Undo left it alone." }); expect(seen().list).toEqual([["Bread", true, "sliced"], ["Whole milk", true, "1 carton"]]);
    kept = null; const b = await onTheFirstPhone(kitchen()); shop.pantry = shop.pantry.map((r) => (r.name === "Rice" ? { ...r, confirmedGrams: 300, revision: 9 } : r));
    expect(await undo(b)).toEqual({ note: "Rice changed since, so Undo left it alone." }); expect(seen().kitchen).toEqual([["Egg, whole, large", null], ["Rice", 300]]);
  });
  it("changes nothing and keeps the card's Undo without a connection", async () => {
    const a = await onTheFirstPhone(kitchen()), now = seen(); mocks.syncOnce.mockRejectedValueOnce(new Error("offline"));
    await expect(undo(a)).rejects.toThrow(NOT_READ_REASON); expect(seen()).toEqual(now); expect(kept!.undone_at).toBeNull();
  });
  it("fits in the server's record for as many foods as one card can take off", async () => {
    const many = Array.from({ length: 30 }, (_, i) => line(idOf(20 + i), `A food with quite a long name, cooked, number ${i}`, { note: "About 4 lb cooked · 12 meals" })); shop.lines = many;
    await onTheFirstPhone(act("change_shopping_list", { periodId: "p1", lines: many.map(({ id, name }) => ({ lineId: id, name, remove: true })) }));
    expect(JSON.stringify(kept!.inverse).length).toBeLessThan(UNDO_INVERSE_MAX_BYTES);
  });
});
