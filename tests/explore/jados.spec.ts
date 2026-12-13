// What must hold on every signed-in JADOS screen, whatever is tapped or typed. Bombadil explores the
// real app by itself and checks these after each step. Run: pnpm test:explore
// (docs/engineering/ui-explore.md). scripts/readiness/ui-explore.mjs seeds the accounts and puts
// the facts the rules need on `window.__explore`.
import { always } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";
import { defaultActions as everyAction } from "@antithesishq/bombadil/browser/defaults";

export {
  noConsoleErrors, noHttpErrorCodes, noUncaughtExceptions, noUnhandledPromiseRejections,
} from "@antithesishq/bombadil/browser/defaults/properties";

type Facts = { avoided: string; otherAccount: string[]; failed: string[] };

// Signing out or deleting the account ends the exploration, and lifting the Avoid mark would make its
// rule untrue, so those taps are left out. Everything else a person can reach stays in.
const LEFT_OUT = /sign out|delete (my |your )?account|delete forever/i;

const page = extract((state) => {
  const doc = state.document;
  const facts = (state.window as unknown as { __explore?: Facts }).__explore;
  const shown = (element: Element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && !element.closest("[inert], [aria-hidden='true'], [hidden]");
  };
  const name = (element: Element) => element.getAttribute("aria-label")?.trim()
    || element.getAttribute("aria-labelledby")?.trim() || element.textContent?.trim()
    || element.getAttribute("title")?.trim() || element.querySelector("img[alt]")?.getAttribute("alt")?.trim() || "";
  const text = doc.body?.innerText ?? "";
  const plan = doc.querySelector('section[aria-label="Today\'s plan"]') as HTMLElement | null;
  return {
    path: state.window.location.pathname,
    seeded: Boolean(facts?.avoided && facts.otherAccount.length),
    avoided: facts?.avoided ?? "",
    broken: (/\b(NaN|undefined|Infinity)\b|\[object Object\]/.exec(text) ?? [""])[0],
    leaked: (facts?.otherAccount ?? []).filter((mark) => text.includes(mark)),
    failed: facts?.failed ?? [],
    avoidedInPlan: Boolean(facts?.avoided && plan?.innerText.toLowerCase().includes(facts.avoided)),
    sideways: doc.documentElement.scrollWidth - doc.documentElement.clientWidth,
    nameless: [...doc.querySelectorAll("button, a[href]")].filter((node) => shown(node) && !name(node))
      .map((node) => node.outerHTML.slice(0, 120)),
  };
});

export const defaultActions = everyAction.filter((action) => {
  if (typeof action !== "object" || !("Click" in action)) return true;
  const { accessibleName, textContent } = action.Click.fingerprint;
  const label = `${accessibleName ?? ""} ${textContent ?? ""}`;
  return !LEFT_OUT.test(label) && !(page.current.avoided && label.toLowerCase().includes(page.current.avoided));
});

/** The rules below would hold on an empty page too, so the facts they read must be there. */
export const the_accounts_are_seeded = always(() => page.current.seeded);

/** The server never fails on a request the app makes. Bombadil's own HTTP rule sees page loads only. */
export const no_request_fails = always(() => page.current.failed.length === 0);

/** Nothing the earlier account of this phone saved is shown to the one signed in now. */
export const no_other_account_shows = always(() => page.current.leaked.length === 0);

/** A food on Avoid is never in the day's suggested plan. */
export const an_avoided_food_is_never_planned = always(() => !page.current.avoidedInPlan);

/** An unknown figure is said in words, never as a broken value. */
export const no_broken_value_is_shown = always(() => page.current.broken === "");

/** Exploring never throws a signed-in person back to the sign-in page. */
export const the_session_holds = always(() => page.current.path !== "/sign-in");

/** The page never scrolls sideways, at phone and desktop width. */
export const no_sideways_scroll = always(() => page.current.sideways <= 1);

/** Every button and link on screen says what it does. */
export const every_control_has_a_name = always(() => page.current.nameless.length === 0);
