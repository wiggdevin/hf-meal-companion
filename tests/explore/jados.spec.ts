// Bombadil exploration invariants for signed-in JADOS screens (run: pnpm test:explore).
import { always } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";
import { defaultActions as everyAction } from "@antithesishq/bombadil/browser/defaults";

export { noConsoleErrors, noHttpErrorCodes, noUncaughtExceptions,
  noUnhandledPromiseRejections } from "@antithesishq/bombadil/browser/defaults/properties";

type Facts = { avoided: string; otherAccount: string[]; failed: string[] };
// Leave out sign-out, account deletion, and lifting Avoid so the exploration and its rule stay valid.
const LEFT_OUT = /sign out|delete (my |your )?account|delete forever/i;
const page = extract((state) => {
  const doc = state.document;
  const facts = (state.window as unknown as { __explore?: Facts }).__explore;
  const shown = (el: Element) => {
    const b = el.getBoundingClientRect();
    return b.width > 0 && b.height > 0 && !el.closest("[inert], [aria-hidden='true'], [hidden]");
  };
  const name = (el: Element) => el.getAttribute("aria-label")?.trim() || el.getAttribute("aria-labelledby")?.trim()
    || el.textContent?.trim() || el.getAttribute("title")?.trim() || el.querySelector("img[alt]")?.getAttribute("alt")?.trim() || "";
  const text = doc.body?.innerText ?? "";
  const plan = doc.querySelector('section[aria-label="Today\'s plan"]') as HTMLElement | null;
  return {
    path: state.window.location.pathname, seeded: Boolean(facts?.avoided && facts.otherAccount.length),
    avoided: facts?.avoided ?? "", broken: (/\b(NaN|undefined|Infinity)\b|\[object Object\]/.exec(text) ?? [""])[0],
    leaked: (facts?.otherAccount ?? []).filter((mark) => text.includes(mark)), failed: facts?.failed ?? [],
    avoidedInPlan: Boolean(facts?.avoided && plan?.innerText.toLowerCase().includes(facts.avoided)),
    // html and body clip sideways, so the document never grows: body and the page scrollers still measure it.
    sideways: Math.max(doc.documentElement.scrollWidth - doc.documentElement.clientWidth,
      (doc.body?.scrollWidth ?? 0) - doc.documentElement.clientWidth,
      ...[...doc.querySelectorAll("main, .sheet-body")].filter(shown).map((el) => el.scrollWidth - el.clientWidth)),
    nameless: [...doc.querySelectorAll("button, a[href]")].filter((n) => shown(n) && !name(n)).map((n) => n.outerHTML.slice(0, 120)),
  };
});
export const defaultActions = everyAction.filter((action) => {
  if (typeof action !== "object" || !("Click" in action)) return true;
  const { accessibleName, textContent } = action.Click.fingerprint;
  const label = `${accessibleName ?? ""} ${textContent ?? ""}`;
  return !LEFT_OUT.test(label) && !(page.current.avoided && label.toLowerCase().includes(page.current.avoided));
});
export const the_accounts_are_seeded = always(() => page.current.seeded);
export const no_request_fails = always(() => page.current.failed.length === 0);
export const no_other_account_shows = always(() => page.current.leaked.length === 0);
export const an_avoided_food_is_never_planned = always(() => !page.current.avoidedInPlan);
export const no_broken_value_is_shown = always(() => page.current.broken === "");
export const the_session_holds = always(() => page.current.path !== "/sign-in");
export const no_sideways_scroll = always(() => page.current.sideways <= 1);
export const every_control_has_a_name = always(() => page.current.nameless.length === 0);
