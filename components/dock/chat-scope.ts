import type { CoachPage, CoachScope } from "@/lib/coach/types";
import { parseUrlDate } from "@/lib/url-date";

type ChatPage = CoachPage;
export type ChatScope = Extract<CoachScope, { kind: "page" } | { kind: "global" }>;
const PAGE_FOR_PATH: Record<string, ChatPage> = {
  "/": "today", "/train": "body", "/body": "body", "/shop": "foods", "/foods": "foods", "/settings": "settings",
};
const PAGE_LABEL: Record<ChatPage, string> = { today: "Today", body: "Train", foods: "Foods", settings: "Settings" };
/** Dock page for `pathname`, or null on global routes like /coach and /community. */
export function pageForPath(pathname: string): ChatPage | null {
  if (PAGE_FOR_PATH[pathname]) return PAGE_FOR_PATH[pathname];
  const tab = Object.keys(PAGE_FOR_PATH).find((p) => p !== "/" && pathname.startsWith(`${p}/`));
  return tab ? PAGE_FOR_PATH[tab] : null;
}
export function scopeForLocation(pathname: string, search: string, today: string): ChatScope {
  const page = pageForPath(pathname);
  if (!page) return { kind: "global" };
  return page !== "today" ? { kind: "page", page }
    : { kind: "page", page, date: parseUrlDate(new URLSearchParams(search).get("d")) ?? today };
}
/** The Shop tab is about foods too, but it has its own name in the dock. */
export const scopeLabel = (scope: ChatScope, pathname: string | null = null): string =>
  scope.kind === "global" ? "Whole app" : scope.page === "foods" && /^\/shop(?:\/|$)/.test(pathname ?? "") ? "On Shop" : `On ${PAGE_LABEL[scope.page]}`;
export function localIsoDate(at: Date = new Date()): string {
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}
