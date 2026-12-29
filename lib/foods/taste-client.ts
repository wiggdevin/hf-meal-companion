"use client";
/** Boundary-validated client reader for `GET /api/foods/taste`. */
import { accountFetch, accountHandle, accountJson, type AccountHandle } from "@/lib/device/account";
import { targetDayFor } from "@/lib/targets/revision";

const TASTE_VERSION = "taste-1";
const TASTE_SOURCES = ["log", "recipe", "tick", "mixed_dish"] as const;
const CHOICE_KINDS = ["swap_pick", "plan_add", "shopping_manual"] as const;
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

export type TasteSource = (typeof TASTE_SOURCES)[number];
export type ChoiceKind = (typeof CHOICE_KINDS)[number];
export type TasteRowProvenance = {
  match: "universe" | "family"; estimated: boolean;
  sources: Record<TasteSource, number>; collapsed: number; choices: Record<ChoiceKind, number>;
};
export type TasteRow = {
  key: string; name: string; days180: number; lastOn: string;
  favored: boolean; favorable: boolean; h: number; q: number; provenance: TasteRowProvenance;
};
export type TasteRead =
  | { status: "ok"; items: readonly TasteRow[] }
  | { status: "rule_review"; message: string }
  | { status: "unavailable" };

export const TASTE_RULE_REVIEW_COPY =
  "Review your existing food rules in Foods › Avoids before getting meal suggestions.";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const validCounts = <K extends string>(v: unknown, keys: readonly K[]): v is Record<K, number> =>
  isRecord(v) && keys.every((k) => finite(v[k]));

function validRow(value: unknown): value is Omit<TasteRow, "favorable"> & { favorable?: boolean } {
  if (!isRecord(value) || typeof value.key !== "string" || typeof value.name !== "string"
    || !finite(value.days180) || value.days180 < 0 || typeof value.lastOn !== "string"
    || !LOCAL_DATE.test(value.lastOn) || typeof value.favored !== "boolean"
    || (value.favorable !== undefined && typeof value.favorable !== "boolean")
    || !finite(value.h) || !finite(value.q)) return false;
  const p = value.provenance;
  return isRecord(p) && (p.match === "universe" || p.match === "family")
    && typeof p.estimated === "boolean" && finite(p.collapsed)
    && validCounts(p.sources, TASTE_SOURCES) && validCounts(p.choices, CHOICE_KINDS);
}

export async function loadTaste(opts: { account?: AccountHandle; fetchImpl?: typeof fetch } = {}): Promise<TasteRead> {
  try {
    const account = opts.account ?? accountHandle();
    const res = await accountFetch(account, `/api/foods/taste?date=${targetDayFor()}`,
      { cache: "no-store" }, { budget: "search", fetchImpl: opts.fetchImpl });
    if (res.status === 409) {
      const body = await accountJson<{ error?: unknown }>(account, res).catch(() => null);
      return body?.error === "rule_review_required"
        ? { status: "rule_review", message: TASTE_RULE_REVIEW_COPY } : { status: "unavailable" };
    }
    if (!res.ok) return { status: "unavailable" };
    const body = await accountJson<unknown>(account, res);
    if (!isRecord(body) || body.version !== TASTE_VERSION || !Array.isArray(body.items)) return { status: "unavailable" };
    return { status: "ok", items: body.items.filter(validRow).map((i) => ({ ...i, favorable: i.favorable === true })) };
  } catch {
    return { status: "unavailable" };
  }
}
