/** Gate 02 destination map: pre-dock routes and where each must land. */
export type Destination = {
  from: string; lands: string; by: "stays" | "alias" | "server" | "client";
  tab: "Today" | "Shop" | "Train" | "Community" | null;
  scope: "today" | "body" | "foods" | "settings" | "global"; usedBy: string;
};
type Grp = Pick<Destination, "tab" | "scope">;
const [today, foods, shop, train]: Grp[] = [
  { tab: "Today", scope: "today" }, { tab: "Today", scope: "foods" },
  { tab: "Shop", scope: "foods" }, { tab: "Train", scope: "body" },
];
const [community, week, profile, coach]: Grp[] = [
  { tab: "Community", scope: "global" }, { tab: "Today", scope: "global" },
  { tab: null, scope: "settings" }, { tab: null, scope: "global" },
];
const [SC, RET, PS] = ["home-screen shortcut", "device sign-in return", "Profile shortcuts"];
const d = (from: string, lands: string, by: Destination["by"], g: Grp, usedBy: string): Destination =>
  ({ from, lands, by, ...g, usedBy });
export const DESTINATIONS: readonly Destination[] = [
  d("/", "/", "stays", today, "dock, installed app"), d("/?d=2026-12-10", "/?d=2026-12-10", "stays", today, "a chosen day"),
  d("/?log=photo&slot=meal-2", "/?log=photo&slot=meal-2", "stays", today, "/log, service worker"),
  d("/log", "/?log=open", "server", today, SC), d("/log?mode=voice&slot=meal-1", "/?log=voice&slot=meal-1", "server", today, SC),
  ...["photo", "label", "barcode", "text"].map((m) => d(`/log?mode=${m}`, `/?log=${m}`, "server", today, SC)),
  d("/week", "/week", "stays", week, "Today, trends"), d("/foods", "/foods", "stays", foods, "Today, Shop, Profile, old dock"),
  d("/foods?search=rice", "/foods?search=rice", "stays", foods, "chat food search; opens the search, then the address is /foods"),
  d("/foods#eats", "/foods#eats", "stays", foods, "Today, Shop"),
  d("/foods#avoids", "/foods#avoids", "stays", foods, "Today, Shop, recipe discovery"),
  d("/foods#recipes", "/foods#recipes", "stays", foods, "Today, Shop, log sheet, favorites"),
  d("/foods#discover-recipes", "/foods#discover-recipes", "stays", foods, "recipe discovery"),
  d("/foods#shopping", "/shop", "client", shop, "saved links, old shopping tab"),
  d("/foods?from=plan#shopping", "/shop?from=plan", "client", shop, "saved links"),
  d("/recipes", "/foods#recipes", "server", foods, "old recipes tab"),
  d("/shop", "/shop", "stays", shop, "dock, basket, plan, Today's shopping card"),
  d("/train", "/train", "stays", train, "dock, Today, Profile"), d("/train?oura=connected", "/train?oura=connected", "stays", train, RET),
  d("/body", "/body", "alias", train, "old dock, offline shell"),
  d("/body?oura=connected#sleep", "/body?oura=connected#sleep", "alias", train, RET),
  d("/community", "/community", "stays", community, "dock, invites, widgets"),
  d("/settings", "/settings", "stays", profile, "Profile action, setup links, email sign-in"),
  d("/settings?oura=connected", "/settings?oura=connected", "stays", profile, RET),
  d("/settings#health", "/settings#health", "stays", profile, PS),
  d("/settings#goals", "/settings#goals", "stays", profile, `${PS}, Today's setup action`),
  ...["schedule", "food", "coach-memory", "account"].map((h) => d(`/settings#${h}`, `/settings#${h}`, "stays", profile, PS)),
  d("/settings/agent", "/settings/agent", "stays", profile, "Settings, the agent card"),
  d("/settings/reminders", "/settings/reminders", "stays", profile, "Settings, a reminder on the lock screen"),
  d("/coach", "/coach", "stays", coach, "open full chat, widgets"),
  d("/coach?open=scan", "/coach?open=scan", "stays", coach, "/scan"), d("/scan", "/coach?open=scan", "server", coach, SC),
];
