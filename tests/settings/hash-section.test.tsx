// @vitest-environment jsdom
/** Review 2026-12-13 #7: `/settings#<section>` scrolls and focuses once the store loads, and only once. */
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "@/app/settings/page";
import { loadedSettings } from "@/tests/helpers/settings-page";

const controller = vi.hoisted(() => ({ state: null as unknown }));
vi.mock("@/components/settings/use-settings-controller", () => ({ useSettingsController: () => controller.state }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ auth: {
  getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }) } }) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/settings", useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }) }));
const scrolled: string[] = [];
beforeEach(() => {
  scrolled.length = 0; controller.state = null;
  Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.id); };
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });
async function arrive(address: string) {
  window.history.replaceState(null, "", address);
  const page = render(<SettingsPage />);
  expect([page.container.querySelector("main"), scrolled]).toEqual([null, []]);
  const update = async () => { controller.state = loadedSettings(); await act(async () => { page.rerender(<SettingsPage />); }); };
  await update();
  expect(page.container.querySelector("main")).not.toBeNull();
  return { ...page, update };
}
describe("a link to one Settings section", () => {
  it.each(["health", "goals", "food", "schedule", "coach-memory", "account"])("goes to #%s, open and with focus, once loaded", async (id) => {
    const { container } = await arrive(`/settings#${id}`); expect([scrolled, document.activeElement?.id]).toEqual([[id], id]);
    const open = [...container.querySelectorAll("section[id]")].filter((row) => row.querySelector("h2 > button")?.getAttribute("aria-expanded") === "true");
    expect(open.map((row) => row.id)).toEqual([id]);
  });
  it("moves the person once only: later updates leave scroll and focus alone", async () => {
    const { update, getByRole } = await arrive("/settings#goals");
    expect(scrolled).toEqual(["goals"]);
    const goals = getByRole("button", { name: /^Body & targets/ });
    fireEvent.click(goals); goals.focus(); await update(); await update();
    expect([scrolled, document.activeElement, goals.getAttribute("aria-expanded")]).toEqual([["goals"], goals, "false"]);
  });
  it.each(["", "#", "#nowhere", "#%3Cimg%3E", "#goals/../x"])("stays at the top for %j", async (hash) => {
    await arrive(`/settings${hash}`); expect([scrolled, document.activeElement]).toEqual([[], document.body]);
  });
});
