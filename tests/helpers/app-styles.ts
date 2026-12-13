import { readFileSync } from "node:fs";
import { join } from "node:path";

/** In the order `app/layout.tsx` imports them. */
const SHEETS = ["globals", "dash", "jados-kit", "jados", "jados-ios", "jados-surfaces", "jados-meals"];

/**
 * Puts the app's hand-written CSS into jsdom, so a test can ask what a rendered control gets
 * (`getComputedStyle`) instead of matching the text of a stylesheet. jsdom has no layout and no
 * Tailwind utilities here: it answers for cascade (display, visibility, min-height, padding), never
 * for where a box lands on screen.
 */
export function installAppStyles(): () => void {
  const added = SHEETS.map((name) => {
    const style = document.createElement("style");
    style.textContent = readFileSync(join(process.cwd(), "app", `${name}.css`), "utf8").replace(/@import[^;]+;/g, "");
    document.head.append(style);
    return style;
  });
  return () => added.forEach((style) => style.remove());
}

/** The px part of a length such as `44px` or `calc(136px + var(--safe-bottom))`. */
export function px(value: string): number {
  return Number(value.match(/(-?\d+(?:\.\d+)?)px/)?.[1] ?? 0);
}

/** Space kept free under a page's content: the page's own bottom padding plus the body's. */
export function bottomClearance(main: Element): number {
  return px(getComputedStyle(main).paddingBottom) + px(getComputedStyle(document.body).paddingBottom);
}
