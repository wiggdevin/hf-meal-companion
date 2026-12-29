// @vitest-environment jsdom
/** A scanned food can be logged offline with the food reference saved by its scan. */
import "fake-indexeddb/auto";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import LogFoodSheet from "@/components/LogFoodSheet";
import { toCachedRevision } from "@/lib/barcode/client";
import { rememberScan } from "@/lib/barcode/scan-cache";
import { currentAccountOrNull } from "@/lib/device/account";
import { allOps } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";
import { BASE_MATCH, GTIN } from "./_helpers";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@/components/Sheet", async (orig) => ({ ...(await orig<typeof import("@/components/Sheet")>()),
  default: ({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) => <div>{children}{footer}</div> }));
vi.mock("@/components/FavoritesStrip", () => ({ default: () => null }));
vi.mock("@/components/CatalogSearch", async (orig) => ({
  ...(await orig<typeof import("@/components/CatalogSearch")>()),
  default: ({ onPick }: { onPick: (row: unknown) => void }) => (
    <button type="button" onClick={() => onPick({ catalogFoodId: BASE_MATCH.catalogFoodId, revisionId: BASE_MATCH.revisionId,
      offline: false, offPlan: [] })}>Result</button>
  ),
}));
/** What the real call does with no signal. */
vi.mock("@/lib/log-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/log-client")>()),
  resolveFoodRef: vi.fn(async (_id: number, onFailure?: (r: string) => void) => { onFailure?.("rpc_error"); return null; }),
}));

beforeEach(async () => {
  await resetTestAccount();
  vi.stubEnv("NEXT_PUBLIC_CATALOG_SEARCH", "1");
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("logs a saved scan once, with the food reference the scan saved", async () => {
  const onAdd = vi.fn();
  await rememberScan(GTIN, toCachedRevision(BASE_MATCH, GTIN));
  render(<LogFoodSheet mode="food" mine={{}} slot="meal-1" onAdd={onAdd} onSomethingElse={() => {}} onClose={() => {}} onCapture={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Result" }));
  const log = await screen.findByRole("button", { name: /^Log it/ });
  await waitFor(() => expect((log as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(log);
  await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
  const ops = await allOps(currentAccountOrNull()!);
  expect(ops).toHaveLength(1);
  expect(JSON.stringify(ops[0])).toContain(BASE_MATCH.foodRefId);
});
