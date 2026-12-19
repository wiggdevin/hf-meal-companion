import type { CoachPage, CoachScope } from "@/lib/coach/types";
import { parseUrlDate } from "@/lib/url-date";

export type ChatPage = CoachPage;
export type ChatScope = Extract<CoachScope, { kind: "page" } | { kind: "global" }>;

const PAGE_FOR_PATH: Record<string, ChatPage> = {
  "/": "today", "/train": "body", "/body": "body", "/shop": "foods", "/foods": "foods", "/settings": "settings",
};
const PAGE_LABEL: Record<ChatPage, string> = { today: "Today", body: "Train", foods: "Foods", settings: "Profile" };

/** Dock page for `pathname`, or null on global routes like /coach and /community. */
export function pageForPath(pathname: string): ChatPage | null {
  if (PAGE_FOR_PATH[pathname]) return PAGE_FOR_PATH[pathname];
  const tab = Object.keys(PAGE_FOR_PATH).find((p) => p !== "/" && pathname.startsWith(`${p}/`));
  return tab ? PAGE_FOR_PATH[tab] : null;
}

export function scopeForLocation(pathname: string, search: string, today: string): ChatScope {
  const page = pageForPath(pathname);
  if (!page) return { kind: "global" };
  if (page !== "today") return { kind: "page", page };
  return { kind: "page", page, date: parseUrlDate(new URLSearchParams(search).get("d")) ?? today };
}

export const scopeLabel = (scope: ChatScope): string =>
  scope.kind === "global" ? "Whole app" : `On ${PAGE_LABEL[scope.page]}`;

export function localIsoDate(at: Date = new Date()): string {
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}
