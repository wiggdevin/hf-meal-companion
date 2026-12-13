// @vitest-environment jsdom
/**
 * Gate 02: nothing reachable before the four-tab dock is lost. Walks every row of
 * `tests/helpers/destination-map.ts`, query and hash included, against the real pages: the page
 * exists, the redirect answers, the tab lights, the question scope is right, the hash has a target.
 * The second half walks the same rows as a person does: signed out and back in, to the Settings
 * section a hash names, and into the food search a query asks for.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createServerClient } from "@supabase/ssr";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import nextConfig from "@/next.config";
import { isPrimaryRoute } from "@/components/AppChrome";
import { TABS, tabIndexFor } from "@/components/dock/TabCapsule";
import { scopeForLocation } from "@/components/dock/chat-scope";
import { safeReturnTo } from "@/lib/health/oura-return";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { DESTINATIONS, type Destination } from "@/tests/helpers/destination-map";
import { loadedSettings } from "@/tests/helpers/settings-page";

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
const signInWithOtp = vi.hoisted(() => vi.fn(async (_args: { next: string }) => ({ error: null })));
const controller = vi.hoisted(() => ({ state: null as unknown }));
vi.mock("@supabase/ssr", () => ({ createServerClient: vi.fn() }));
vi.mock("@/lib/sign-in-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/sign-in-client")>(),
  signInAuth: () => ({ signInWithOtp }),
}));
vi.mock("@/components/settings/use-settings-controller", () => ({ useSettingsController: () => controller.state }));
vi.mock("@/lib/supabase/client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/supabase/client")>(),
  browserClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }), getSession: async () => ({ data: { session: null } }) } }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); },
  usePathname: () => "/foods",
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
const router = { replace: nav.replace, push: vi.fn() };
vi.mock("@/lib/recipe-access-client", () => ({
  useRecipeAccess: () => ({ enabled: false, loading: false, unavailable: false, retry: () => {} }),
}));
vi.mock("@/app/train/TrainView", () => ({ default: () => <div data-testid="train" /> }));

const ORIGIN = "https://app.example";
const at = (address: string) => new URL(address, ORIGIN);
const pageFile = (pathname: string) => join(process.cwd(), "app", pathname, "page.tsx");
const title = (row: Destination) => `${row.from} → ${row.lands}`;
const by = (how: Destination["by"]) => DESTINATIONS.filter((row) => row.by === how);

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}; // jsdom has none
  bindAccount(TEST_USER);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
});
afterEach(() => {
  cleanup(); unbindAccount(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
  nav.replace.mockClear(); signInWithOtp.mockClear();
  window.history.replaceState(null, "", "/");
});

const SERVER_PAGES: Record<string, () => Promise<{ default: (props: never) => unknown }>> = {
  "/log": () => import("@/app/log/page"),
  "/recipes": () => import("@/app/recipes/page"),
  "/scan": () => import("@/app/scan/page"),
};

/** Every `id` a hash may point at, read where the page declares it. */
function hashTargets(pathname: string): string[] {
  const read = (...files: string[]) => files.map((file) => readFileSync(join(process.cwd(), file), "utf8")).join("\n");
  const ids = (source: string) => [...source.matchAll(/\b(?:id|anchor)="([\w-]+)"/g)].map((match) => `#${match[1]}`);
  if (pathname === "/settings") {
    const dir = "components/settings";
    return ids(read(...readdirSync(join(process.cwd(), dir)).filter((f) => f.endsWith("Section.tsx")).map((f) => `${dir}/${f}`)));
  }
  if (pathname === "/foods") return ["#eats", "#avoids", ...ids(read("components/RecipesSection.tsx", "components/RecipeDiscovery.tsx"))];
  return [];
}

