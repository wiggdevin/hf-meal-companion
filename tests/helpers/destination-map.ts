/**
 * Gate 02 destination map: every address the app, its links, its installed shortcuts and its return
 * URLs used before the four-tab dock, and where each must land now. Query and hash included.
 * `tests/ui/jados-destination-map.test.tsx` walks every row against the real pages.
 */
export type Destination = {
  /** The address as it is linked, typed, saved or returned to. */
  from: string;
  /** The address the person ends on. */
  lands: string;
  /** stays: its own page. alias: an old address that renders the new page. server: a page or config
   *  redirect. client: forwarded in the browser, because a hash never reaches the server. */
  by: "stays" | "alias" | "server" | "client";
  /** The dock tab that is lit there; null on Profile and the chat page. */
  tab: "Today" | "Shop" | "Train" | "Community" | null;
  /** What the dock's question is about there. */
  scope: "today" | "body" | "foods" | "settings" | "global";
  /** Who uses the address. */
  usedBy: string;
};

const today = { tab: "Today", scope: "today" } as const;
const foods = { tab: "Today", scope: "foods" } as const;
const shop = { tab: "Shop", scope: "foods" } as const;
const train = { tab: "Train", scope: "body" } as const;
const community = { tab: "Community", scope: "global" } as const;
const week = { tab: "Today", scope: "global" } as const;
const profile = { tab: null, scope: "settings" } as const;
const coach = { tab: null, scope: "global" } as const;

export const DESTINATIONS: readonly Destination[] = [
  { from: "/", lands: "/", by: "stays", ...today, usedBy: "dock, installed app" },
  { from: "/?d=2026-12-10", lands: "/?d=2026-12-10", by: "stays", ...today, usedBy: "a chosen day" },
  { from: "/?log=photo&slot=meal-2", lands: "/?log=photo&slot=meal-2", by: "stays", ...today, usedBy: "/log, service worker" },
  { from: "/log", lands: "/?log=open", by: "server", ...today, usedBy: "home-screen shortcut" },
  { from: "/log?mode=voice&slot=meal-1", lands: "/?log=voice&slot=meal-1", by: "server", ...today, usedBy: "home-screen shortcut" },
  { from: "/log?mode=photo", lands: "/?log=photo", by: "server", ...today, usedBy: "home-screen shortcut" },
  { from: "/log?mode=label", lands: "/?log=label", by: "server", ...today, usedBy: "home-screen shortcut" },
  { from: "/log?mode=barcode", lands: "/?log=barcode", by: "server", ...today, usedBy: "home-screen shortcut" },
  { from: "/log?mode=text", lands: "/?log=text", by: "server", ...today, usedBy: "home-screen shortcut" },
  { from: "/week", lands: "/week", by: "stays", ...week, usedBy: "Today, trends" },

  { from: "/foods", lands: "/foods", by: "stays", ...foods, usedBy: "Today, Shop, Profile, old dock" },
  { from: "/foods?search=rice", lands: "/foods?search=rice", by: "stays", ...foods, usedBy: "chat food search; opens the search, then the address is /foods" },
  { from: "/foods#eats", lands: "/foods#eats", by: "stays", ...foods, usedBy: "Today, Shop" },
  { from: "/foods#avoids", lands: "/foods#avoids", by: "stays", ...foods, usedBy: "Today, Shop, recipe discovery" },
  { from: "/foods#recipes", lands: "/foods#recipes", by: "stays", ...foods, usedBy: "Today, Shop, log sheet, favorites" },
  { from: "/foods#discover-recipes", lands: "/foods#discover-recipes", by: "stays", ...foods, usedBy: "recipe discovery" },
  { from: "/foods#shopping", lands: "/shop", by: "client", ...shop, usedBy: "saved links, old shopping tab" },
  { from: "/foods?from=plan#shopping", lands: "/shop?from=plan", by: "client", ...shop, usedBy: "saved links" },
  { from: "/recipes", lands: "/foods#recipes", by: "server", ...foods, usedBy: "old recipes tab" },
  { from: "/shop", lands: "/shop", by: "stays", ...shop, usedBy: "dock, basket, plan, Today's shopping card" },

  { from: "/train", lands: "/train", by: "stays", ...train, usedBy: "dock, Today, Profile" },
  { from: "/train?oura=connected", lands: "/train?oura=connected", by: "stays", ...train, usedBy: "device sign-in return" },
  { from: "/body", lands: "/body", by: "alias", ...train, usedBy: "old dock, offline shell" },
  { from: "/body?oura=connected#sleep", lands: "/body?oura=connected#sleep", by: "alias", ...train, usedBy: "device sign-in return" },

  { from: "/community", lands: "/community", by: "stays", ...community, usedBy: "dock, invites, widgets" },

  { from: "/settings", lands: "/settings", by: "stays", ...profile, usedBy: "Profile action, setup links, email sign-in" },
  { from: "/settings?oura=connected", lands: "/settings?oura=connected", by: "stays", ...profile, usedBy: "device sign-in return" },
  { from: "/settings#health", lands: "/settings#health", by: "stays", ...profile, usedBy: "Profile shortcuts" },
  { from: "/settings#goals", lands: "/settings#goals", by: "stays", ...profile, usedBy: "Profile shortcuts, Today's setup action" },
  { from: "/settings#schedule", lands: "/settings#schedule", by: "stays", ...profile, usedBy: "Profile shortcuts" },
  { from: "/settings#account", lands: "/settings#account", by: "stays", ...profile, usedBy: "Profile shortcuts" },

  { from: "/coach", lands: "/coach", by: "stays", ...coach, usedBy: "open full chat, widgets" },
  { from: "/coach?open=scan", lands: "/coach?open=scan", by: "stays", ...coach, usedBy: "/scan" },
  { from: "/scan", lands: "/coach?open=scan", by: "server", ...coach, usedBy: "home-screen shortcut" },
];
