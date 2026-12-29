// @vitest-environment jsdom
/** Today says that a meal of another day is still saving also when that meal only waits to be sent. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { logLabelFood } from "@/components/LogFoodSheet.picks";
import type { AccountHandle } from "@/lib/device/account";
import { savingElsewhere } from "@/lib/log/today-state";
import { resetFoodRefCache } from "@/lib/log-client";
import { loadStore, saveStore } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";
import { makeFood } from "@/tests/today/_fixtures";

vi.mock("@/lib/supabase/client", () => ({ browserClient: () => { throw new Error("offline"); } }));
const DATE = "2026-11-02";
const OATS = makeFood("own-oats", "carb", { protein: 0.7, carbs: 3.4, fat: 0.4 }, { name: "Zed oats", updatedAt: "2026-11-01T00:00:00.000Z" });
const offline = (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;

let h: AccountHandle;
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear(); h = await resetTestAccount(); resetFoodRefCache(); saveStore({ ...loadStore(), days: {} });
  vi.stubGlobal("fetch", offline); vi.spyOn(console, "warn").mockImplementation(() => {});
  await logLabelFood(OATS, "meal-1", new Date(2026, 10, 2, 12, 0));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("counts a waiting meal of another day, and not the day on screen (LOG-B2)", async () => {
  expect(await savingElsewhere("2026-11-03", h)).toEqual({ date: DATE, count: 1 });
  expect(await savingElsewhere(DATE, h)).toBeNull();
  expect(await savingElsewhere("2026-11-03", await resetTestAccount("22222222-2222-4222-8222-222222222222"))).toBeNull();
});
