// @vitest-environment jsdom
/**
 * JG-003 (review 6): a tap belongs to the account that made it. The serving (Log on a food row) and
 * the Shopping gate (shopping focus) are read first; an account that takes over meanwhile gets no write.
 */
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { FoodBlockRef } from "@/components/coach/blocks/context";

type Extras = (message: object, controls: object, messages: object[]) => ReactNode;
type Handlers = { logFood: (ref: FoodBlockRef) => Promise<unknown> };
const mocks = vi.hoisted(() => ({
  handlers: null as unknown, switchAccount: () => {}, commit: vi.fn(), focus: vi.fn(),
}));
vi.mock("@/components/coach/CoachShell", () => ({
  default: ({ renderExtras }: { renderExtras: Extras }) => {
    const message = { id: "m1", role: "assistant", content: "", createdAt: "2026-12-12T12:00:00.000Z",
      blocks: [{ kind: "food", id: "b1" }] };
    return <div>{renderExtras(message, {}, [message])}</div>;
  },
}));
vi.mock("@/components/coach/blocks", () => ({
  renderBlock: (_block: unknown, handlers: unknown) => { mocks.handlers = handlers; return null; },
}));
vi.mock("@/lib/db/catalog-cache", async (original) => ({
  ...(await original<typeof import("@/lib/db/catalog-cache")>()),
  getRevision: async () => {
    mocks.switchAccount();
    return { revision_id: 7, catalog_food_id: 3, description: "Oats", brand: null, source: "usda",
      version_label: "1", per_100g: { energy_kcal: 380, protein: 13, carbohydrate: 67, fat_total: 7 }, portions: [] };
  },
}));
vi.mock("@/lib/log-commit-client", async (original) => ({
  ...(await original<typeof import("@/lib/log-commit-client")>()), commitLogEntry: mocks.commit,
}));
vi.mock("@/lib/recipe-access-client", () => ({
  recipeAccessForCurrentAccount: async () => { mocks.switchAccount(); return true; },
}));
vi.mock("@/lib/shopping/focus-client", () => ({
  writeShoppingFocus: mocks.focus, undoShoppingFocusWrite: vi.fn(),
}));

import CoachChat from "@/components/CoachChat";
import { applySetShoppingFocus } from "@/lib/coach/apply-shopping-focus";
import { bindAccount, unbindAccount } from "@/lib/device/account";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OATS = { foodRefId: "ref-1", revisionId: "7", name: "Oats", blocked: false } as FoodBlockRef;

beforeEach(() => {
  unbindAccount();
  bindAccount(A);
  mocks.switchAccount = () => {};
  mocks.commit.mockReset().mockResolvedValue({ status: "queued" });
  mocks.focus.mockReset().mockResolvedValue({ actionId: "f1", until: null, previous: null });
});
const takeOver = () => { unbindAccount(); bindAccount(B); };
const logOats = () => {
  render(<CoachChat userId={A} threadId={null} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()} />);
  return (mocks.handlers as Handlers).logFood(OATS);
};

it("logs a serving for the account that tapped", async () => {
  await logOats();
  expect(mocks.commit.mock.calls[0][1]).toMatchObject({ account: { userId: A } });
});

it("logs nothing when another account took over while the serving loaded", async () => {
  mocks.switchAccount = takeOver;
  await expect(logOats()).rejects.toThrow();
  expect(mocks.commit).not.toHaveBeenCalled();
});

it("never writes the shopping focus as the account that took over during the gate", async () => {
  mocks.switchAccount = takeOver;
  await applySetShoppingFocus({ kind: "set_shopping_focus", actionId: "a1", on: true, flagged: [] }).catch(() => null);
  // The client refuses a handle that is no longer current (lib/device/account.ts `accountFetch`).
  expect(mocks.focus.mock.calls.map(([account]) => (account as { userId: string }).userId)).toEqual([A]);
});
