import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LoggedExtraCard } from "@/components/LoggedExtras";
import CardFrame from "@/components/ui/CardFrame";
import type { LoggedFood } from "@/lib/types";
import { escapeRe, readText } from "./_helpers";

/** Elevation guard (DESIGN.md §Elevation & Depth): ground cards are E1, nested cards are E0. */
describe("a logged extra", () => {
  const entry: LoggedFood = {
    id: "e", foodId: "f", name: "Chicken and rice", portionLabel: "plate", qty: 1, grams: 300,
    macros: { kcal: 500, protein: 40, carbs: 50, fat: 10 }, at: "2026-09-20T18:00:00.000Z",
  };
  const card = (patch: Partial<LoggedFood> = {}) =>
    renderToStaticMarkup(<LoggedExtraCard entry={{ ...entry, ...patch }} pending={false} onOpen={() => {}} />);

  it("stands on the ground at E1; the snack ticket keeps its own drop", () => {
    const face = (html: string) => /class="(logged-card-in[^"]*)"/.exec(html)?.[1].split(/\s+/) ?? [];
    expect(face(card())).toContain("elev-1");
    expect(face(card({ slot: "snack" }))).not.toContain("elev-1");
  });
  it("offers its actions as small secondary buttons, not chip tracks", () => {
    const markup = card();
    expect(markup).toMatch(/<button[^>]*class="btn btn-secondary btn-sm"[^>]*>.*Add note/);
    expect(markup).not.toContain("pill-in");
  });
});

describe("CardFrame elevation", () => {
  const css = readText("app/globals.css");
  const classesOf = (markup: string, cls: string) =>
    Array.from(markup.matchAll(/class="([^"]*)"/g), (m) => m[1].split(/\s+/)).filter((set) => set.includes(cls));
  const rule = (sel: string) => {
    const m = new RegExp(`\\n${escapeRe(sel)} \\{([^}]*)\\}`).exec(css);
    if (!m) throw new Error(`${sel} not found`);
    return m[1];
  };

  it("stands on the ground at E1: a .shell around an ivory .surface", () => {
    const markup = renderToStaticMarkup(<CardFrame title="Card">x</CardFrame>);
    expect(classesOf(markup, "shell")).toHaveLength(1);
    expect(classesOf(markup, "surface")[0]).toEqual(expect.arrayContaining(["card-md", "card-ivory"]));
  });
  it("nests at E0: the inset face, no shell, so no shadow inside a shadow", () => {
    const markup = renderToStaticMarkup(<CardFrame title="Outer"><CardFrame title="Inner">x</CardFrame></CardFrame>);
    expect(classesOf(markup, "shell")).toHaveLength(1);
    const [, inner] = classesOf(markup, "surface");
    expect(inner).toEqual(expect.arrayContaining(["card-recess", "card-e0"]));
    expect(inner).not.toContain("shell");
  });
  it("the nested faces drop no shadow and draw the 8 % hairline", () => {
    for (const sel of [".card-recess", ".card-e0:not(.card-olive)"]) {
      expect(rule(sel)).toMatch(/border-color: var\(--hairline-card\);/);
      expect(rule(sel)).toMatch(/box-shadow: none;/);
    }
    expect(css).toMatch(/--hairline-card: rgb\(var\(--ink-rgb\) \/ 0\.08\);/);
  });
  it("the ink card stands on the ground with the hero drop; its inset is E0 in the matte scope", () => {
    const markup = renderToStaticMarkup(<CardFrame tone="ink" title="Hero"><CardFrame title="Inner">x</CardFrame></CardFrame>);
    expect(classesOf(markup, "shell")).toHaveLength(1);
    const [outer, inner] = classesOf(markup, "surface");
    expect(outer).toEqual(expect.arrayContaining(["card-ink", "matte"]));
    expect(inner).toEqual(expect.arrayContaining(["card-ink-inset", "matte", "card-e0"]));
    expect(rule(".shell:has(> .card-ink)")).toMatch(/box-shadow: var\(--shadow-hero\);/);
    expect(rule(".card-ink-inset")).toMatch(/box-shadow: none;/);
    expect(rule(".card-ink-inset")).toMatch(/background: var\(--grad-card-ink-inset\);/);
  });
});
