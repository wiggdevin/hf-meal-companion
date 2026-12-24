// @vitest-environment jsdom
/** "Confirm stock" on a list item saves against the pantry amount on the screen, never over one that another device saved since. */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ShoppingRoot from "@/components/ShoppingRoot";
import { unbindAccount } from "@/lib/device/account";
import { localToday } from "@/lib/shopping/labels";
import type { PantryItem } from "@/lib/shopping/types";
import { bindReady, btn, clickBtn, fBtn, fill, jsonRes, lbl, mkPantry, mkPeriod, mkPlanLine, tap, USER } from "./_s3_ui";

vi.mock("@/components/shopping/BuildListSlot", () => ({ default: () => null }));
const today = localToday(), PERIOD = mkPeriod("22222222-2222-4222-8222-222222222222", today, today);
const LINE = mkPlanLine({ id: "l-rice", periodId: PERIOD.id, name: "Rice" });
const rice = (over: Partial<PantryItem> = {}) => mkPantry({ id: "i-rice", userId: USER, name: "Rice", confirmedGrams: 1000, ...over });
/** The pantry as the server holds it, with the server's own revision check. */
let stock: PantryItem[] = [];
type Put = { item: { id?: string; name: string; confirmedGrams: number }; expectedRevision: number | null };
const refuse = (error: string, status = 409) => jsonRes({ error, message: "Refused." }, status);
function put({ item, expectedRevision }: Put) {
  const now = stock.find((i) => i.identity.foodRefId === LINE.identity!.foodRefId);
  if (!item.id && now) return refuse("pantry_identity_exists");
  if (item.id && !now) return refuse("not_found", 404);
  if (now && now.revision !== expectedRevision) return refuse("stale_revision");
  const saved = rice({ confirmedGrams: item.confirmedGrams, revision: (now?.revision ?? 0) + 1 });
  stock = [saved]; return jsonRes({ item: saved });
}
const send = vi.fn(async (url: string, init?: RequestInit) => {
  const path = String(url).split("?")[0];
  if (path === "/api/shopping/pantry") return init?.method === "PUT" ? put(JSON.parse(String(init.body)) as Put) : jsonRes({ items: stock });
  if (path === "/api/shopping/periods") return jsonRes({ periods: [PERIOD] });
  if (path === `/api/shopping/periods/${PERIOD.id}`) return jsonRes({ period: PERIOD, lines: [LINE], readComplete: true });
  return refuse("unavailable", 503);
});
const field = () => lbl("Have already (grams)").value;
/** A list that is open on this phone, with the item's details showing. */
const openItem = async () => { render(<ShoppingRoot />); tap(await fBtn("Details for Rice")); await screen.findByLabelText("Have already (grams)"); };

beforeEach(() => { bindReady(USER); send.mockClear(); vi.stubGlobal("fetch", send); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); unbindAccount(); });

it("saves the amount when nothing changed since, and again after that", async () => {
  stock = [rice()]; await openItem(); expect(field()).toBe("1000");
  fill("Have already (grams)", "600"); clickBtn("Confirm stock"); await waitFor(() => expect(stock[0]).toMatchObject({ confirmedGrams: 600, revision: 2 }));
  await waitFor(() => expect([field(), btn("Confirm stock").disabled]).toEqual(["600", false]));
  fill("Have already (grams)", "500"); clickBtn("Confirm stock"); await waitFor(() => expect(stock[0]).toMatchObject({ confirmedGrams: 500, revision: 3 }));
});
it.each([
  ["changed the amount", [rice()], [rice({ confirmedGrams: 200, revision: 2 })], "200"],
  ["added the food", [], [rice({ confirmedGrams: 200, revision: 1 })], "200"],
  ["removed the food", [rice()], [], ""],
])("keeps the newer pantry when another device %s, and shows it", async (_what, before, after, shown) => {
  stock = before; await openItem(); fill("Have already (grams)", "900");
  stock = after; clickBtn("Confirm stock");
  await waitFor(() => expect(send.mock.calls.filter(([, init]) => init?.method === "PUT")).toHaveLength(1)); expect(stock).toEqual(after);
  expect(await screen.findByText("The pantry amount changed elsewhere. Check it and try again.")).toBeTruthy(); expect(field()).toBe(shown);
  fill("Have already (grams)", "150"); clickBtn("Confirm stock"); await waitFor(() => expect(stock[0]?.confirmedGrams).toBe(150));
});
