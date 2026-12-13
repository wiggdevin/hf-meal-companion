// @vitest-environment jsdom
/**
 * Gate 02: nothing reachable before the four-tab dock is lost. Walks every row of
 * `tests/helpers/destination-map.ts`, query and hash included, against the real pages: the page
 * exists, the redirect answers, the tab lights, the question scope is right, the hash has a target.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "@/next.config";
import { isPrimaryRoute } from "@/components/AppChrome";
import { TABS, tabIndexFor } from "@/components/dock/TabCapsule";
import { scopeForLocation } from "@/components/dock/chat-scope";
import { safeReturnTo } from "@/lib/health/oura-return";
import { DESTINATIONS, type Destination } from "@/tests/helpers/destination-map";

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); },
  usePathname: () => "/foods",
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
const router = { replace: nav.replace, push: vi.fn() };
vi.mock("@/components/EatsView", () => ({ default: () => null }));
vi.mock("@/components/AvoidsView", () => ({ default: () => null }));
vi.mock("@/lib/recipe-access-client", () => ({
  useRecipeAccess: () => ({ enabled: false, loading: false, unavailable: false, retry: () => {} }),
}));
vi.mock("@/app/train/TrainView", () => ({ default: () => <div data-testid="train" /> }));

const ORIGIN = "https://app.example";
const at = (address: string) => new URL(address, ORIGIN);
const pageFile = (pathname: string) => join(process.cwd(), "app", pathname, "page.tsx");
const title = (row: Destination) => `${row.from} → ${row.lands}`;
const by = (how: Destination["by"]) => DESTINATIONS.filter((row) => row.by === how);

afterEach(() => { cleanup(); nav.replace.mockClear(); });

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
