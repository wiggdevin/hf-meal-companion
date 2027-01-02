// @vitest-environment jsdom
/** Remove on Today: the entry and its calories leave the screen at once, also without signal. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import Today from "@/app/page";
import { getDay, upsertExtra } from "@/lib/store";
import type { LoggedFood } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { todayIsoLocal } from "@/tests/today/_fixtures";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: () => {}, replace: () => {} }),
  usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/estimator-client", async (o) => ({ ...(await o<typeof import("@/lib/estimator-client")>()), fetchProposals: async () => null }));
vi.mock("@/lib/profile/onboarding-state", async (o) => ({ ...(await o<typeof import("@/lib/profile/onboarding-state")>()), readAccountOnboardingRow: async () => undefined }));
vi.mock("@/lib/supabase/client", () => {
  const offline = async () => ({ data: null, error: { message: "TypeError: Failed to fetch" } });
  return { browserClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: offline }) }) }), rpc: offline }) };
});

const card = (synced: boolean): LoggedFood => ({
  id: `${synced ? 1 : 2}1111111-aaaa-4aaa-8aaa-111111111111`, foodId: synced ? "catalog:7" : "rice", name: "Zebra bread",
  portionLabel: "100 g", qty: 100, grams: 100, ...(synced ? { rev: 1 } : {}),
  macros: { kcal: 777, protein: 9, carbs: 49, fat: 3 }, at: new Date().toISOString(),
});

// One account for the file: the page and a removal still read the phone's database when a test ends.
// The phone fetches the sheets while it is idle; here they are read once, so no test waits for that.
beforeAll(async () => { globalThis.indexedDB = new IDBFactory(); await resetTestAccount(); await import("@/app/_today/sheets"); });
beforeEach(() => {
  HTMLElement.prototype.scrollTo = () => {};
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it.each([["an entry the account has", true], ["an entry only this phone has", false]])("takes %s off the screen", async (_name, synced) => {
  const date = todayIsoLocal();
  upsertExtra(date, card(synced));
  await act(async () => { render(<Today />); });
  expect(document.body.textContent).toContain("777");
  fireEvent.click(screen.getAllByRole("button", { name: "Add note" })[0]);
  fireEvent.click(await screen.findByRole("button", { name: "Remove from today" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(getDay(date)?.extras).toEqual([]));
  await waitFor(() => expect(screen.queryAllByText("Zebra bread")).toEqual([]));
  expect(document.body.textContent).not.toContain("777");
});