describe("the gate 02 destination map", () => {
  it.each(DESTINATIONS.map((row) => [title(row), row] as const))("%s", (_name, row) => {
    const lands = at(row.lands);
    expect(existsSync(pageFile(at(row.from).pathname)), "the old address still has a page").toBe(true);
    expect(existsSync(pageFile(lands.pathname)), "the landing page exists").toBe(true);
    expect(isPrimaryRoute(lands.pathname), "the dock is on the landing page").toBe(true);

    expect(TABS[tabIndexFor(lands.pathname)]?.label ?? null).toBe(row.tab);
    const scope = scopeForLocation(lands.pathname, lands.search, "2026-12-12");
    expect(scope.kind === "global" ? "global" : scope.page).toBe(row.scope);
    if (scope.kind === "page" && scope.page === "today") {
      expect(scope.date).toBe(lands.searchParams.get("d") ?? "2026-12-12");
    }
    if (row.by === "stays" || row.by === "alias") expect(row.lands).toBe(row.from);
    if (lands.hash && (lands.pathname === "/settings" || lands.pathname === "/foods")) {
      expect(hashTargets(lands.pathname)).toContain(lands.hash);
    }
    if (lands.searchParams.has("oura")) expect(safeReturnTo(row.lands, ORIGIN)).toBe(row.lands);
  });

  it.each(by("server").map((row) => [title(row), row] as const))("server: %s", async (_name, row) => {
    const from = at(row.from);
    const { default: page } = await SERVER_PAGES[from.pathname]();
    const props = { searchParams: Promise.resolve(Object.fromEntries(from.searchParams)) } as never;
    await expect((async () => page(props))()).rejects.toThrow(`REDIRECT ${row.lands}`);
  });

  it.each(by("client").map((row) => [title(row), row] as const))("in the browser: %s", async (_name, row) => {
    const { default: FoodsTabs } = await import("@/components/FoodsTabs");
    window.history.replaceState(null, "", row.from);
    render(<FoodsTabs />);
    expect(nav.replace.mock.calls).toEqual([[row.lands]]);
  });

  it("/body draws the Train page itself, so the address, query and hash stay as they were", async () => {
    expect(by("alias").map((row) => at(row.from).pathname)).toEqual(["/body", "/body"]);
    const [{ default: BodyPage }, { default: TrainPage }] = await Promise.all([import("@/app/body/page"), import("@/app/train/page")]);
    window.history.replaceState(null, "", "/body?oura=connected#sleep");
    expect(render(<BodyPage />).getByTestId("train")).toBeTruthy();
    expect(window.location.pathname + window.location.search + window.location.hash).toBe("/body?oura=connected#sleep");
    cleanup();
    expect(render(<TrainPage />).getByTestId("train")).toBeTruthy();
  });

  it("the config redirect for /scan agrees with the page", async () => {
    const redirects = await nextConfig.redirects!();
    expect(redirects).toEqual([expect.objectContaining({ source: "/scan", destination: "/coach?open=scan" })]);
  });

  it("every dock destination is in the map", () => {
    for (const tab of TABS) expect(DESTINATIONS.map((row) => row.from)).toContain(tab.href);
  });
});

describe("the same rows, signed out", () => {
  it.each(DESTINATIONS.map((row) => [row.from] as const))("%s comes back whole after sign-in", async (from) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    vi.mocked(createServerClient).mockReturnValue({ auth: { getClaims: async () => ({ data: null, error: null }) } } as never);
    const [{ default: middleware }, { default: SignInPage }] = await Promise.all([import("@/middleware"), import("@/app/sign-in/page")]);

    // The server never sees the fragment; the browser carries it onto the redirect it follows.
    const asked = at(from);
    const answer = await middleware(new NextRequest(asked.origin + asked.pathname + asked.search));
    const signIn = new URL(answer.headers.get("location")!);
    expect(signIn.pathname).toBe("/sign-in");
    window.history.replaceState(null, "", signIn.pathname + signIn.search + asked.hash);

    render(<SignInPage />);
    const email = screen.getByRole("textbox");
    fireEvent.change(email, { target: { value: "tester@example.com" } });
    fireEvent.submit(email.closest("form")!);
    await waitFor(() => expect(signInWithOtp).toHaveBeenCalledTimes(1));
    expect(signInWithOtp.mock.calls[0][0].next).toBe(from);
  });
});

describe("the same rows, on the page they land on", () => {
  const settings = DESTINATIONS.filter((row) => at(row.lands).pathname === "/settings" && at(row.lands).hash);
  const searches = DESTINATIONS.filter((row) => at(row.lands).searchParams.has("search"));

  it("has rows for both", () => {
    expect(settings.length).toBeGreaterThanOrEqual(4);
    expect(searches.length).toBeGreaterThanOrEqual(1);
  });

  it.each(settings.map((row) => [row.lands] as const))("%s: the section is in view and has focus", async (lands) => {
    const inView: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { inView.push(this.id); };
    const { default: SettingsPage } = await import("@/app/settings/page");
    const id = at(lands).hash.slice(1);
    window.history.replaceState(null, "", lands);
    // Settings draws nothing until its store is read, which is when a browser's own jump gives up.
    controller.state = null;
    const page = render(<SettingsPage />);
    expect(document.getElementById(id)).toBeNull();
    controller.state = loadedSettings();
    await act(async () => { page.rerender(<SettingsPage />); });
    expect(inView).toEqual([id]);
    expect(document.activeElement?.id).toBe(id);
  });

  it.each(searches.map((row) => [row.lands] as const))("%s: the food search is open on those words", async (lands) => {
    const { default: FoodsPage } = await import("@/app/foods/page");
    window.history.replaceState(null, "", lands);
    render(<FoodsPage />);
    const field = await screen.findByRole<HTMLInputElement>("searchbox", { name: "Search foods" });
    expect(field.value).toBe(at(lands).searchParams.get("search"));
    expect(window.location.search).toBe("");
  });
});
