// @vitest-environment jsdom
/**
 * Review 2026-12-13, item 7: "Set up your targets" links to `/settings#goals`, but Settings renders
 * nothing until its store is read, so the browser's own jump finds no section. The real page must go
 * there, with focus, once its sections exist, and never again while the person reads on.
 */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "@/app/settings/page";
import { defaultSettings } from "@/lib/store";

const controller = vi.hoisted(() => ({ state: null as unknown }));
vi.mock("@/components/settings/use-settings-controller", () => ({ useSettingsController: () => controller.state }));
vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }) } }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/settings", useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));

const noop = () => {};
const loaded = () => ({
  store: { version: 1, firstOpenedAt: "2026-09-01", settings: defaultSettings(), days: {}, foods: {} },
  settings: defaultSettings(), daily: null, targets: null, targetsLoadFailed: false, targetsStatus: "needs_profile",
  targetSaving: false, targetsPending: false, shownTrainingKcal: null, shownRestKcal: null, shownProteinG: null,
  retryTargets: noop, targetSheetOpen: false, saveError: null, floors: null, trainingResolved: null,
  restResolved: null, trainingCaption: null, restCaption: null, proteinCaption: null, trainingAlert: null,
  restAlert: null, anyPinned: false, canOpenTargets: false, targetInitial: null, bodySheetOpen: false,
  setBodySheetOpen: noop, loadSources: noop, writeProfile: noop, setTrainingKcal: noop, setRestKcal: noop,
  setProteinG: noop, toggleProteinLock: noop, resetTargets: noop, setShiftMinutes: noop, setSlotTime: noop,
  setMealsPerDay: noop, openTargetSheet: noop, closeTargetSheet: noop, saveTargets: noop,
});

const scrolled: string[] = [];
beforeEach(() => {
  scrolled.length = 0;
  controller.state = null;
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.id); };
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

/** The page as a person meets it: blank first, then its sections. */
async function arrive(address: string) {
  window.history.replaceState(null, "", address);
  const page = render(<SettingsPage />);
  expect(page.container.querySelector("main")).toBeNull();
  expect(scrolled).toEqual([]);
  const update = async () => { controller.state = loaded(); await act(async () => { page.rerender(<SettingsPage />); }); };
  await update();
  expect(page.container.querySelector("main")).not.toBeNull();
  return { ...page, update };
}

describe("a link to one Settings section", () => {
  it.each(["health", "goals", "schedule", "account"])("goes to #%s, with focus, once the page has it", async (id) => {
    await arrive(`/settings#${id}`);
    expect(scrolled).toEqual([id]);
    expect(document.activeElement?.id).toBe(id);
  });

  it("moves the person once only: a later update leaves scroll and focus alone", async () => {
    const { update, getByRole } = await arrive("/settings#goals");
    expect(scrolled).toEqual(["goals"]);
    const health = getByRole("link", { name: "Health" });
    health.focus();
    await update();
    await update();
    expect(scrolled).toEqual(["goals"]);
    expect(document.activeElement).toBe(health);
  });

  it.each(["", "#", "#nowhere", "#%3Cimg%3E", "#goals/../x"])("stays at the top for %j", async (hash) => {
    await arrive(`/settings${hash}`);
    expect(scrolled).toEqual([]);
    expect(document.activeElement).toBe(document.body);
  });
});
