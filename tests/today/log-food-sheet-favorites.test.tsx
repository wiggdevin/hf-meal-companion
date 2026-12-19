import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import LogFoodSheet from "@/components/LogFoodSheet";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
// Stub unconditionally so the test verifies LogFoodSheet's flag gate instead of empty async state.
vi.mock("@/components/FavoritesStrip", () => ({ default: () => <div aria-label="Favorites" /> }));

let savedFlag: string | undefined;
beforeEach(() => { savedFlag = process.env.NEXT_PUBLIC_CATALOG_SEARCH; delete process.env.NEXT_PUBLIC_CATALOG_SEARCH; });
afterEach(() => {
  if (savedFlag === undefined) delete process.env.NEXT_PUBLIC_CATALOG_SEARCH;
  else process.env.NEXT_PUBLIC_CATALOG_SEARCH = savedFlag;
});

describe("LogFoodSheet — catalog search flag off", () => {
  it("shows the search view with favorites hidden while the catalog flag is off", () => {
    const markup = renderToStaticMarkup(
      <LogFoodSheet mode="food" mine={{}} slot="meal-1" onAdd={() => {}}
        onSomethingElse={() => {}} onClose={() => {}} onCapture={() => {}} />,
    );
    expect(markup).not.toContain('aria-label="Favorites"');
  });
});
