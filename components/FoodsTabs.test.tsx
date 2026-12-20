import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import AvoidsView from "./AvoidsView";
import EatsView from "./EatsView";
import FoodsTabs, { tabForHash } from "./FoodsTabs";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

const tab = (html: string, label: string) => {
  const at = html.indexOf(`>${label}</span>`);
  expect(at, label).toBeGreaterThan(-1);
  const start = html.lastIndexOf("<button", at);
  return html.slice(start, html.indexOf(">", start) + 1);
};
const attr = (tag: string, name: string) => {
  const match = tag.match(new RegExp(`${name}="([^"]*)"`));
  expect(match, name).not.toBeNull();
  return match![1];
};

it("keeps Eats and Avoids strictly separated and wires FoodsTabs to one tabpanel", () => {
  const eats = renderToStaticMarkup(<EatsView />);
  const avoids = renderToStaticMarkup(<AvoidsView />);
  expect(eats).toContain('aria-label="Favorites"'); expect(eats).toContain('id="recipes"');
  for (const s of ["Food rules", "Add a rule", "Conditions"]) expect(eats).not.toContain(s);
  for (const s of ["Food rules", "Add a rule", "Conditions", "h-40"]) expect(avoids).toContain(s);
  expect(avoids).not.toContain("Nothing here."); expect(avoids).not.toContain('id="recipes"');

  const markup = renderToStaticMarkup(<FoodsTabs />);
  expect(markup).toContain('role="tablist"');
  expect(markup.match(/role="tab"/g)).toHaveLength(2);
  expect(tab(markup, "Favorites")).toContain('aria-selected="true"');
  expect(tab(markup, "Avoids")).toContain('aria-selected="false"');
  const panel = markup.slice(markup.indexOf('<div role="tabpanel"'));
  const panelTag = panel.slice(0, panel.indexOf(">") + 1);
  for (const label of ["Favorites", "Avoids"]) {
    const controls = attr(tab(markup, label), "aria-controls");
    expect(markup, label).toContain(`id="${controls}"`);
    expect(controls).toBe(attr(panelTag, "id"));
  }
  expect(attr(panelTag, "aria-labelledby")).toBe(attr(tab(markup, "Favorites"), "id"));
});

it.each<[string, string | null]>([
  ["#recipes", "eats"], ["#eats", "eats"], ["#avoids", "avoids"], ["", null], ["#anything-else", null], ["#shopping", null],
])("tabForHash(%j) -> %j", (hash, expected) => { expect(tabForHash(hash)).toBe(expected); });
