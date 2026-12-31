// @vitest-environment jsdom
/** The box in "Your kitchen": what the person types is there at once, and what did not save stays in the box. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ShoppingRoot from "@/components/ShoppingRoot";
import { unbindAccount } from "@/lib/device/account";
import { localToday } from "@/lib/shopping/labels";
import type { PantryItem } from "@/lib/shopping/types";
import { bindReady, jsonRes, mkPantry, mkPeriod, mkPlanLine, USER } from "./_s3_ui";

const today = localToday(), PERIOD = mkPeriod("22222222-2222-4222-8222-222222222222", today, today);
const at = (id: string, name: string, grams: number | null) => mkPantry({ id, userId: USER, name, confirmedGrams: grams, confirmedAt: `${today}T08:00:00Z` });
let stock: PantryItem[] = [], answer: (typed: string[]) => Response | Promise<Response>;
const posts: string[][] = [];
const send = vi.fn(async (url: string, init?: RequestInit) => {
  const path = String(url).split("?")[0];
  if (path === "/api/shopping/pantry" && init?.method === "POST") { const { typed } = JSON.parse(String(init.body)) as { typed: string[] }; posts.push(typed); return answer(typed); }
  if (path === "/api/shopping/pantry") return jsonRes({ items: stock });
  if (path === "/api/shopping/periods") return jsonRes({ periods: [PERIOD] });
  if (path === `/api/shopping/periods/${PERIOD.id}`) return jsonRes({ period: PERIOD, lines: [mkPlanLine({ id: "l-rice", periodId: PERIOD.id, name: "Rice" })], readComplete: true });
  return jsonRes({ error: "unavailable", message: "Refused." }, 503);
});
const saves = (items: PantryItem[], failed: { name: string; message: string }[] = []) => () => {
  stock = [...stock.filter((row) => !items.some((item) => item.id === row.id)), ...items];
  return jsonRes({ items: items.map((item) => ({ ...item, ruleMark: null })), failed });
};
const open = async () => { render(<ShoppingRoot sheet="kitchen" />); return within(await screen.findByRole("dialog", { name: "Your kitchen" })); };
type Sheet = Awaited<ReturnType<typeof open>>;
const box = (sheet: Sheet) => sheet.getByLabelText<HTMLInputElement>("What do you have?");
const type = (sheet: Sheet, text: string) => { fireEvent.change(box(sheet), { target: { value: text } }); fireEvent.click(sheet.getByRole("button", { name: "Add" })); };

beforeEach(() => { bindReady(USER); stock = []; posts.length = 0; send.mockClear(); vi.stubGlobal("fetch", send); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); unbindAccount(); });

describe("typing a food into the kitchen", () => {
  it("shows the foods in the kitchen, empties the box and opens no second sheet", async () => {
    answer = saves([at("p-chicken", "Chicken", 907.2), at("p-eggs", "Eggs", 600)]);
    const sheet = await open(); expect(sheet.getByText("Nothing here yet.")).toBeTruthy();
    type(sheet, "2 lb chicken, 12 eggs");
    expect(await sheet.findByText("Chicken · 907 g")).toBeTruthy(); expect(sheet.getByText("Eggs · 600 g")).toBeTruthy();
    await waitFor(() => expect(box(sheet).value).toBe(""));
    expect([posts, screen.getAllByRole("dialog").length, sheet.queryByText("Nothing here yet.")]).toEqual([[["2 lb chicken", "12 eggs"]], 1, null]);
  });
  it("takes a food that is on the list or at home already, and shows it once", async () => {
    stock = [at("p-rice", "Rice", 200)]; answer = saves([at("p-rice", "Rice", 1000)]);
    const sheet = await open(); expect(await sheet.findByText("Rice · 200 g")).toBeTruthy();
    type(sheet, "1 kg rice");
    expect(await sheet.findByText("Rice · 1000 g")).toBeTruthy(); expect(sheet.queryByText("Rice · 200 g")).toBeNull();
  });
  it("says what did not save, and keeps the words in the box", async () => {
    answer = saves([at("p-rice", "Rice", null)], [{ name: "no milk", message: "Type only what you have." }]);
    const sheet = await open(); type(sheet, "rice, no milk");
    expect(await sheet.findByText("no milk: Type only what you have.")).toBeTruthy();
    expect([sheet.getByText(/^Rice · /).textContent, box(sheet).value]).toEqual(["Rice · how much?", "rice, no milk"]);
  });
  it("keeps the words when the server refuses them all", async () => {
    answer = () => jsonRes({ error: "internal", message: "x" }, 500);
    const sheet = await open(); type(sheet, "rice");
    expect(await sheet.findByRole("alert")).toBeTruthy();
    expect([box(sheet).value, sheet.getByText("Nothing here yet.")]).toEqual(["rice", expect.anything()]);
  });
});
