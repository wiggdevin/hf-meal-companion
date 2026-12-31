/** The club of an invite link that a brand-new person opened, kept on this phone, for their account only, while they set the account up. */
import type { AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";

const KEY = "community-club", WEEK_MS = 7 * 86_400_000;
/** The club that the query of an address names, or null. */
export function clubIn(search: string): string | null {
  const slug = new URLSearchParams(search).get("club")?.trim().toLowerCase() ?? "";
  return /^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(slug) ? slug : null;
}
export function holdClub(h: AccountHandle | null, search: string, now = Date.now()): void {
  const slug = clubIn(search);
  if (h && slug) writeAccountItem(h, KEY, JSON.stringify({ slug, at: now }));
}
/** Gives the club once, within a week. */
export function takeHeldClub(h: AccountHandle | null, now = Date.now()): string | null {
  const raw = h && readAccountItem(h, KEY);
  if (!raw) return null;
  removeAccountItem(h, KEY);
  try {
    const { slug, at } = JSON.parse(raw) as { slug?: unknown; at?: unknown };
    return typeof slug === "string" && typeof at === "number" && now - at < WEEK_MS ? clubIn(`?club=${slug}`) : null;
  } catch { return null; }
}
