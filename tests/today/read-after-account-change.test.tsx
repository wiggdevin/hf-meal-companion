// @vitest-environment jsdom
/** Today's background reads end quietly when the account changes while they run. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Today from "@/app/page";
import { LOG_QUEUED_EVENT } from "@/lib/log/pending";
import { __resetStoreCache } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }) }));
vi.mock("@/lib/recipes-client", async (o) => ({ ...(await o<typeof import("@/lib/recipes-client")>()), loadPartialRecipeRefIds: async () => new Set() }));
vi.mock("@/lib/foods/eligible-client", async (o) => ({ ...(await o<typeof import("@/lib/foods/eligible-client")>()), loadEligibleLocalFoodIds: async () => new Set() }));
vi.mock("@/lib/foods/today-starter", () => ({ refreshStarterGate: async () => "ready" }));
vi.mock("@/lib/estimator-client", async (o) => ({ ...(await o<typeof import("@/lib/estimator-client")>()), fetchProposals: async () => null }));
vi.mock("@/lib/profile/onboarding-state", async (o) => ({ ...(await o<typeof import("@/lib/profile/onboarding-state")>()), readAccountOnboardingRow: async () => undefined }));
vi.mock("@/components/TodayDayStrip", () => ({ default: () => null }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("leaves no unhandled rejection when the account changes during a read", async () => {
  await resetTestAccount(); globalThis.indexedDB = new IDBFactory(); localStorage.clear(); __resetStoreCache();
  vi.stubGlobal("fetch", async () => new Response("{}", { status: 503 }));
  await act(async () => { render(<Today />); });
  const unhandled: string[] = [];
  const note = (reason: unknown) => { unhandled.push((reason as Error).name); };
  const others = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection"); process.on("unhandledRejection", note);
  try {
    await act(async () => {
      window.dispatchEvent(new Event(LOG_QUEUED_EVENT));
      await resetTestAccount("22222222-2222-4222-8222-222222222222");
      await new Promise((r) => setTimeout(r, 100));
    });
  } finally {
    process.off("unhandledRejection", note);
    for (const listener of others) process.on("unhandledRejection", listener);
  }
  expect(unhandled).toEqual([]);
});
